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
  type PluginRawRoute,
} from '@netscript/plugin/service';
import { notificationsContract } from '@netscript/plugin-notifications-core/contracts/v1';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import type {
  CapabilityProofVerifierPort,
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

/** Service-constructed dependencies passed to a {@linkcode NotificationsGatewayFactory} (`#2901`). */
export interface NotificationsGatewayFactoryDeps {
  readonly kv: KvStore;
  readonly stores: NotificationStores;
  readonly providers: readonly RegisteredPushProvider[];
  readonly clock: NotificationClockPort;
  readonly appOrigin: string;
  readonly rateBudget: NotificationRateBudgetPort;
  readonly eventPublisher?: InboxEventPublisherPort;
}

/** Factory building a custom {@linkcode NotificationGatewaySurface} from the service's shared dependencies (`#2901`). */
export type NotificationsGatewayFactory = (
  deps: NotificationsGatewayFactoryDeps,
) => NotificationGatewaySurface;

/** Options constructing the notifications oRPC + SSE service application. */
export interface CreateNotificationsServiceAppOptions {
  /** Backing `@netscript/kv` store (required durable store in production). */
  readonly kv: KvStore;
  /** Pre-built notification stores (defaults to `createKvNotificationStores(kv)`). */
  readonly stores?: NotificationStores;
  /** Registered push providers (`@netscript/push-webpush`, `@netscript/push-fcm`, etc.). */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Injectable Temporal clock port. */
  readonly clock?: NotificationClockPort;
  /** Authoritative `@netscript/service` authenticator (fail-closed if omitted). */
  readonly authenticator?: AuthenticatorPort;
  /** Optional custom `@netscript/service` authorizer overriding `createContractAuthorizer` (`#2901`). */
  readonly authorizer?: AuthorizerPort;
  /** Optional extra raw HTTP routes mounted beside the notifications oRPC contract (`#2901`). */
  readonly rawRoutes?: readonly PluginRawRoute[];
  /** Fail-closed live binding & SSE authority verifier (fail-closed if omitted). */
  readonly authorityVerifier?: TargetAuthorityVerifierPort;
  /** Optional real-time revocation source wired into the SSE stream proxy. */
  readonly revocationSource?: NotificationRevocationSourcePort;
  /** Optional account-free capability proof verifier. */
  readonly capabilityVerifier?: CapabilityProofVerifierPort;
  /** Optional rate-budget port (defaults to KV-backed `createKvNotificationRateBudget`). */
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

/**
 * Build the Hono/oRPC {@linkcode ServiceApp} for `plugins/notifications` backed by
 * `createPluginService`, `createContractAuthorizer`, and `bindStreamProxy`.
 */
export function createNotificationsServiceApp(
  options: CreateNotificationsServiceAppOptions,
): ServiceApp {
  const stores = options.stores ?? createKvNotificationStores(options.kv);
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
  const rateBudget = options.rateBudget ?? createKvNotificationRateBudget(options.kv);
  const resolvedAppOrigin = options.appOrigin ?? 'https://app.local';
  const gateway: NotificationGatewaySurface = typeof options.gateway === 'function'
    ? options.gateway({
      kv: options.kv,
      stores,
      providers,
      clock,
      appOrigin: resolvedAppOrigin,
      rateBudget,
    })
    : options.gateway ?? createDefaultNotificationsGateway({
      stores,
      providers,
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
          'First-class notifications, sovereign Web Push, FCM HTTP v1, and composable in-app inbox.',
      },
      healthChecks: [
        {
          name: 'kv',
          check: async () => {
            try {
              await options.kv.get(['ns_notif_api_health_probe']);
              return { healthy: true };
            } catch {
              return { healthy: false, message: 'kv_unreachable' };
            }
          },
        },
      ],
      context: (c) => ({
        principal: c.get('principal'),
        kv: options.kv,
        stores,
        providers: providerMap,
        clock,
        authorityVerifier,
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

  const opened = await openNotificationsKvStore({ ctx, env, kv: options.kv });
  const initialStores = options.stores ?? createKvNotificationStores(opened.kv);
  const provisionalOrigin = options.appOrigin ?? env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ??
    runtimeConfig.appOrigin ?? 'https://app.local';
  const hostHooks = await loadNotificationsHostHooks({
    role: 'service',
    env,
    kv: opened.kv,
    stores: initialStores,
    clock,
    appOrigin: provisionalOrigin,
  });

  const appOrigin = resolveNotificationsAppOrigin({
    env,
    appOrigin: options.appOrigin ?? hostHooks.appOrigin,
    runtimeConfig,
  });
  const stores = options.stores ?? hostHooks.stores ?? initialStores;
  const providers = options.providers ?? hostHooks.providers ??
    resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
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
  const capabilityVerifier = options.capabilityVerifier ?? hostHooks.capabilityVerifier;
  const revocationSource = options.revocationSource ?? hostHooks.revocationSource;
  const rateBudget = options.rateBudget ?? hostHooks.rateBudget ??
    createKvNotificationRateBudget(opened.kv);
  const eventPublisher = hostHooks.eventPublisher ??
    (isDurableStreamsConfigured(env)
      ? createNotificationsStreamsPublisher({ producerId: 'notifications-api' })
      : undefined);
  const gateway: NotificationGatewaySurface = typeof options.gateway === 'function'
    ? options.gateway({
      kv: opened.kv,
      stores,
      providers,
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
  if (opened.close) cleanupHooks.push(opened.close);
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
          'First-class notifications, sovereign Web Push, FCM HTTP v1, and composable in-app inbox.',
      },
      healthChecks: [
        {
          name: 'kv',
          check: async () => {
            try {
              await opened.kv.get(['ns_notif_api_health_probe']);
              return { healthy: true };
            } catch {
              return { healthy: false, message: 'kv_unreachable' };
            }
          },
        },
      ],
      context: (c) => ({
        principal: c.get('principal'),
        kv: opened.kv,
        stores,
        providers: providerMap,
        clock,
        authorityVerifier,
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
