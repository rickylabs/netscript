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
import type { JsonObject } from '@netscript/plugin-notifications-core/contract';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import type {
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
  /** Backing `@netscript/kv` store (shared durable store in production). */
  readonly kv?: KvStore;
  /** Pre-built notification stores. */
  readonly stores?: NotificationStores;
  /** Registered push providers. */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Injectable clock port. */
  readonly clock?: NotificationClockPort;
  /** Authoritative live verifier (REQUIRED for `/health` readiness & loop start; fail-closed if omitted). */
  readonly authorityVerifier?: TargetAuthorityVerifierPort;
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
  const kv = options.kv ?? new MemoryKvAdapter();
  const stores = options.stores ?? createKvNotificationStores(kv);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
  const providers = options.providers ?? [];
  const circuitBreaker = createKvCircuitBreaker(kv);
  const verifierConfigured = options.authorityVerifier !== undefined;

  const processor = createNotificationProcessor({
    stores,
    providers,
    clock,
    authorityVerifier: options.authorityVerifier ?? FAIL_CLOSED_VERIFIER,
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
            readonly channels?: readonly ('in_app' | 'push')[];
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

      // B3: Actively probe the ACTUAL backing store (injected `stores` OR backing `kv`) & providers
      let storeOk = true;
      try {
        if (customStoresInjected) {
          await stores.outbox.listPendingFanoutTasks(1);
        } else {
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
        providers: providers.map((p) => p.provider),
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

/**
 * Resolve processor configuration from environment variables, optional runtime JSON config, and
 * optional `NETSCRIPT_NOTIFICATIONS_HOST_MODULE` hooks (`#2899`, `#2901`, `#2906`).
 */
export async function createNotificationsProcessorRuntimeFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: {
    readonly kv?: KvStore;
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
  const { kv, close } = await openNotificationsKvStore({
    env,
    kv: options.kv,
    allowEphemeralMemory: options.allowEphemeralMemory,
  });
  const initialStores = createKvNotificationStores(kv);
  const provisionalOrigin = env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ??
    runtimeConfig.appOrigin ?? 'https://app.local';
  const hostHooks = await loadNotificationsHostHooks({
    role: 'processor',
    env,
    kv,
    stores: initialStores,
    clock,
    appOrigin: provisionalOrigin,
  });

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
  const stores = hostHooks.stores ?? initialStores;
  const providers = hostHooks.providers ?? resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const authorityVerifier = hostHooks.authorityVerifier ?? resolveHostAuthorityVerifierFromEnv(env);
  const eventPublisher = hostHooks.eventPublisher ??
    (isDurableStreamsConfigured(env)
      ? createNotificationsStreamsPublisher({ producerId: 'notifications-processor' })
      : undefined);
  const rateBudget = hostHooks.rateBudget ?? createKvNotificationRateBudget(kv);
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
    clock,
    appOrigin,
    rateBudget,
    ...(eventPublisher ? { eventPublisher } : {}),
    logger,
  });
  const runtime = createNotificationsProcessorRuntime({
    clock,
    kv,
    stores,
    providers,
    gateway,
    logger,
    ...(authorityVerifier ? { authorityVerifier } : {}),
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
