/**
 * Notifications HTTP API service entrypoint (`plugins/notifications/services/src/main.ts`).
 *
 * Thin Archetype-5 composition root built on `@netscript/plugin/service` (`createPluginService`),
 * `@netscript/service/auth` (`createContractAuthorizer`), and `@netscript/plugin-streams-core/proxy`
 * (`createNotificationsStreamProxyMount`).
 *
 * @module
 */

import '@netscript/kv/redis';

import type { KvStore } from '@netscript/kv';
import { mountPluginContract } from '@netscript/plugin/contract-base';
import type { PluginServiceContext } from '@netscript/plugin/sdk';
import {
  type AuthorizerPort,
  createPluginService,
  type HealthCheck,
  type PluginRawRoute,
} from '@netscript/plugin/service';
import type { RegisteredChannelAdapter } from '@netscript/plugin-notifications-core/channels';
import { notificationsContract } from '@netscript/plugin-notifications-core/contracts/v1';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import type {
  CapabilityProofVerifierPort,
  NotificationCircuitBreakerPort,
  NotificationRateBudgetPort,
  NotificationRevocationSourcePort,
  TargetAuthorityVerifierPort,
} from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import type {
  InboxEventPublisherPort,
  NotificationGatewaySurface,
} from '@netscript/plugin-notifications-core/server';
import { createFcmProvider } from '@netscript/push-fcm';
import { createWebPushProvider } from '@netscript/push-webpush';
import type { StreamProxyClockPort } from '@netscript/plugin-streams-core/proxy';
import type { CorsOptions, RunningService, ServeOptions, ServiceApp } from '@netscript/service';
import {
  type AuthenticatorPort,
  createContractAuthorizer,
  type Principal,
} from '@netscript/service/auth';
import { PLUGIN_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';
import {
  buildGatewayFromHostHooks,
  createDefaultNotificationsGateway,
  createInMemoryNotificationRateBudget,
  createKvNotificationRateBudget,
  loadNotificationsHostHooks,
  resolveHostAuthFromEnv,
  resolveHostAuthorityVerifierFromEnv,
} from './host-wiring.ts';
import {
  DEFAULT_MAX_BINDINGS_PER_CAPABILITY,
  DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
  notificationsRouter,
  type NotificationsRouterContext,
} from './router.ts';
import {
  loadNotificationsRuntimeConfig,
  openNotificationsKvStore,
  resolveNotificationsAppOrigin,
} from './store.ts';
import {
  createNotificationsStreamProxyMount,
  createNotificationsStreamsPublisher,
  isDurableStreamsConfigured,
} from './streams.ts';

export type { PluginServiceContext } from '@netscript/plugin/sdk';
export type { RunningService, ServiceApp } from '@netscript/service';
export {
  isProductionEnv,
  loadNotificationsRuntimeConfig,
  type NotificationsRuntimeConfig,
  openNotificationsKvStore,
  resolveNotificationsAppOrigin,
  resolveNotificationsRetentionHours,
} from './store.ts';
export {
  buildGatewayFromHostHooks,
  createDefaultNotificationsGateway,
  createInMemoryNotificationRateBudget,
  createKvNotificationRateBudget,
  DEFAULT_NOTIFICATIONS_CONTRACT,
  loadNotificationsHostHooks,
  type NotificationsHostHooks,
  type NotificationsHostHooksContext,
  type NotificationsHostHooksFactory,
  type ResolvedHostAuth,
  resolveHostAuthFromEnv,
  resolveHostAuthorityVerifierFromEnv,
} from './host-wiring.ts';
export {
  createNotificationsWebhookRoute,
  type CreateNotificationsWebhookRouteOptions,
  DEFAULT_NOTIFICATIONS_WEBHOOK_PATH,
  type NotificationsWebhookProviderBinding,
  type UncorrelatedWebhookEventContext,
  type WebhookDeliveryEventLike,
  type WebhookSecretRefLike,
  type WebhookSecretResolverLike,
  type WebhookVerifierLike,
} from './webhooks.ts';
export {
  createNotificationsStreamProxyMount,
  createNotificationsStreamsPublisher,
  isDurableStreamsConfigured,
} from './streams.ts';

const NOTIFICATIONS_CONTRACT_MOUNT = { version: 'v1', namespace: 'notifications' } as const;

const FAIL_CLOSED_AUTHENTICATOR: AuthenticatorPort = {
  authenticate: () => Promise.resolve({ ok: false, reason: 'authenticator_not_configured' }),
};

const FAIL_CLOSED_AUTHORITY_VERIFIER: TargetAuthorityVerifierPort = {
  verifyBindingAuthority: () =>
    Promise.resolve({ authorized: false, reason: 'authority_unavailable' }),
};

/** Service-constructed dependencies passed to a {@linkcode NotificationsGatewayFactory} (`#2901`, `#2912`). */
export interface NotificationsGatewayFactoryDeps {
  /** Shared KV store when configured (`undefined` on PostgreSQL-only hosts without KV, `#2912`). */
  readonly kv?: KvStore;
  readonly stores: NotificationStores;
  readonly providers: readonly RegisteredPushProvider[];
  readonly channelAdapters?: readonly RegisteredChannelAdapter[];
  readonly enabledChannels?: readonly ('email' | 'sms')[];
  readonly clock: NotificationClockPort;
  readonly appOrigin: string;
  readonly rateBudget: NotificationRateBudgetPort;
  readonly eventPublisher?: InboxEventPublisherPort;
}

/** Factory building a custom {@linkcode NotificationGatewaySurface} from the service's shared dependencies (`#2901`). */
export type NotificationsGatewayFactory = (
  deps: NotificationsGatewayFactoryDeps,
) => NotificationGatewaySurface;

/** Options constructing the notifications oRPC + SSE service application (`#2912`, `#2917`). */
export interface CreateNotificationsServiceAppOptions {
  /**
   * Optional backing `@netscript/kv` store. Required only when `stores` is omitted; PostgreSQL-only
   * hosts passing `stores` (e.g. `createPostgresNotificationStores`) may omit `kv` (`#2912`).
   */
  readonly kv?: KvStore;
  /** Pre-built notification stores (defaults to `createKvNotificationStores(kv)` when `kv` is provided). */
  readonly stores?: NotificationStores;
  /** Registered push providers (`@netscript/push-webpush`, `@netscript/push-fcm`, etc.). */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Optional registered Layer 2 address-channel adapters (`email`, `sms`). */
  readonly channelAdapters?: readonly RegisteredChannelAdapter[];
  /** Optional address channels enabled for enqueueing when delivery runs in a separate processor. */
  readonly enabledChannels?: readonly ('email' | 'sms')[];
  /** Injectable Temporal clock port. */
  readonly clock?: NotificationClockPort;
  /** Authoritative `@netscript/service` authenticator (fail-closed if omitted). */
  readonly authenticator?: AuthenticatorPort;
  /** Optional custom `@netscript/service` authorizer overriding `createContractAuthorizer` (`#2901`). */
  readonly authorizer?: AuthorizerPort;
  /** Optional extra raw HTTP routes mounted beside the notifications oRPC contract (`#2901`, `#2917`). */
  readonly rawRoutes?: readonly PluginRawRoute[];
  /** Fail-closed live binding & SSE authority verifier (fail-closed if omitted). */
  readonly authorityVerifier?: TargetAuthorityVerifierPort;
  /** Optional scoped circuit breaker inspected by `operatorGetChannelHealth` (`#2917`). */
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  /** Optional real-time revocation source wired into the SSE stream proxy. */
  readonly revocationSource?: NotificationRevocationSourcePort;
  /** Optional account-free capability proof verifier. */
  readonly capabilityVerifier?: CapabilityProofVerifierPort;
  /** Optional rate-budget port (defaults to KV-backed when `kv` is provided, else in-memory). */
  readonly rateBudget?: NotificationRateBudgetPort;
  /** Optional notification gateway or factory receiving the service's shared stores/providers/budget (`#2901`). */
  readonly gateway?: NotificationGatewaySurface | NotificationsGatewayFactory;
  /** Application origin for default gateway URL validation (default `'https://app.local'`). */
  readonly appOrigin?: string;
  /** Maximum active bindings per principal (default `20`). */
  readonly maxBindingsPerPrincipal?: number;
  /** Maximum active bindings per capability grant (default `5`). */
  readonly maxBindingsPerCapability?: number;
  /** Optional Durable Streams proxy overrides (for tests or custom stream hosts). */
  readonly streamProxy?: {
    readonly baseUrl?: string | (() => string);
    readonly upstreamAuth?: () =>
      | Readonly<Record<string, string>>
      | Promise<Readonly<Record<string, string>>>;
    readonly fetch?: typeof fetch;
    readonly recheckEveryMs?: number | null;
    readonly clock?: StreamProxyClockPort;
    readonly allowedOrigins?: readonly string[];
  };
  /** Optional custom internal-caller predicate forwarded to `createContractAuthorizer`. */
  readonly isInternalCaller?: (principal: Principal) => boolean;
  /** Optional CORS configuration forwarded to `createPluginService`. */
  readonly cors?: CorsOptions;
}

/** Options starting a listening notifications service via {@linkcode startNotificationsService}. */
export interface StartNotificationsServiceOptions
  extends Omit<CreateNotificationsServiceAppOptions, 'kv'> {
  /** Optional pre-opened `KvStore` override (otherwise opened via `openNotificationsKvStore`). */
  readonly kv?: KvStore;
  /** Optional listener options forwarded to `.serve()`. */
  readonly serve?: ServeOptions;
  /** Optional request log level. */
  readonly requestLevel?: 'debug' | 'info';
  /** Optional response log level. */
  readonly responseLevel?: 'debug' | 'info';
}

/**
 * Resolve configured first-party push providers (`@netscript/push-webpush` and `@netscript/push-fcm`)
 * from explicit environment variables.
 */
export function resolveConfiguredProvidersFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  clock: NotificationClockPort,
  appOrigin: string,
): RegisteredPushProvider[] {
  const providers: RegisteredPushProvider[] = [];
  const vapidPublic = env.NETSCRIPT_WEBPUSH_VAPID_PUBLIC_KEY;
  const vapidPrivate = env.NETSCRIPT_WEBPUSH_VAPID_PRIVATE_KEY;
  const vapidSubject = env.NETSCRIPT_WEBPUSH_VAPID_SUBJECT;
  if (vapidPublic && vapidPrivate && vapidSubject) {
    providers.push(
      createWebPushProvider({
        publicKey: vapidPublic,
        privateKey: vapidPrivate,
        subject: vapidSubject,
        keyVersion: env.NETSCRIPT_WEBPUSH_VAPID_KEY_VERSION ?? 'v1',
        appOrigin,
        clock,
      }),
    );
  }
  const fcmProjectId = env.NETSCRIPT_FCM_PROJECT_ID;
  const fcmClientEmail = env.NETSCRIPT_FCM_CLIENT_EMAIL;
  const fcmPrivateKey = env.NETSCRIPT_FCM_PRIVATE_KEY;
  if (fcmProjectId && fcmClientEmail && fcmPrivateKey) {
    providers.push(
      createFcmProvider({
        credentials: {
          projectId: fcmProjectId,
          clientEmail: fcmClientEmail,
          privateKeyPem: fcmPrivateKey,
          ...(env.NETSCRIPT_FCM_PRIVATE_KEY_ID
            ? { privateKeyId: env.NETSCRIPT_FCM_PRIVATE_KEY_ID }
            : {}),
        },
        appOrigin,
        clock,
      }),
    );
  }
  return providers;
}

