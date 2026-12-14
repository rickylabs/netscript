/**
 * Per-tenant email transport router (with explicit cache invalidation), pure recovery planner,
 * composition-root secret resolver, and standalone resilience wrapper (`@netscript/email/routing`,
 * RFC 0021 §4.1–§4.2).
 *
 * @module
 */

import { createSystemTransportClock } from '../domain/http.ts';
import {
  planTransportRecovery,
  type TransportRecoveryContext,
  type TransportRecoveryDecision,
} from '../domain/recovery.ts';
import type {
  EmailMessage,
  EmailMessageStatusRef,
  EmailMessageStatusResult,
  EmailSendOptions,
  EmailTransportOutcome,
  SecretRef,
  SecretResolver,
  TransportCapabilities,
  TransportClockPort,
} from '../domain/types.ts';
import type { EmailTransportPort } from '../ports/mod.ts';

export { planTransportRecovery, type TransportRecoveryContext, type TransportRecoveryDecision };

/** Resolver mapping a `tenantKey` to its configured {@linkcode EmailTransportPort}. */
export type TenantEmailTransportResolver = (
  tenantKey: string,
  signal?: AbortSignal,
) => Promise<EmailTransportPort> | EmailTransportPort;

/** Options constructing {@linkcode createTenantEmailRouter}. */
export interface TenantEmailRouterOptions {
  /** Deterministic resolver returning the transport for one `tenantKey`. */
  readonly resolve: TenantEmailTransportResolver;
  /** Optional fallback tenant key used when `message.tenantKey` is omitted (default `'__default__'`). */
  readonly defaultTenantKey?: string;
  /** Optional in-memory cache TTL in milliseconds (default `60_000`; `0` disables caching). */
  readonly cacheTtlMs?: number;
  /** Optional injectable clock port. */
  readonly clock?: TransportClockPort;
}

/** Multi-tenant email transport router supporting immediate credential/domain cache eviction. */
export interface TenantEmailRouter extends EmailTransportPort {
  /** Evict the cached transport for one `tenantKey` (e.g. after credential rotation). */
  readonly invalidate: (tenantKey: string) => void;
  /** Evict all cached tenant transports. */
  readonly invalidateAll: () => void;
}

/**
 * Create a deterministic per-tenant {@linkcode TenantEmailRouter}.
 *
 * Never fails over to a secondary provider on `ambiguous` outcomes, and routes `getMessageStatus`
 * by `ref.tenantKey` while failing closed on `provider` or `routeIdentity` mismatch.
 */
