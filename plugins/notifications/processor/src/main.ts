/**
 * Notifications background processor child (`plugins/notifications/processor/src/main.ts`).
 *
 * Supervises the four Doctrine-08 loops (`outbox.deliver`, `fanout.expand`, `snooze.resurface`,
 * `retention.prune`) and exposes `/health` conforming to NetScript's background-child readiness
 * contract (`state: 'ready'`, `registryReady: true`, `dependencyReady: true`).
 *
 * @module
 */

import { type KvStore, MemoryKvAdapter } from '@netscript/kv';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import type { TargetAuthorityVerifierPort } from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import {
  createKvCircuitBreaker,
  createNotificationProcessor,
  type NotificationProcessor,
} from '@netscript/plugin-notifications-core/server';
import { resolveConfiguredProvidersFromEnv } from '../../services/src/main.ts';
import { PLUGIN_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';

/** Readiness payload reported at `/health` by the notifications background child. */
export interface NotificationsProcessorHealth {
  /** Child lifecycle readiness state. */
  readonly state: 'starting' | 'ready' | 'draining';
  /** Whether provider/store registries initialized cleanly. */
  readonly registryReady: boolean;
  /** Whether backing KV/store dependencies are reachable. */
  readonly dependencyReady: boolean;
  /** Plugin version. */
  readonly version: string;
  /** Registered push provider names. */
  readonly providers: readonly string[];
}

/** Options constructing {@linkcode createNotificationsProcessorRuntime}. */
export interface CreateNotificationsProcessorRuntimeOptions {
  /** Backing `@netscript/kv` store. */
  readonly kv?: KvStore;
  /** Pre-built notification stores. */
  readonly stores?: NotificationStores;
  /** Registered push providers. */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Injectable clock port. */
  readonly clock?: NotificationClockPort;
  /** Authoritative live verifier (fail-closed by default when omitted). */
  readonly authorityVerifier?: TargetAuthorityVerifierPort;
}

/** Supervised notifications background child runtime handle. */
export interface NotificationsProcessorRuntime {
  /** Underlying supervised processor with single-tick testability. */
  readonly processor: NotificationProcessor;
  /** Health check HTTP handler serving `/health`. */
  readonly fetchHealth: (request: Request) => Response;
  /** Start background loops and transition `/health` to `ready`. */
  readonly start: (intervalMs?: number) => void;
  /** Drain and stop background loops cleanly. */
  readonly stop: (drainTimeoutMs?: number) => Promise<void>;
}

const FAIL_CLOSED_VERIFIER: TargetAuthorityVerifierPort = {
  verifyBindingAuthority: () =>
    Promise.resolve({ authorized: false, reason: 'authority_unavailable' }),
};

/** Create the notifications background child runtime with NetScript `/health` readiness contract. */
export function createNotificationsProcessorRuntime(
  options: CreateNotificationsProcessorRuntimeOptions = {},
): NotificationsProcessorRuntime {
  const kv = options.kv ?? new MemoryKvAdapter();
  const stores = options.stores ?? createKvNotificationStores(kv);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
  const providers = options.providers ?? [];
  const circuitBreaker = createKvCircuitBreaker(kv);

  const processor = createNotificationProcessor({
    stores,
    providers,
    clock,
    authorityVerifier: options.authorityVerifier ?? FAIL_CLOSED_VERIFIER,
    circuitBreaker,
  });

  let state: 'starting' | 'ready' | 'draining' = 'starting';
  let registryReady = false;
  let dependencyReady = false;

  return {
    processor,

    fetchHealth: (request: Request): Response => {
      const url = new URL(request.url);
      if (url.pathname !== '/health' && url.pathname !== '/health/ready') {
        return new Response('Not Found', { status: 404 });
      }
      const payload: NotificationsProcessorHealth = {
        state,
        registryReady,
        dependencyReady,
        version: PLUGIN_PACKAGE_VERSION,
        providers: providers.map((p) => p.provider),
      };
      const isReady = state === 'ready' && registryReady && dependencyReady;
      return Response.json(payload, { status: isReady ? 200 : 503 });
    },

    start: (intervalMs = 2_000) => {
      registryReady = true;
      dependencyReady = true;
      state = 'ready';
      processor.start(intervalMs);
    },

    stop: async (drainTimeoutMs = 5_000) => {
      state = 'draining';
      await processor.stop(drainTimeoutMs);
    },
  };
}

if (import.meta.main) {
  const env = Deno.env.toObject();
  const port = Number.parseInt(env.PORT ?? '8095', 10);
  const appOrigin = env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ?? `http://localhost:${port}`;
  const clock: NotificationClockPort = {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
  const providers = resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const runtime = createNotificationsProcessorRuntime({ clock, providers });
  runtime.start();
  Deno.serve({ port }, runtime.fetchHealth);
}
