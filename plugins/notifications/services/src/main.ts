/**
 * Notifications HTTP API service entrypoint (`plugins/notifications/services/src/main.ts`).
 *
 * Thin Archetype-5 composition root built on `@netscript/plugin/service` (`createPluginService`),
 * `@netscript/service/auth` (`createContractAuthorizer`), and `@netscript/plugin-streams-core/proxy`
 * (`createNotificationsStreamProxyMount`).
 *
 * Mounts:
 * - All 28 contract-validated oRPC v1 procedures under `/api/v1/notifications/*` and
 *   `/api/rpc/v1/notifications/*`
 * - Authenticated per-recipient SSE inbox proxy at `GET /api/v1/notifications/inbox/stream`
 * - Live-probing `/health` readiness endpoint
 *
 * @module
 */

import '@netscript/kv/redis';

import type { KvStore } from '@netscript/kv';
import { mountPluginContract } from '@netscript/plugin/contract-base';
import type { PluginServiceContext } from '@netscript/plugin/sdk';
import { createPluginService } from '@netscript/plugin/service';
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
import type { NotificationGateway } from '@netscript/plugin-notifications-core/server';
import { createFcmProvider } from '@netscript/push-fcm';
import { createWebPushProvider } from '@netscript/push-webpush';
import type { StreamProxyClockPort } from '@netscript/plugin-streams-core/proxy';
import type { CorsOptions, RunningService, ServeOptions, ServiceApp } from '@netscript/service';
import {
  type AuthenticatorPort,
  createContractAuthorizer,
  createStaticCredentialAuthenticator,
  type Principal,
} from '@netscript/service/auth';
import { PLUGIN_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';
import {
  DEFAULT_MAX_BINDINGS_PER_CAPABILITY,
  DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
  notificationsRouter,
  type NotificationsRouterContext,
} from './router.ts';
import { openNotificationsKvStore } from './store.ts';
import { createNotificationsStreamProxyMount } from './streams.ts';

export type { PluginServiceContext } from '@netscript/plugin/sdk';
export type { RunningService, ServiceApp } from '@netscript/service';
export { openNotificationsKvStore } from './store.ts';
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
  /** Fail-closed live binding & SSE authority verifier (fail-closed if omitted). */
  readonly authorityVerifier?: TargetAuthorityVerifierPort;
  /** Optional real-time revocation source wired into the SSE stream proxy. */
  readonly revocationSource?: NotificationRevocationSourcePort;
  /** Optional account-free capability proof verifier. */
  readonly capabilityVerifier?: CapabilityProofVerifierPort;
  /** Optional rate-budget port enforced on test sends & capability enrollment. */
  readonly rateBudget?: NotificationRateBudgetPort;
  /** Optional notification gateway wired into `dispatch` and `invokeAction`. */
  // deno-lint-ignore no-explicit-any
  readonly gateway?: NotificationGateway<any>;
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
 * Build a host authenticator from environment configuration when booted via Aspire/scaffold.
 *
 * Supports `NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN` (for service-to-service internal dispatch,
 * topic writes, and operator inspection) and/or remote session introspection against
 * `NETSCRIPT_AUTH_SERVICE_URL` (`services__auth-api__http__0`). Fails closed if neither is set.
 */
export function resolveHostAuthenticatorFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): AuthenticatorPort {
  const internalToken = env.NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN?.trim();
  const authServiceUrl = (
    env.NETSCRIPT_AUTH_SERVICE_URL ??
      env.services__auth_api__http__0 ??
      env['services__auth-api__http__0']
  )?.trim()?.replace(/\/$/, '');

  const staticAuth = internalToken
    ? createStaticCredentialAuthenticator({
      credentials: {
        [internalToken]: {
          subject: 'service:notifications-internal',
          scopes: [
            'notifications:send',
            'notifications:topics:write',
            'notifications:inspect',
            'notifications:test:send',
          ],
          roles: ['service', 'internal'],
          claims: {
            audience: 'internal',
            tenantKey: env.NETSCRIPT_NOTIFICATIONS_DEFAULT_TENANT?.trim() || 'default',
          },
        },
      },
    })
    : undefined;

  if (!staticAuth && !authServiceUrl) {
    return FAIL_CLOSED_AUTHENTICATOR;
  }

  return {
    authenticate: async (req) => {
      if (staticAuth) {
        const res = await staticAuth.authenticate(req);
        if (res.ok) return res;
      }
      if (!authServiceUrl) {
        return { ok: false, reason: 'invalid_credential' };
      }
      try {
        const headers = new Headers();
        const incomingHeaders = req.headers();
        const authHeader = incomingHeaders.get('authorization');
        const cookieHeader = incomingHeaders.get('cookie');
        if (authHeader) headers.set('authorization', authHeader);
        if (cookieHeader) headers.set('cookie', cookieHeader);
        if (!authHeader && !cookieHeader) {
          return { ok: false, reason: 'missing_credential' };
        }
        const sessionRes = await fetch(`${authServiceUrl}/api/v1/auth/session`, {
          method: 'GET',
          headers,
          redirect: 'error',
        });
        if (!sessionRes.ok) {
          return { ok: false, reason: 'session_unauthenticated' };
        }
        const body = (await sessionRes.json()) as {
          readonly active?: boolean;
          readonly authenticated?: boolean;
          readonly user?: { readonly id?: string };
          readonly session?: {
            readonly id?: string;
            readonly expiresAt?: string;
            readonly tenantId?: string;
            readonly organizationId?: string;
          };
        };
        const userId = body.user?.id;
        if (!userId || body.active === false || body.authenticated === false) {
          return { ok: false, reason: 'session_inactive' };
        }
        const principal: Principal = {
          subject: userId,
          scopes: [],
          roles: ['user'],
          scheme: 'custom',
          claims: {
            tenantKey: body.session?.tenantId ?? body.session?.organizationId ?? 'default',
            ...(body.session?.id ? { sessionId: body.session.id } : {}),
            ...(body.session?.expiresAt ? { sessionExpiresAt: body.session.expiresAt } : {}),
          },
        };
        return { ok: true, principal };
      } catch {
        return { ok: false, reason: 'auth_service_unreachable' };
      }
    },
  };
}

