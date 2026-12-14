/**
 * Notifications background processor child (`plugins/notifications/processor/src/main.ts`).
 *
 * Supervises the four Doctrine-08 loops (`outbox.deliver`, `fanout.expand`, `snooze.resurface`,
 * `retention.prune`) using the shared durable KV store (`B1` / `S-B1`), keeps work acquisition
 * strictly disabled until a real `TargetAuthorityVerifierPort` is configured (`B2` / `S-B1`),
 * and actively probes the ACTUAL backing stores, KV, and providers at `/health` (`B3`).
 *
 * @module
 */

import '@netscript/kv/redis';

import { type KvStore, MemoryKvAdapter } from '@netscript/kv';
import type { RegisteredChannelAdapter } from '@netscript/plugin-notifications-core/channels';
import type { JsonObject } from '@netscript/plugin-notifications-core/contract';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import type {
  NotificationCircuitBreakerPort,
  RecipientAuthorityVerifierPort,
  RecipientChannelAddressResolverPort,
  TargetAuthorityVerifierPort,
  TenantSchedulePort,
} from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import {
  createKvCircuitBreaker,
  createNotificationProcessor,
  type NotificationGatewaySurface,
  type NotificationProcessor,
} from '@netscript/plugin-notifications-core/server';
import {
  buildGatewayFromHostHooks,
  createDefaultNotificationsGateway,
  createInMemoryNotificationRateBudget,
  createKvNotificationRateBudget,
  loadNotificationsHostHooks,
  resolveConfiguredProvidersFromEnv,
  resolveHostAuthorityVerifierFromEnv,
} from '../../services/src/main.ts';
import {
  loadNotificationsRuntimeConfig,
  openNotificationsKvStore,
  resolveNotificationsAppOrigin,
  resolveNotificationsRetentionHours,
} from '../../services/src/store.ts';
import {
  createNotificationsStreamsPublisher,
  isDurableStreamsConfigured,
} from '../../services/src/streams.ts';
import { PLUGIN_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';

/** Readiness payload reported at `/health` by the notifications background child. */
export interface NotificationsProcessorHealth {
  /** Child lifecycle readiness state. */
  readonly state: 'starting' | 'ready' | 'draining';
  /** Whether provider/store registries and authority verifier initialized cleanly. */
  readonly registryReady: boolean;
  /** Whether backing KV/store and provider dependencies responded to live probes. */
  readonly dependencyReady: boolean;
  /** Plugin version. */
  readonly version: string;
  /** Registered push provider names. */
  readonly providers: readonly string[];
  /** Optional diagnostic reason when not ready. */
  readonly reason?: string;
}

/** Options constructing {@linkcode createNotificationsProcessorRuntime}. */
export interface CreateNotificationsProcessorRuntimeOptions {
  /** Optional backing `@netscript/kv` store (omit on PostgreSQL-only hosts passing `stores`, `#2912`). */
  readonly kv?: KvStore;
  /** Pre-built notification stores (e.g. `createPostgresNotificationStores`). */
  readonly stores?: NotificationStores;
  /** Registered push providers. */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Optional registered Layer 2 address-channel adapters (`email`, `sms`). */
  readonly channelAdapters?: readonly RegisteredChannelAdapter[];
  /** Injectable clock port. */
  readonly clock?: NotificationClockPort;
  /** Authoritative live push verifier (required for push readiness; fail-closed if omitted). */
  readonly authorityVerifier?: TargetAuthorityVerifierPort;
  /** Optional live recipient authority verifier required for `email` / `sms` channel delivery. */
  readonly recipientAuthorityVerifier?: RecipientAuthorityVerifierPort;
  /** Optional verified address resolver required for `email` / `sms` channel delivery. */
  readonly channelAddressResolver?: RecipientChannelAddressResolverPort;
  /** Optional HMAC digest pepper matching webhook verifiers for address digests. */
  readonly digestPepper?: string;
  /** Optional default tenant/provider wallet-hold duration in ms (default `900_000`). */
  readonly defaultWalletHoldMs?: number;
  /** Channels whose pending intents are suppressed when the inbox item is archived (default `['push']`). */
  readonly archiveSuppressesChannels?: readonly ('push' | 'email' | 'sms')[];
  /** Optional circuit breaker override (defaults to KV-backed when `kv` is supplied, else in-memory). */
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  /** Optional tenant staffed-hours schedule port forwarded to `createNotificationProcessor` (`#2899`). */
  readonly tenantSchedule?: TenantSchedulePort;
  /** Optional retention window in hours forwarded to `createNotificationProcessor` (`#2899`). */
  readonly retentionHours?: number;
  /** Optional notification gateway wired into `fanout.expand` subscriber dispatch (`H5`). */
  readonly gateway?: NotificationGatewaySurface;
  /** Optional explicit Durable Streams publisher for snooze resurface events. */
  readonly eventPublisher?: ReturnType<typeof createNotificationsStreamsPublisher>;
  /** Optional structured logger for isolated processor loop and intent warnings. */
  readonly logger?: {
    readonly warn: (message: string, meta?: Readonly<Record<string, unknown>>) => void;
  };
}

/** Supervised notifications background child runtime handle. */
export interface NotificationsProcessorRuntime {
  /** Underlying supervised processor with single-tick testability. */
  readonly processor: NotificationProcessor;
  /** Live-probing health check HTTP handler serving `/health`. */
  readonly fetchHealth: (request: Request) => Promise<Response>;
  /** Start background loops ONLY when required dependencies (authorityVerifier) are ready. */
  readonly start: (intervalMs?: number) => void;
  /** Drain and stop background loops cleanly. */
  readonly stop: (drainTimeoutMs?: number) => Promise<void>;
}

const FAIL_CLOSED_VERIFIER: TargetAuthorityVerifierPort = {
  verifyBindingAuthority: () =>
    Promise.resolve({ authorized: false, reason: 'authority_unavailable' }),
};

/** Create the notifications background child runtime with live-probing `/health` readiness. */
export function createNotificationsProcessorRuntime(
  options: CreateNotificationsProcessorRuntimeOptions = {},
): NotificationsProcessorRuntime {
  const customStoresInjected = options.stores !== undefined;
  const kv = options.kv ?? (customStoresInjected ? undefined : new MemoryKvAdapter());
  const stores = options.stores ?? createKvNotificationStores(kv!);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
  const providers = options.providers ?? [];
  const channelAdapters = options.channelAdapters ?? [];
  const circuitBreaker = options.circuitBreaker ??
    createKvCircuitBreaker(kv ?? new MemoryKvAdapter());
  const addressChannelOnlyReady = providers.length === 0 &&
    channelAdapters.length > 0 &&
    options.recipientAuthorityVerifier !== undefined &&
    options.channelAddressResolver !== undefined;
  const verifierConfigured = options.authorityVerifier !== undefined || addressChannelOnlyReady;

  const processor = createNotificationProcessor({
    stores,
    providers,
    ...(channelAdapters.length > 0 ? { channelAdapters } : {}),
    clock,
    authorityVerifier: options.authorityVerifier ?? FAIL_CLOSED_VERIFIER,
    ...(options.recipientAuthorityVerifier
      ? { recipientAuthorityVerifier: options.recipientAuthorityVerifier }
      : {}),
    ...(options.channelAddressResolver
      ? { channelAddressResolver: options.channelAddressResolver }
      : {}),
    ...(options.digestPepper !== undefined ? { digestPepper: options.digestPepper } : {}),
    ...(options.defaultWalletHoldMs !== undefined
      ? { defaultWalletHoldMs: options.defaultWalletHoldMs }
      : {}),
    ...(options.archiveSuppressesChannels
      ? { archiveSuppressesChannels: options.archiveSuppressesChannels }
      : {}),
    circuitBreaker,
    ...(options.tenantSchedule ? { tenantSchedule: options.tenantSchedule } : {}),
    ...(options.retentionHours !== undefined ? { retentionHours: options.retentionHours } : {}),
    ...(options.eventPublisher ? { eventPublisher: options.eventPublisher } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.gateway
      ? {
        onFanoutSubscriber: async (entry, signal) => {
          const parsed = JSON.parse(entry.payloadJson) as {
            readonly kind: string;
            readonly locale?: string;
            readonly channels?: readonly ('in_app' | 'push' | 'email' | 'sms')[];
            readonly payload: JsonObject;
            readonly excludeActorId?: string;
            readonly delivery?: {
              readonly expiresAtIso?: string;
              readonly urgency?: 'very-low' | 'low' | 'normal' | 'high';
              readonly collapseKey?: string;
              readonly respectQuietHours?: boolean;
              readonly respectTenantSchedule?: boolean;
              readonly deferOutsideWindow?: boolean;
              readonly allowAmbiguousRetry?: boolean;
              readonly transitSkewAllowanceSeconds?: number;
            };
            readonly correlationId?: string;
          };
          await options.gateway!.sendUnknown(
            {
              kind: parsed.kind,
              idempotencyKey: entry.idempotencyKey,
              ...(parsed.locale ? { locale: parsed.locale } : {}),
              recipient: {
                type: 'principal',
                tenantKey: entry.tenantKey,
                principalId: entry.principalId,
                ...(parsed.excludeActorId ? { excludeActorId: parsed.excludeActorId } : {}),
              },
              ...(parsed.channels ? { channels: parsed.channels } : {}),
              payload: parsed.payload,
              ...(parsed.delivery
                ? {
                  delivery: {
                    ...(parsed.delivery.expiresAtIso
                      ? { expiresAt: Temporal.Instant.from(parsed.delivery.expiresAtIso) }
                      : {}),
                    urgency: parsed.delivery.urgency,
                    collapseKey: parsed.delivery.collapseKey,
                    respectQuietHours: parsed.delivery.respectQuietHours,
                    respectTenantSchedule: parsed.delivery.respectTenantSchedule,
                    deferOutsideWindow: parsed.delivery.deferOutsideWindow,
                    allowAmbiguousRetry: parsed.delivery.allowAmbiguousRetry,
                    transitSkewAllowanceSeconds: parsed.delivery.transitSkewAllowanceSeconds,
                  },
                }
                : {}),
              ...(parsed.correlationId ? { correlationId: parsed.correlationId } : {}),
              originatedAt: entry.originatedAt,
            },
            signal,
          );
        },
      }
      : {}),
  });

  let state: 'starting' | 'ready' | 'draining' = 'starting';
  let started = false;

  return {
    processor,

    fetchHealth: async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      if (url.pathname !== '/health' && url.pathname !== '/health/ready') {
        return new Response('Not Found', { status: 404 });
      }

      // B3 / #2912: Actively probe the ACTUAL backing store (`stores.healthCheck()`, injected `stores`, or `kv`)
      let storeOk = true;
      try {
        if (stores.healthCheck) {
          const res = await stores.healthCheck();
          storeOk = res.ok;
        } else if (customStoresInjected) {
          await stores.outbox.listPendingFanoutTasks(1);
        } else if (kv) {
          await kv.get(['ns_notif_proc_health_probe']);
        }
      } catch {
        storeOk = false;
      }

      const providerChecks = await Promise.all(
        providers.map(async (p) =>
          p.health
            ? await p.health().catch(() => ({ ok: false, provider: p.provider }))
            : { ok: true, provider: p.provider }
        ),
      );
      const providersOk = providerChecks.every((c) => c.ok);
      const registryReady = started && verifierConfigured;
      const dependencyReady = storeOk && providersOk;
      const isReady = state === 'ready' && registryReady && dependencyReady;

      const reason = !started
        ? 'not_started'
        : !verifierConfigured
        ? 'authority_verifier_missing'
        : !storeOk
        ? 'store_unreachable'
        : !providersOk
        ? 'provider_unhealthy'
        : undefined;

      const payload: NotificationsProcessorHealth = {
        state: isReady ? 'ready' : state === 'draining' ? 'draining' : 'starting',
        registryReady,
        dependencyReady,
        version: PLUGIN_PACKAGE_VERSION,
        providers: [
          ...providers.map((p) => p.provider),
          ...channelAdapters.map((a) => `${a.channel}:${a.provider}`),
        ],
        ...(reason ? { reason } : {}),
      };
      return Response.json(payload, { status: isReady ? 200 : 503 });
    },

    start: (intervalMs = 2_000) => {
      started = true;
      // S-B1 / B2: NEVER acquire or suppress outbox work while authorityVerifier is absent!
      if (!verifierConfigured) {
        state = 'starting';
        return;
      }
      state = 'ready';
      processor.start(intervalMs);
    },

    stop: async (drainTimeoutMs = 5_000) => {
      state = 'draining';
      started = false;
      await processor.stop(drainTimeoutMs);
    },
  };
}