function buildServiceHealthChecks(
  stores: NotificationStores,
  kv: KvStore | undefined,
  customStoresProvided: boolean,
): HealthCheck[] {
  const checks: HealthCheck[] = [];
  if (customStoresProvided || stores.healthCheck) {
    checks.push({
      name: 'stores',
      check: async () => {
        try {
          if (stores.healthCheck) {
            const res = await stores.healthCheck();
            return res.ok
              ? { healthy: true }
              : { healthy: false, message: res.details ?? 'stores_unhealthy' };
          }
          await stores.outbox.listPendingFanoutTasks(1);
          return { healthy: true };
        } catch {
          return { healthy: false, message: 'stores_unreachable' };
        }
      },
    });
  }
  if (kv) {
    checks.push({
      name: 'kv',
      check: async () => {
        try {
          await kv.get(['ns_notif_api_health_probe']);
          return { healthy: true };
        } catch {
          return { healthy: false, message: 'kv_unreachable' };
        }
      },
    });
  }
  return checks;
}

function hasExplicitKvEnv(
  ctx: { readonly kv?: unknown; readonly getKv?: unknown } | undefined,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return Boolean(
    ctx?.kv ||
      ctx?.getKv ||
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
 * Build the Hono/oRPC {@linkcode ServiceApp} for `plugins/notifications` backed by
 * `createPluginService`, `createContractAuthorizer`, and `bindStreamProxy`.
 *
 * Supports KV-backed and PostgreSQL-only hosts (`#2912`): when `stores` is provided, `kv` is
 * optional and `/health` probes `stores.healthCheck()` without requiring Redis/KV.
 */
export function createNotificationsServiceApp(
  options: CreateNotificationsServiceAppOptions,
): ServiceApp {
  if (!options.stores && !options.kv) {
    throw new Error(
      'createNotificationsServiceApp requires either `stores` (e.g. createPostgresNotificationStores) or `kv`.',
    );
  }
  const stores = options.stores ?? createKvNotificationStores(options.kv!);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
  const providers = options.providers ?? [];
  const providerMap = new Map<string, RegisteredPushProvider>(
    providers.map((p) => [p.provider, p]),
  );
  const authenticator = options.authenticator ?? FAIL_CLOSED_AUTHENTICATOR;
  const authorityVerifier = options.authorityVerifier ?? FAIL_CLOSED_AUTHORITY_VERIFIER;
  const rateBudget = options.rateBudget ??
    (options.kv
      ? createKvNotificationRateBudget(options.kv)
      : createInMemoryNotificationRateBudget());
  const resolvedAppOrigin = options.appOrigin ?? 'https://app.local';
  const gateway: NotificationGatewaySurface = typeof options.gateway === 'function'
    ? options.gateway({
      ...(options.kv ? { kv: options.kv } : {}),
      stores,
      providers,
      ...(options.channelAdapters ? { channelAdapters: options.channelAdapters } : {}),
      ...(options.enabledChannels ? { enabledChannels: options.enabledChannels } : {}),
      clock,
      appOrigin: resolvedAppOrigin,
      rateBudget,
    })
    : options.gateway ?? createDefaultNotificationsGateway({
      stores,
      providers,
      ...(options.channelAdapters ? { channelAdapters: options.channelAdapters } : {}),
      ...(options.enabledChannels ? { enabledChannels: options.enabledChannels } : {}),
      clock,
      appOrigin: resolvedAppOrigin,
      rateBudget,
    });
  const maxBindingsPerPrincipal = options.maxBindingsPerPrincipal ??
    DEFAULT_MAX_BINDINGS_PER_PRINCIPAL;
  const maxBindingsPerCapability = options.maxBindingsPerCapability ??
    DEFAULT_MAX_BINDINGS_PER_CAPABILITY;

  const mountedContract = mountPluginContract(notificationsContract, NOTIFICATIONS_CONTRACT_MOUNT);
  const authorizer = options.authorizer ?? createContractAuthorizer(
    mountedContract,
    options.isInternalCaller ? { isInternalCaller: options.isInternalCaller } : undefined,
  );
  const streamProxyMount = createNotificationsStreamProxyMount({
    authorityVerifier,
    ...(options.revocationSource ? { revocationSource: options.revocationSource } : {}),
    ...(options.streamProxy ?? {}),
  });

  const builder = createPluginService<typeof notificationsRouter, NotificationsRouterContext>(
    notificationsRouter,
    {
      name: 'notifications',
      version: PLUGIN_PACKAGE_VERSION,
      auth: { authn: { authenticator }, authz: { authorizer } },
      ...(options.cors ? { cors: options.cors } : {}),
      ...(options.rawRoutes && options.rawRoutes.length > 0
        ? { rawRoutes: options.rawRoutes }
        : {}),
      openApi: {
        title: 'NetScript Notifications API',
        description:
          'First-class notifications, sovereign Web Push, FCM HTTP v1, email transport channel, and composable in-app inbox.',
      },
      healthChecks: buildServiceHealthChecks(stores, options.kv, options.stores !== undefined),
      context: (c) => ({
        principal: c.get('principal'),
        ...(options.kv ? { kv: options.kv } : {}),
        stores,
        providers: providerMap,
        clock,
        authorityVerifier,
        ...(options.circuitBreaker ? { circuitBreaker: options.circuitBreaker } : {}),
        rateBudget,
        gateway,
        ...(options.isInternalCaller ? { isInternalCaller: options.isInternalCaller } : {}),
        ...(options.capabilityVerifier ? { capabilityVerifier: options.capabilityVerifier } : {}),
        maxBindingsPerPrincipal,
        maxBindingsPerCapability,
      }),
    },
  ).withStreamProxy(streamProxyMount);

  return builder.build();
}

/**
 * Start the Notifications API service using host-provided {@linkcode PluginServiceContext}
 * infrastructure (`ctx.kv`, `ctx.env`, `ctx.dispose`).
 *
 * PostgreSQL-only hosts supplying `options.stores` (or returning `stores` from
 * `NETSCRIPT_NOTIFICATIONS_HOST_MODULE`) skip opening KV completely (`#2912`).
 */
export async function startNotificationsService(
  ctx: PluginServiceContext,
  options: StartNotificationsServiceOptions = {},
): Promise<RunningService> {
  const env: Readonly<Record<string, string | undefined>> = {
    ...Deno.env.toObject(),
    ...ctx.env,
  };
  const runtimeConfig = await loadNotificationsRuntimeConfig(env);
  const rawPort = options.serve?.port ?? (env.PORT ? Number.parseInt(env.PORT, 10) : 0);
  const portValue = Number.isInteger(rawPort) && rawPort >= 0 ? rawPort : 0;
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };

  let kv: KvStore | undefined = options.kv;
  let kvClose: (() => Promise<void>) | undefined;
  const hasHostModule = Boolean(env.NETSCRIPT_NOTIFICATIONS_HOST_MODULE?.trim());

  // #2912: Do NOT open KV when explicit `options.stores` is supplied and `options.kv` is omitted.
  // When `NETSCRIPT_NOTIFICATIONS_HOST_MODULE` is set without KV env, let the host module supply
  // PostgreSQL stores before falling back to opening KV.
  if (!kv && !options.stores && (!hasHostModule || hasExplicitKvEnv(ctx, env))) {
    const opened = await openNotificationsKvStore({ ctx, env });
    kv = opened.kv;
    kvClose = opened.close;
  }

  const initialStores = options.stores ?? (kv ? createKvNotificationStores(kv) : undefined);
  const provisionalOrigin = options.appOrigin ?? env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ??
    runtimeConfig.appOrigin ?? 'https://app.local';
  const hostHooks = await loadNotificationsHostHooks({
    role: 'service',
    env,
    ...(kv ? { kv } : {}),
    ...(initialStores ? { stores: initialStores } : {}),
    clock,
    appOrigin: provisionalOrigin,
  });

  if (!options.stores && !hostHooks.stores && !kv) {
    const opened = await openNotificationsKvStore({ ctx, env });
    kv = opened.kv;
    kvClose = opened.close;
  }

  const appOrigin = resolveNotificationsAppOrigin({
    env,
    appOrigin: options.appOrigin ?? hostHooks.appOrigin,
    runtimeConfig,
  });
  const stores = options.stores ?? hostHooks.stores ?? createKvNotificationStores(kv!);
  const customStoresProvided = options.stores !== undefined || hostHooks.stores !== undefined;
  const providers = options.providers ?? hostHooks.providers ??
    resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const channelAdapters = options.channelAdapters ?? hostHooks.channelAdapters;
  const enabledChannels = options.enabledChannels ?? hostHooks.enabledChannels;
  const providerMap = new Map<string, RegisteredPushProvider>(
    providers.map((p) => [p.provider, p]),
  );
  const resolvedAuth = resolveHostAuthFromEnv(env);
  const authenticator = options.authenticator ?? hostHooks.authenticator ??
    resolvedAuth.authenticator;
  const isInternalCaller = options.isInternalCaller ?? hostHooks.isInternalCaller ??
    resolvedAuth.isInternalCaller;
  const authorityVerifier = options.authorityVerifier ??
    hostHooks.authorityVerifier ??
    resolveHostAuthorityVerifierFromEnv(env) ??
    FAIL_CLOSED_AUTHORITY_VERIFIER;
  const circuitBreaker = options.circuitBreaker ?? hostHooks.circuitBreaker;
  const capabilityVerifier = options.capabilityVerifier ?? hostHooks.capabilityVerifier;
  const revocationSource = options.revocationSource ?? hostHooks.revocationSource;
  const rateBudget = options.rateBudget ?? hostHooks.rateBudget ??
    (kv ? createKvNotificationRateBudget(kv) : createInMemoryNotificationRateBudget());
  const eventPublisher = hostHooks.eventPublisher ??
    (isDurableStreamsConfigured(env)
      ? createNotificationsStreamsPublisher({ producerId: 'notifications-api' })
      : undefined);
  const gateway: NotificationGatewaySurface = typeof options.gateway === 'function'
    ? options.gateway({
      ...(kv ? { kv } : {}),
      stores,
      providers,
      ...(channelAdapters ? { channelAdapters } : {}),
      ...(enabledChannels ? { enabledChannels } : {}),
      clock,
      appOrigin,
      rateBudget,
      ...(eventPublisher ? { eventPublisher } : {}),
    })
    : options.gateway ??
      buildGatewayFromHostHooks({
        hooks: hostHooks,
        stores,
        providers,
        clock,
        appOrigin,
        rateBudget,
        eventPublisher,
      }) ??
      createDefaultNotificationsGateway({
        stores,
        providers,
        ...(hostHooks.enabledProviders ? { enabledProviders: hostHooks.enabledProviders } : {}),
        ...(channelAdapters ? { channelAdapters } : {}),
        ...(enabledChannels ? { enabledChannels } : {}),
        clock,
        appOrigin,
        rateBudget,
        ...(eventPublisher ? { eventPublisher } : {}),
        ...(hostHooks.logger ? { logger: hostHooks.logger } : {}),
      });

  const mountedContract = mountPluginContract(notificationsContract, NOTIFICATIONS_CONTRACT_MOUNT);
  const authorizer = options.authorizer ?? hostHooks.authorizer ??
    createContractAuthorizer(mountedContract, { isInternalCaller });
  const rawRoutes = options.rawRoutes ?? hostHooks.rawRoutes;
  const streamProxyMount = createNotificationsStreamProxyMount({
    authorityVerifier,
    ...(revocationSource ? { revocationSource } : {}),
    ...(options.streamProxy ?? {}),
  });

  const cleanupHooks: (() => Promise<void> | void)[] = [];
  if (kvClose) cleanupHooks.push(kvClose);
  if (ctx.dispose) cleanupHooks.push(ctx.dispose);

  const builder = createPluginService<typeof notificationsRouter, NotificationsRouterContext>(
    notificationsRouter,
    {
      name: 'notifications',
      version: PLUGIN_PACKAGE_VERSION,
      port: portValue,
      auth: { authn: { authenticator }, authz: { authorizer } },
      logger: {
        requestLevel: options.requestLevel ?? 'debug',
        responseLevel: options.responseLevel ?? 'debug',
      },
      ...(options.cors ? { cors: options.cors } : {}),
      ...(rawRoutes && rawRoutes.length > 0 ? { rawRoutes } : {}),
      openApi: {
        title: 'NetScript Notifications API',
        description:
          'First-class notifications, sovereign Web Push, FCM HTTP v1, email transport channel, and composable in-app inbox.',
      },
      healthChecks: buildServiceHealthChecks(stores, kv, customStoresProvided),
      context: (c) => ({
        principal: c.get('principal'),
        ...(kv ? { kv } : {}),
        stores,
        providers: providerMap,
        clock,
        authorityVerifier,
        ...(circuitBreaker ? { circuitBreaker } : {}),
        rateBudget,
        gateway,
        isInternalCaller,
        ...(capabilityVerifier ? { capabilityVerifier } : {}),
        maxBindingsPerPrincipal: options.maxBindingsPerPrincipal ??
          runtimeConfig.maxBindingsPerPrincipal ??
          DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
        maxBindingsPerCapability: options.maxBindingsPerCapability ??
          runtimeConfig.maxBindingsPerCapabilityGrant ??
          DEFAULT_MAX_BINDINGS_PER_CAPABILITY,
      }),
    },
  ).withStreamProxy(streamProxyMount);

  return await builder.serve({
    ...options.serve,
    port: portValue,
    onCleanup: [...(options.serve?.onCleanup ?? []), ...cleanupHooks],
    disposeDatabaseOnSignal: !ctx.dispose,
  });
}

/** Default host plugin service factory invoked by NetScript plugin service bootstrap. */
export default async function createNotificationsService(
  ctx: PluginServiceContext,
  options: StartNotificationsServiceOptions = {},
): Promise<RunningService> {
  return await startNotificationsService(ctx, options);
}

type PluginServiceBootstrap = {
  createPluginServiceContext(pluginName: string): Promise<PluginServiceContext>;
};

async function loadNotificationsServiceContext(): Promise<PluginServiceContext> {
  const bootstrapModule = Deno.env.get('NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE');
  if (!bootstrapModule) {
    throw new Error(
      'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE is required to start notifications service directly.',
    );
  }
  const bootstrap = await import(bootstrapModule) as PluginServiceBootstrap;
  return await bootstrap.createPluginServiceContext('notifications');
}

if (import.meta.main) {
  const ctx = await loadNotificationsServiceContext();
  await createNotificationsService(ctx);
}
