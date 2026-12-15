/**
 * Per-tenant SMS transport router (with explicit cache invalidation), pure recovery planner,
 * composition-root secret resolver, and standalone resilience wrapper (`@netscript/sms/routing`,
 * RFC 0021 §4.1–§4.2, §4.4).
 *
 * @module
 */

import { createSystemTransportClock } from '../domain/http.ts';
import {
  planSmsTransportRecovery,
  type SmsTransportRecoveryContext,
  type SmsTransportRecoveryDecision,
} from '../domain/recovery.ts';
import type {
  SecretRef,
  SecretResolver,
  SmsMessage,
  SmsMessageStatusRef,
  SmsMessageStatusResult,
  SmsSendOptions,
  SmsTransportOutcome,
  TransportCapabilities,
  TransportClockPort,
} from '../domain/types.ts';
import type { SmsTransportPort } from '../ports/mod.ts';

export {
  planSmsTransportRecovery,
  type SmsTransportRecoveryContext,
  type SmsTransportRecoveryDecision,
};

/** Resolver mapping a `tenantKey` to its configured {@linkcode SmsTransportPort}. */
export type TenantSmsTransportResolver = (
  tenantKey: string,
  signal?: AbortSignal,
) => Promise<SmsTransportPort> | SmsTransportPort;

/** Options constructing {@linkcode createTenantSmsRouter}. */
export interface TenantSmsRouterOptions {
  /** Deterministic resolver returning the transport for one `tenantKey`. */
  readonly resolve: TenantSmsTransportResolver;
  /** Optional fallback tenant key used when `message.tenantKey` is omitted (default `'__default__'`). */
  readonly defaultTenantKey?: string;
  /** Optional in-memory cache TTL in milliseconds (default `60_000`; `0` disables caching). */
  readonly cacheTtlMs?: number;
  /** Optional injectable clock port. */
  readonly clock?: TransportClockPort;
}

/** Multi-tenant SMS transport router supporting immediate credential/sender cache eviction. */
export interface TenantSmsRouter extends SmsTransportPort {
  /** Evict the cached transport for one `tenantKey` (e.g. after credential rotation). */
  readonly invalidate: (tenantKey: string) => void;
  /** Evict all cached tenant transports. */
  readonly invalidateAll: () => void;
}

/**
 * Create a deterministic per-tenant {@linkcode TenantSmsRouter}.
 *
 * Never fails over to a secondary provider on `ambiguous` outcomes, and routes `getMessageStatus`
 * by `ref.tenantKey` while failing closed on `provider` or `routeIdentity` mismatch.
 */