function hasExplicitProcessorKvEnv(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return Boolean(
    env.NETSCRIPT_NOTIFICATIONS_KV_PATH?.trim() ||
      env.REDIS_URI?.trim() ||
      env.GARNET_URI?.trim() ||
      env.KV_REDIS_URL?.trim() ||
      env.REDIS_URL?.trim() ||
      env.ConnectionStrings__redis?.trim() ||
      env.ConnectionStrings__garnet?.trim(),
  );
}

/**
 * Resolve processor configuration from environment variables, optional runtime JSON config, and
 * optional `NETSCRIPT_NOTIFICATIONS_HOST_MODULE` hooks (`#2899`, `#2901`, `#2906`, `#2912`).
 */
export async function createNotificationsProcessorRuntimeFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: {
    readonly kv?: KvStore;
    readonly stores?: NotificationStores;
    readonly clock?: NotificationClockPort;
    readonly allowEphemeralMemory?: boolean;
  } = {},
): Promise<{
  readonly runtime: NotificationsProcessorRuntime;
  readonly appOrigin: string;
  readonly retentionHours?: number;
  readonly close?: () => Promise<void>;
}> {
  const runtimeConfig = await loadNotificationsRuntimeConfig(env);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };

  let kv: KvStore | undefined = options.kv;
  let close: (() => Promise<void>) | undefined;
  const hasHostModule = Boolean(env.NETSCRIPT_NOTIFICATIONS_HOST_MODULE?.trim());

  // #2912: Skip opening KV when explicit `options.stores` is supplied or when a PG-only host module
  // is configured without KV env.
  if (!kv && !options.stores && (!hasHostModule || hasExplicitProcessorKvEnv(env))) {
    const opened = await openNotificationsKvStore({
      env,
      allowEphemeralMemory: options.allowEphemeralMemory,
    });
    kv = opened.kv;
    close = opened.close;
  }

  const initialStores = options.stores ?? (kv ? createKvNotificationStores(kv) : undefined);
  const provisionalOrigin = env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ??
    runtimeConfig.appOrigin ?? 'https://app.local';
  const hostHooks = await loadNotificationsHostHooks({
    role: 'processor',
    env,
    ...(kv ? { kv } : {}),
    ...(initialStores ? { stores: initialStores } : {}),
    clock,
    appOrigin: provisionalOrigin,
  });

  if (!options.stores && !hostHooks.stores && !kv) {
    const opened = await openNotificationsKvStore({
      env,
      allowEphemeralMemory: options.allowEphemeralMemory,
    });
    kv = opened.kv;
    close = opened.close;
  }

  const appOrigin = resolveNotificationsAppOrigin({
    env,
    appOrigin: hostHooks.appOrigin,
    runtimeConfig,
  });
  const retentionHours = resolveNotificationsRetentionHours({
    env,
    retentionHours: hostHooks.retentionHours,
    runtimeConfig,
  });
  const stores = options.stores ?? hostHooks.stores ?? createKvNotificationStores(kv!);
  const providers = hostHooks.providers ?? resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const authorityVerifier = hostHooks.authorityVerifier ?? resolveHostAuthorityVerifierFromEnv(env);
  const eventPublisher = hostHooks.eventPublisher ??
    (isDurableStreamsConfigured(env)
      ? createNotificationsStreamsPublisher({ producerId: 'notifications-processor' })
      : undefined);
  const rateBudget = hostHooks.rateBudget ??
    (kv ? createKvNotificationRateBudget(kv) : createInMemoryNotificationRateBudget());
  const logger = hostHooks.logger ?? {
    warn: (message, meta) => {
      console.warn(`[notifications-processor] ${message}`, meta ?? {});
    },
  };
  const gateway = buildGatewayFromHostHooks({
    hooks: hostHooks,
    stores,
    providers,
    clock,
    appOrigin,
    rateBudget,
    eventPublisher,
  }) ?? createDefaultNotificationsGateway({
    stores,
    providers,
    ...(hostHooks.enabledProviders ? { enabledProviders: hostHooks.enabledProviders } : {}),
    ...(hostHooks.channelAdapters ? { channelAdapters: hostHooks.channelAdapters } : {}),
    ...(hostHooks.enabledChannels ? { enabledChannels: hostHooks.enabledChannels } : {}),
    clock,
    appOrigin,
    rateBudget,
    ...(eventPublisher ? { eventPublisher } : {}),
    logger,
  });
  const runtime = createNotificationsProcessorRuntime({
    clock,
    ...(kv ? { kv } : {}),
    stores,
    providers,
    ...(hostHooks.channelAdapters ? { channelAdapters: hostHooks.channelAdapters } : {}),
    gateway,
    logger,
    ...(authorityVerifier ? { authorityVerifier } : {}),
    ...(hostHooks.recipientAuthorityVerifier
      ? { recipientAuthorityVerifier: hostHooks.recipientAuthorityVerifier }
      : {}),
    ...(hostHooks.channelAddressResolver
      ? { channelAddressResolver: hostHooks.channelAddressResolver }
      : {}),
    ...(hostHooks.digestPepper !== undefined ? { digestPepper: hostHooks.digestPepper } : {}),
    ...(hostHooks.defaultWalletHoldMs !== undefined
      ? { defaultWalletHoldMs: hostHooks.defaultWalletHoldMs }
      : {}),
    ...(hostHooks.archiveSuppressesChannels
      ? { archiveSuppressesChannels: hostHooks.archiveSuppressesChannels }
      : {}),
    ...(hostHooks.circuitBreaker ? { circuitBreaker: hostHooks.circuitBreaker } : {}),
    ...(hostHooks.tenantSchedule ? { tenantSchedule: hostHooks.tenantSchedule } : {}),
    ...(retentionHours !== undefined ? { retentionHours } : {}),
    ...(eventPublisher ? { eventPublisher } : {}),
  });
  return {
    runtime,
    appOrigin,
    ...(retentionHours !== undefined ? { retentionHours } : {}),
    ...(close ? { close } : {}),
  };
}

if (import.meta.main) {
  const env = Deno.env.toObject();
  const rawPort = env.PORT ? Number.parseInt(env.PORT, 10) : 0;
  const port = Number.isInteger(rawPort) && rawPort >= 0 ? rawPort : 0;
  const { runtime, close } = await createNotificationsProcessorRuntimeFromEnv(env);
  runtime.start();
  const server = Deno.serve({ port }, runtime.fetchHealth);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await runtime.stop();
    } finally {
      try {
        await server.shutdown();
      } finally {
        await close?.();
      }
    }
  };
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    try {
      Deno.addSignalListener(sig, () => {
        void shutdown();
      });
    } catch {
      // Signal unsupported on this platform
    }
  }
}