/**
 * Build a live `TargetAuthorityVerifierPort` backed by `NETSCRIPT_AUTH_SERVICE_URL` when
 * configured in the host environment. Returns `undefined` if no remote auth service is configured
 * so callers fail closed unless an explicit verifier is injected.
 */
export function resolveHostAuthorityVerifierFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): TargetAuthorityVerifierPort | undefined {
  const authServiceUrl = (
    env.NETSCRIPT_AUTH_SERVICE_URL ??
      env.services__auth_api__http__0 ??
      env['services__auth-api__http__0']
  )?.trim()?.replace(/\/$/, '');
  if (!authServiceUrl) return undefined;
  return {
    verifyBindingAuthority: async (binding, now, signal) => {
      if (binding.owner.type === 'principal' && binding.owner.sessionExpiresAt) {
        if (Temporal.Instant.compare(binding.owner.sessionExpiresAt, now) <= 0) {
          return { authorized: false, reason: 'session_expired' };
        }
      }
      if (binding.owner.type === 'capability' && binding.owner.grantExpiresAt) {
        if (Temporal.Instant.compare(binding.owner.grantExpiresAt, now) <= 0) {
          return { authorized: false, reason: 'grant_revoked' };
        }
      }
      try {
        const res = await fetch(`${authServiceUrl}/health`, {
          method: 'GET',
          redirect: 'error',
          signal,
        });
        if (!res.ok) return { authorized: false, reason: 'authority_unavailable' };
        return {
          authorized: true,
          ...(binding.owner.type === 'principal' && binding.owner.sessionExpiresAt
            ? { effectiveExpiresAt: binding.owner.sessionExpiresAt }
            : binding.owner.type === 'capability' && binding.owner.grantExpiresAt
            ? { effectiveExpiresAt: binding.owner.grantExpiresAt }
            : {}),
        };
      } catch {
        return { authorized: false, reason: 'authority_unavailable' };
      }
    },
  };
}

/**
 * Build the Hono/oRPC {@linkcode ServiceApp} for `plugins/notifications` backed by
 * `createPluginService`, `createContractAuthorizer`, and `bindStreamProxy`.
 *
 * Ideal for direct `app.request(...)` contract testing and host mounting.
 */