export function createTenantSmsRouter(options: TenantSmsRouterOptions): TenantSmsRouter {
  const defaultTenant = options.defaultTenantKey ?? '__default__';
  const cacheTtlMs = Math.max(0, options.cacheTtlMs ?? 60_000);
  const clock = options.clock ?? createSystemTransportClock();
  const cache = new Map<
    string,
    { readonly transport: SmsTransportPort; readonly expiresAtMs: number }
  >();

  const resolveTransport = async (
    tenantKey: string | undefined,
    signal?: AbortSignal,
  ): Promise<SmsTransportPort> => {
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
      message: SmsMessage,
      sendOptions?: SmsSendOptions,
    ): Promise<SmsTransportOutcome> => {
      let transport: SmsTransportPort;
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
      ref: SmsMessageStatusRef,
      sendOptions?: SmsSendOptions,
    ): Promise<SmsMessageStatusResult> => {
      let transport: SmsTransportPort;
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

/** Options constructing {@linkcode withSmsTransportResilience}. */
export interface SmsTransportResilienceOptions {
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
 * Wrap a standalone Layer 1 {@linkcode SmsTransportPort} with `429` pacing and a scoped
 * per-`(provider, routeIdentity, tenantKey)` circuit breaker.
 *
 * **Standalone Layer 1 callers only:** Do NOT stack this wrapper inside Layer 2
 * `createNotificationProcessor`, which owns RFC 0020's circuit breaker and provider holds.
 * Never fails over to a secondary provider on `ambiguous`.
 */
export function withSmsTransportResilience(
  transport: SmsTransportPort,
  options: SmsTransportResilienceOptions = {},
): SmsTransportPort {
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
    get routeIdentity(): string {
      return transport.routeIdentity;
    },
    capabilities: transport.capabilities,
    send: async (
      message: SmsMessage,
      sendOptions?: SmsSendOptions,
    ): Promise<SmsTransportOutcome> => {
      const key = scopeKey(message.tenantKey);
      const state = scopes.get(key) ?? { failures: 0, openUntilMs: 0, pacedUntilMs: 0 };
      const nowMs = clock.monotonicMs();

      if (nowMs < state.openUntilMs) {
        const remainingMs = Math.max(1_000, Math.ceil(state.openUntilMs - nowMs));
        return {
          status: 'transient_error',
          provider: transport.provider,
          routeIdentity: transport.routeIdentity,
          reasonCode: 'provider_unavailable',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: true,
          holdScope: 'tenant_provider',
          retryAfter: Temporal.Duration.from({ milliseconds: remainingMs }),
        };
      }

      if (nowMs < state.pacedUntilMs) {
        const remainingMs = Math.max(250, Math.ceil(state.pacedUntilMs - nowMs));
        return {
          status: 'transient_error',
          provider: transport.provider,
          routeIdentity: transport.routeIdentity,
          reasonCode: 'rate_limited',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: true,
          holdScope: 'message',
          retryAfter: Temporal.Duration.from({ milliseconds: remainingMs }),
        };
      }

      const outcome = await transport.send(message, sendOptions);
      if (outcome.status === 'provider_accepted') {
        state.failures = 0;
        state.openUntilMs = 0;
        scopes.set(key, state);
        return outcome;
      }

      if (outcome.status === 'transient_error' && outcome.reasonCode === 'rate_limited') {
        const delayMs = outcome.retryAfter
          ? Math.max(250, outcome.retryAfter.total({ unit: 'milliseconds' }))
          : defaultRateLimitMs;
        state.pacedUntilMs = clock.monotonicMs() + delayMs;
        scopes.set(key, state);
        return outcome;
      }

      if (outcome.status === 'invalid_config' || outcome.status === 'ambiguous') {
        state.failures += 1;
        if (state.failures >= failureThreshold) {
          state.openUntilMs = clock.monotonicMs() + cooldownMs;
          state.failures = 0;
        }
        scopes.set(key, state);
      }

      return outcome;
    },
    getMessageStatus: (ref, sendOptions) => transport.getMessageStatus(ref, sendOptions),
    ...(transport.health ? { health: (sendOptions) => transport.health!(sendOptions) } : {}),
  };
}

/** Options constructing {@linkcode createEnvSecretResolver}. */
export interface EnvSecretResolverOptions {
  /** Optional explicit env lookup (defaults to `Deno.env.get`). */
  readonly getEnv?: (name: string) => string | undefined;
  /** Optional explicit file reader (defaults to `Deno.readTextFile`). */
  readonly readFile?: (path: string) => Promise<string>;
  /** Optional explicit handle lookup for KMS / secret-store handles. */
  readonly resolveHandle?: (id: string, signal?: AbortSignal) => Promise<string | undefined>;
}

/** Composition-root {@linkcode SecretResolver} resolving `env`, `file`, and optional `handle` refs. */
export function createEnvSecretResolver(
  options: EnvSecretResolverOptions = {},
): SecretResolver {
  const getEnv = options.getEnv ?? ((name: string) => Deno.env.get(name));
  const readFile = options.readFile ?? ((path: string) => Deno.readTextFile(path));

  return {
    resolve: async (ref: SecretRef, signal?: AbortSignal): Promise<string> => {
      signal?.throwIfAborted();
      if (ref.kind === 'env') {
        const val = getEnv(ref.name);
        if (!val || val.trim().length === 0) {
          throw new Error(`Missing required environment secret "${ref.name}".`);
        }
        return val.trim();
      }
      if (ref.kind === 'file') {
        const val = (await readFile(ref.path)).trim();
        if (val.length === 0) {
          throw new Error(`Secret file "${ref.path}" is empty.`);
        }
        return val;
      }
      if (options.resolveHandle) {
        const val = await options.resolveHandle(ref.id, signal);
        if (val && val.trim().length > 0) return val.trim();
      }
      throw new Error(`Unresolved secret handle "${ref.id}".`);
    },
  };
}

/** In-memory static {@linkcode SecretResolver} for deterministic tests and sandbox harnesses. */
export function createStaticSecretResolver(
  entries: Readonly<Record<string, string>>,
): SecretResolver {
  return {
    resolve: (ref: SecretRef): Promise<string> => {
      const key = ref.kind === 'env' ? ref.name : ref.kind === 'file' ? ref.path : ref.id;
      const value = entries[key];
      if (!value || value.trim().length === 0) {
        return Promise.reject(new Error(`Secret "${key}" not found in static resolver.`));
      }
      return Promise.resolve(value.trim());
    },
  };
}