export function createTenantEmailRouter(
  options: TenantEmailRouterOptions,
): TenantEmailRouter {
  const defaultTenant = options.defaultTenantKey ?? '__default__';
  const cacheTtlMs = Math.max(0, options.cacheTtlMs ?? 60_000);
  const clock = options.clock ?? createSystemTransportClock();
  const cache = new Map<
    string,
    { readonly transport: EmailTransportPort; readonly expiresAtMs: number }
  >();

  const resolveTransport = async (
    tenantKey: string | undefined,
    signal?: AbortSignal,
  ): Promise<EmailTransportPort> => {
    const key = tenantKey && tenantKey.trim().length > 0 ? tenantKey.trim() : defaultTenant;
    const nowMs = clock.monotonicMs();
    if (cacheTtlMs > 0) {
      const cached = cache.get(key);
      if (cached && nowMs < cached.expiresAtMs) {
        return cached.transport;
      }
    }
    const transport = await options.resolve(key, signal);
    if (cacheTtlMs > 0) {
      cache.set(key, { transport, expiresAtMs: nowMs + cacheTtlMs });
    }
    return transport;
  };

  const capabilities: TransportCapabilities = {
    providerIdempotencyKey: false,
    statusReadback: true,
    signedWebhooks: false,
  };

  return {
    provider: 'tenant-router',
    routeIdentity: 'tenant-router:dynamic',
    capabilities,
    send: async (
      message: EmailMessage,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailTransportOutcome> => {
      let transport: EmailTransportPort;
      try {
        transport = await resolveTransport(message.tenantKey, sendOptions?.signal);
      } catch {
        return {
          status: 'invalid_config',
          provider: 'tenant-router',
          routeIdentity: 'tenant-router:unresolved',
          reasonCode: 'invalid_endpoint',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: false,
        };
      }
      return await transport.send(message, sendOptions);
    },
    getMessageStatus: async (
      ref: EmailMessageStatusRef,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailMessageStatusResult> => {
      let transport: EmailTransportPort;
      try {
        transport = await resolveTransport(ref.tenantKey, sendOptions?.signal);
      } catch {
        return {
          provider: ref.provider ?? 'tenant-router',
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'tenant_unresolved',
        };
      }
      if (ref.provider !== undefined && ref.provider !== transport.provider) {
        return {
          provider: transport.provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        };
      }
      if (ref.routeIdentity !== undefined && ref.routeIdentity !== transport.routeIdentity) {
        return {
          provider: transport.provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        };
      }
      return await transport.getMessageStatus(ref, sendOptions);
    },
    invalidate: (tenantKey: string): void => {
      cache.delete(tenantKey.trim());
    },
    invalidateAll: (): void => {
      cache.clear();
    },
  };
}

/** Options constructing {@linkcode withEmailTransportResilience}. */
export interface EmailTransportResilienceOptions {
  /** Consecutive `invalid_config` / `ambiguous` failures before opening the scoped breaker (default `5`). */
  readonly failureThreshold?: number;
  /** Cooldown period in milliseconds while the circuit is open (default `30_000`). */
  readonly cooldownMs?: number;
  /** Default pacing hold in milliseconds when `429` omits `Retry-After` (default `5_000`). */
  readonly defaultRateLimitMs?: number;
  /** Injectable clock port. */
  readonly clock?: TransportClockPort;
}

/**
 * Wrap a standalone Layer 1 {@linkcode EmailTransportPort} with `429` pacing and a scoped
 * per-`(provider, routeIdentity, tenantKey)` circuit breaker.
 *
 * **Standalone Layer 1 callers only:** Do NOT stack this wrapper inside Layer 2
 * `createNotificationProcessor`, which owns RFC 0020's circuit breaker and provider holds.
 * Never fails over to a secondary provider on `ambiguous`.
 */
export function withEmailTransportResilience(
  transport: EmailTransportPort,
  options: EmailTransportResilienceOptions = {},
): EmailTransportPort {
  const failureThreshold = Math.max(1, options.failureThreshold ?? 5);
  const cooldownMs = Math.max(1_000, options.cooldownMs ?? 30_000);
  const defaultRateLimitMs = Math.max(250, options.defaultRateLimitMs ?? 5_000);
  const clock = options.clock ?? createSystemTransportClock();

  const scopes = new Map<
    string,
    { failures: number; openUntilMs: number; pacedUntilMs: number }
  >();

  const scopeKey = (tenantKey?: string) =>
    `${transport.provider}|${transport.routeIdentity}|${tenantKey ?? '__default__'}`;

  return {
    provider: transport.provider,
    routeIdentity: transport.routeIdentity,
    capabilities: transport.capabilities,
    send: async (
      message: EmailMessage,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailTransportOutcome> => {
      const key = scopeKey(message.tenantKey);
      const nowMs = clock.monotonicMs();
      const state = scopes.get(key) ?? { failures: 0, openUntilMs: 0, pacedUntilMs: 0 };

      if (nowMs < state.pacedUntilMs) {
        const remainingSec = Math.max(1, Math.ceil((state.pacedUntilMs - nowMs) / 1_000));
        return {
          status: 'transient_error',
          provider: transport.provider,
          routeIdentity: transport.routeIdentity,
          reasonCode: 'rate_limited',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: true,
          holdScope: 'message',
          retryAfter: Temporal.Duration.from({ seconds: remainingSec }),
        };
      }

      if (nowMs < state.openUntilMs) {
        const remainingSec = Math.max(1, Math.ceil((state.openUntilMs - nowMs) / 1_000));
        return {
          status: 'transient_error',
          provider: transport.provider,
          routeIdentity: transport.routeIdentity,
          reasonCode: 'provider_unavailable',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: true,
          holdScope: 'message',
          retryAfter: Temporal.Duration.from({ seconds: remainingSec }),
        };
      }

      const outcome = await transport.send(message, sendOptions);
      if (outcome.status === 'provider_accepted') {
        state.failures = 0;
        state.openUntilMs = 0;
        scopes.set(key, state);
      } else if (outcome.status === 'transient_error' && outcome.reasonCode === 'rate_limited') {
        const paceMs = outcome.retryAfter
          ? Math.max(250, outcome.retryAfter.total({ unit: 'milliseconds' }))
          : defaultRateLimitMs;
        state.pacedUntilMs = clock.monotonicMs() + paceMs;
        scopes.set(key, state);
      } else if (outcome.status === 'invalid_config' || outcome.status === 'ambiguous') {
        state.failures += 1;
        if (state.failures >= failureThreshold) {
          state.openUntilMs = clock.monotonicMs() + cooldownMs;
          state.failures = 0;
        }
        scopes.set(key, state);
      }
      return outcome;
    },
    getMessageStatus: (ref, opts) => transport.getMessageStatus(ref, opts),
    ...(transport.health ? { health: (opts?: EmailSendOptions) => transport.health!(opts) } : {}),
  };
}

/**
 * Create a composition-root {@linkcode SecretResolver} reading `env` and `file` secret references
 * (with optional explicit handle map or custom env map so adapters perform zero ambient env reads).
 */
export function createEnvSecretResolver(options: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly handles?: Readonly<Record<string, string>>;
  readonly readFile?: (path: string) => Promise<string>;
} = {}): SecretResolver {
  return {
    resolve: async (ref: SecretRef): Promise<string> => {
      if (ref.kind === 'env') {
        const val = options.env !== undefined ? options.env[ref.name] : Deno.env.get(ref.name);
        if (!val || val.trim().length === 0) {
          throw new Error(`Secret env "${ref.name}" is not set.`);
        }
        return val.trim();
      }
      if (ref.kind === 'file') {
        const raw = options.readFile
          ? await options.readFile(ref.path)
          : await Deno.readTextFile(ref.path);
        const trimmed = raw.trim();
        if (trimmed.length === 0) {
          throw new Error(`Secret file "${ref.path}" is empty.`);
        }
        return trimmed;
      }
      const handleVal = options.handles?.[ref.id];
      if (!handleVal || handleVal.trim().length === 0) {
        throw new Error(`Secret handle "${ref.id}" is not registered.`);
      }
      return handleVal.trim();
    },
  };
}