export function createNotificationsServiceApp(
  options: CreateNotificationsServiceAppOptions,
): ServiceApp {
  const stores = options.stores ?? createKvNotificationStores(options.kv);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
  const providerMap = new Map<string, RegisteredPushProvider>(
    (options.providers ?? []).map((p) => [p.provider, p]),
  );
  const authenticator = options.authenticator ?? FAIL_CLOSED_AUTHENTICATOR;
  const authorityVerifier = options.authorityVerifier ?? FAIL_CLOSED_AUTHORITY_VERIFIER;
  const maxBindingsPerPrincipal = options.maxBindingsPerPrincipal ??
    DEFAULT_MAX_BINDINGS_PER_PRINCIPAL;
  const maxBindingsPerCapability = options.maxBindingsPerCapability ??
    DEFAULT_MAX_BINDINGS_PER_CAPABILITY;

  const mountedContract = mountPluginContract(notificationsContract, NOTIFICATIONS_CONTRACT_MOUNT);
  const authorizer = createContractAuthorizer(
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
      auth: {
        authn: { authenticator },
        authz: { authorizer },
      },
      ...(options.cors ? { cors: options.cors } : {}),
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
        stores,
        providers: providerMap,
        clock,
        authorityVerifier,
        ...(options.capabilityVerifier ? { capabilityVerifier: options.capabilityVerifier } : {}),
        ...(options.rateBudget ? { rateBudget: options.rateBudget } : {}),
        ...(options.gateway ? { gateway: options.gateway } : {}),
        maxBindingsPerPrincipal,
        maxBindingsPerCapability,
      }),
    },
  ).withStreamProxy(streamProxyMount);

  return builder.build();
}

/**
 * Start the Notifications API service using host-provided {@linkcode PluginServiceContext}
 * infrastructure (`getKv()`, `env`, `dispose`).
 */
export async function startNotificationsService(
  ctx: PluginServiceContext,
  options: StartNotificationsServiceOptions = {},
): Promise<RunningService> {
  const env: Readonly<Record<string, string | undefined>> = {
    ...Deno.env.toObject(),
    ...ctx.env,
  };
  const portValue = options.serve?.port ?? Number.parseInt(env.PORT ?? '8094', 10);
  const appOrigin = env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ?? `http://localhost:${portValue}`;
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };

  const opened = await openNotificationsKvStore({ ctx, env, kv: options.kv });
  const stores = options.stores ?? createKvNotificationStores(opened.kv);
  const providers = options.providers ?? resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const providerMap = new Map<string, RegisteredPushProvider>(
    providers.map((p) => [p.provider, p]),
  );
  const authenticator = options.authenticator ?? resolveHostAuthenticatorFromEnv(env);
  const authorityVerifier = options.authorityVerifier ??
    resolveHostAuthorityVerifierFromEnv(env) ??
    FAIL_CLOSED_AUTHORITY_VERIFIER;

  const mountedContract = mountPluginContract(notificationsContract, NOTIFICATIONS_CONTRACT_MOUNT);
  const authorizer = createContractAuthorizer(
    mountedContract,
    options.isInternalCaller ? { isInternalCaller: options.isInternalCaller } : undefined,
  );
  const streamProxyMount = createNotificationsStreamProxyMount({
    authorityVerifier,
    ...(options.revocationSource ? { revocationSource: options.revocationSource } : {}),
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
      auth: {
        authn: { authenticator },
        authz: { authorizer },
      },
      logger: {
        requestLevel: options.requestLevel ?? 'debug',
        responseLevel: options.responseLevel ?? 'debug',
      },
      ...(options.cors ? { cors: options.cors } : {}),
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
        stores,
        providers: providerMap,
        clock,
        authorityVerifier,
        ...(options.capabilityVerifier ? { capabilityVerifier: options.capabilityVerifier } : {}),
        ...(options.rateBudget ? { rateBudget: options.rateBudget } : {}),
        ...(options.gateway ? { gateway: options.gateway } : {}),
        maxBindingsPerPrincipal: options.maxBindingsPerPrincipal ??
          DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
        maxBindingsPerCapability: options.maxBindingsPerCapability ??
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
