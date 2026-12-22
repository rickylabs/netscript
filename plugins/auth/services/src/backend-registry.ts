/**
 * Auth backend registry composition for the plugin service.
 *
 * @module
 */

import { createBetterAuthBackend, createNetscriptBetterAuth } from '@netscript/auth-better-auth';
import {
  createKvOAuthBackend,
  createKvOAuthStore,
  defineOAuthProvider,
  presetProviderKind,
} from '@netscript/auth-kv-oauth';
import {
  createWorkosBackend,
  createWorkosRevocationStore,
  type WorkosCookieSession,
  type WorkosRevocationClient,
  type WorkosSessionAuthenticationResult,
  type WorkosSessionRefreshResult,
} from '@netscript/auth-workos';
import { getKv, MemoryKvAdapter, type WatchableKv } from '@netscript/kv';
import { AuthConfigSchema, type AuthRateLimitConfig } from '@netscript/plugin-auth-core/config';
import {
  AuthBackendNotFoundError,
  type AuthBackendPort,
  createAuthBackendRegistry,
  type ResolvedAuthBackendRegistry,
} from '@netscript/plugin-auth-core/ports';
import {
  createWorkosRevocationWorker,
  type WorkosRevocationWorker,
  type WorkosRevocationWorkerOptions,
} from './workos-revocation-worker.ts';
import { resolveKvOAuthSubjectSource } from './kv-oauth-subject.ts';

/** Backend names supported by the auth plugin v1 service. */
export type AuthPluginBackendName = 'kv-oauth' | 'workos' | 'better-auth';

/** Appsettings shape inspected by the auth service composition root. */
export type AuthServiceAppsettings = Readonly<{
  auth?: {
    backend?: string;
    audit?: { salt?: string };
    environment?: Readonly<Record<string, string>>;
    /** Native endpoint quotas; lower-case appsettings take precedence. */
    rateLimit?: AuthRateLimitConfig;
  };
  Auth?: {
    Backend?: string;
    Audit?: { Salt?: string };
    Environment?: Readonly<Record<string, string>>;
    /** Native endpoint quotas for the capitalized appsettings group. */
    RateLimit?: AuthRateLimitConfig;
  };
}>;

/** Options accepted by auth backend registry construction. */
export type CreateAuthServiceBackendRegistryOptions = Readonly<{
  env?: Readonly<Record<string, string | undefined>>;
  appsettings?: AuthServiceAppsettings;
  dbClient?: unknown;
  kv?: WatchableKv;
  fetch?: typeof fetch;
  /** Scheduling dependencies for the service-owned WorkOS worker. */
  workosRevocationWorkerOptions?: WorkosRevocationWorkerOptions;
  /** Official WorkOS SDK seam, supplied by hosts or contract tests. */
  workos?: WorkosRevocationClient & {
    readonly userManagement: {
      loadSealedSession(
        options: { sessionData: string; cookiePassword: string },
      ): WorkosSdkCookieSession;
    };
  };
}>;

type WorkosSdkAuthenticationFailure = Readonly<{
  authenticated: false;
  reason: string;
}>;

type WorkosSdkAuthenticationSuccess = Readonly<{
  authenticated: true;
  accessToken: string;
  authenticationMethod?: string;
  sessionId: string;
  organizationId?: string;
  role?: string;
  roles?: readonly string[];
  permissions?: readonly string[];
  entitlements?: readonly string[];
  featureFlags?: readonly string[];
  user: { readonly id: string };
  impersonator?: unknown;
}>;

type WorkosSdkAuthenticationResult =
  | WorkosSdkAuthenticationSuccess
  | WorkosSdkAuthenticationFailure;

type WorkosSdkRefreshSuccess =
  & Omit<WorkosSdkAuthenticationSuccess, 'accessToken'>
  & Readonly<{
    authenticated: true;
    sealedSession?: string;
    session?: unknown;
  }>;

type WorkosSdkRefreshResult = WorkosSdkRefreshSuccess | WorkosSdkAuthenticationFailure;

type WorkosSdkCookieSession = Readonly<{
  authenticate(): Promise<WorkosSdkAuthenticationResult>;
  refresh(options?: {
    readonly cookiePassword?: string;
    readonly organizationId?: string;
  }): Promise<WorkosSdkRefreshResult>;
}>;

/** Resolved auth backend registry and its service cookie policy. */
export type AuthServiceBackendRegistry =
  & ResolvedAuthBackendRegistry
  & Readonly<{
    /** Cookie name resolved from the backend's effective environment. */
    cookieName: string;
    /** Service-owned worker for the selected WorkOS backend. */
    background?: WorkosRevocationWorker;
  }>;

/** Creates a single-active auth backend registry and its resolved cookie policy. */
export async function createAuthServiceBackendRegistry(
  options: CreateAuthServiceBackendRegistryOptions = {},
): Promise<AuthServiceBackendRegistry> {
  const configuredEnv = {
    ...(options.appsettings?.auth?.environment ?? options.appsettings?.Auth?.Environment ?? {}),
    ...(options.env ?? Deno.env.toObject()),
  };
  const env = {
    ...configuredEnv,
    NETSCRIPT_AUTH_COOKIE_NAME: configuredEnv.NETSCRIPT_AUTH_COOKIE_NAME ?? '__Host-ns_session',
  };
  const activeName = resolveActiveBackendName(env, options.appsettings);
  const backend = await createActiveBackend(activeName, { ...options, env });
  return {
    ...createAuthBackendRegistry(
      new Map<string, AuthBackendPort>([[activeName, backend]]),
      activeName,
    ),
    cookieName: env.NETSCRIPT_AUTH_COOKIE_NAME,
    background: backend.background,
  };
}

/** Resolve the active backend name from appsettings and `NETSCRIPT_AUTH_BACKEND`. */
export function resolveActiveBackendName(
  env: Readonly<Record<string, string | undefined>>,
  appsettings?: AuthServiceAppsettings,
): AuthPluginBackendName {
  const configured = env.NETSCRIPT_AUTH_BACKEND ?? appsettings?.auth?.backend ??
    appsettings?.Auth?.Backend ?? 'kv-oauth';
  const parsed = AuthConfigSchema.parse({ backend: configured });
  if (
    parsed.backend === 'kv-oauth' || parsed.backend === 'workos' || parsed.backend === 'better-auth'
  ) {
    return parsed.backend;
  }
  throw new AuthBackendNotFoundError(parsed.backend, ['kv-oauth', 'workos', 'better-auth']);
}

async function createActiveBackend(
  backendName: AuthPluginBackendName,
  options: CreateAuthServiceBackendRegistryOptions,
): Promise<AuthBackendPort & { readonly background?: WorkosRevocationWorker }> {
  const env = options.env ?? Deno.env.toObject();
  if (backendName === 'kv-oauth') {
    const provider = resolveKvOAuthProviderEnv(env);
    return await createKvOAuthBackend({
      provider: defineOAuthProvider({
        id: env.NETSCRIPT_AUTH_PROVIDER_ID ?? 'default',
        displayName: env.NETSCRIPT_AUTH_PROVIDER_DISPLAY_NAME,
        clientId: provider.clientId,
        clientSecret: env.NETSCRIPT_AUTH_CLIENT_SECRET,
        // OAuth presets use explicit endpoints, even if an old shell or deployment supplies issuer.
        issuer: presetProviderKind(env.NETSCRIPT_AUTH_PROVIDER_ID ?? '') === 'oauth'
          ? undefined
          : env.NETSCRIPT_AUTH_ISSUER,
        authorizationEndpoint: provider.authorizationEndpoint,
        tokenEndpoint: provider.tokenEndpoint,
        userInfoEndpoint: env.NETSCRIPT_AUTH_USERINFO_ENDPOINT,
        subject: resolveKvOAuthSubjectSource(env),
        redirectUri: provider.redirectUri,
        scopes: env.NETSCRIPT_AUTH_SCOPES?.split(/\s+/).filter(Boolean),
      }),
      store: options.kv
        ? await createKvOAuthStore({
          kv: options.kv,
          encryptionKey: resolveKvOAuthKey(env),
        })
        : undefined,
      fetch: options.fetch,
      allowInsecureRequests: env.NETSCRIPT_AUTH_ALLOW_INSECURE_REQUESTS === 'true',
      allowInsecureHttpRequests: env.NETSCRIPT_AUTH_ALLOW_INSECURE_HTTP_REQUESTS === 'true',
      trustProxyHeaders: env.NETSCRIPT_AUTH_TRUST_PROXY_HEADERS === 'true',
      cookie: {
        name: env.NETSCRIPT_AUTH_COOKIE_NAME,
        secure: env.NETSCRIPT_AUTH_COOKIE_SECURE === 'true'
          ? true
          : env.NETSCRIPT_AUTH_COOKIE_SECURE === 'false'
          ? false
          : undefined,
        allowInsecureDev: env.NETSCRIPT_AUTH_ALLOW_INSECURE_HTTP_REQUESTS === 'true',
      },
    });
  }
  if (backendName === 'workos') {
    const workos = options.workos ?? await createWorkosSdk(env);
    const clockSkewMs = positiveMilliseconds(env.WORKOS_CLOCK_SKEW_MS, 60_000);
    const revocations = createWorkosRevocationStore(options.kv ?? await getKv(), {
      maxAccessTokenLifetimeMs: positiveMilliseconds(
        env.WORKOS_ACCESS_TOKEN_MAX_LIFETIME_MS,
        86_400_000,
      ),
      clockSkewMs,
    });
    const background = createWorkosRevocationWorker(
      revocations,
      workos,
      Date.now,
      options.workosRevocationWorkerOptions,
    );
    const backend = createWorkosBackend({
      revocations: {
        ...revocations,
        async revokeSubject(subject, revokedAt) {
          const job = await revocations.revokeSubject(subject, revokedAt);
          background.wake();
          return job;
        },
      },
      cookie: { name: env.NETSCRIPT_AUTH_COOKIE_NAME },
      workos: {
        userManagement: {
          loadSealedSession: (sessionOptions) =>
            createWorkosCookieSession(workos.userManagement.loadSealedSession(sessionOptions)),
        },
      },
      cookiePassword: requiredEnv(env, 'WORKOS_COOKIE_PASSWORD'),
      providers: [{ id: 'workos', displayName: 'WorkOS' }],
    });
    return Object.assign(backend, {
      background,
    });
  }

  const { rateLimit } = AuthConfigSchema.parse({
    rateLimit: options.appsettings?.auth?.rateLimit ?? options.appsettings?.Auth?.RateLimit,
  });
  const drizzleSpace = resolveDrizzleAuthSpace(options.dbClient);
  return createBetterAuthBackend({
    auth: drizzleSpace !== undefined
      ? createNetscriptBetterAuth({
        space: drizzleSpace,
        secret: requiredEnv(env, 'BETTER_AUTH_SECRET'),
        ...(rateLimit === undefined ? {} : {
          betterAuthOptions: { rateLimit: { customRules: rateLimit.customRules } },
        }),
      })
      : createNetscriptBetterAuth({
        prisma: options.dbClient ?? {},
        provider: betterAuthPrismaProvider(env.DB_PROVIDER),
        secret: requiredEnv(env, 'BETTER_AUTH_SECRET'),
        ...(rateLimit === undefined ? {} : {
          betterAuthOptions: { rateLimit: { customRules: rateLimit.customRules } },
        }),
      }),
    sessionTokenSecret: requiredEnv(env, 'BETTER_AUTH_SECRET'),
    providers: [{ id: 'better-auth', displayName: 'better-auth' }],
  });
}

function resolveDrizzleAuthSpace(
  candidate: unknown,
): Parameters<typeof createNetscriptBetterAuth>[0] extends infer Opts
  ? Opts extends { readonly space: infer S } ? S | undefined : never
  : never {
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const direct = isSpaceHandle(candidate) ? candidate : undefined;
  if (direct) return direct;
  const spaces = Reflect.get(candidate, 'spaces');
  if (typeof spaces === 'object' && spaces !== null) {
    const authSpace = Reflect.get(spaces, 'ns_auth');
    if (isSpaceHandle(authSpace)) return authSpace;
  }
  return undefined;
}

function isSpaceHandle(
  value: unknown,
): value is Parameters<typeof createNetscriptBetterAuth>[0] extends infer Opts
  ? Opts extends { readonly space: infer S } ? S : never
  : never {
  if (typeof value !== 'object' || value === null) return false;
  const descriptor = Reflect.get(value, 'descriptor');
  return typeof descriptor === 'object' &&
    descriptor !== null &&
    typeof Reflect.get(descriptor, 'id') === 'string' &&
    typeof Reflect.get(descriptor, 'dialect') === 'string' &&
    typeof Reflect.get(descriptor, 'schema') === 'object' &&
    Reflect.get(descriptor, 'schema') !== null &&
    typeof Reflect.get(value, 'execute') === 'function';
}

async function createWorkosSdk(env: Readonly<Record<string, string | undefined>>) {
  const { WorkOS } = await import('@workos-inc/node');
  return new WorkOS(requiredEnv(env, 'WORKOS_API_KEY'), {
    clientId: requiredEnv(env, 'WORKOS_CLIENT_ID'),
  });
}

function positiveMilliseconds(value: string | undefined, fallback: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new RangeError('WorkOS lifetime and skew must be positive integer milliseconds.');
  }
  return parsed;
}

function createWorkosCookieSession(
  session: WorkosSdkCookieSession,
): WorkosCookieSession {
  return {
    async authenticate(): Promise<WorkosSessionAuthenticationResult> {
      return normalizeWorkosAuthentication(await session.authenticate());
    },
    async refresh(options): Promise<WorkosSessionRefreshResult> {
      return normalizeWorkosRefresh(await session.refresh(options));
    },
  };
}

function normalizeWorkosAuthentication(
  result: WorkosSdkAuthenticationResult,
): WorkosSessionAuthenticationResult {
  if (!result.authenticated) {
    return result;
  }
  return {
    ...result,
    user: { id: result.user.id },
  };
}

function normalizeWorkosRefresh(
  result: WorkosSdkRefreshResult,
): WorkosSessionRefreshResult {
  if (!result.authenticated) {
    return result;
  }
  return {
    ...result,
    user: { id: result.user.id },
  };
}

function requiredEnv(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is required for the selected auth backend.`);
  }
  return value;
}

function betterAuthPrismaProvider(value: string | undefined) {
  if (value === 'postgres') return 'postgresql';
  if (
    value === 'sqlite' || value === 'mysql' || value === 'mongodb' || value === 'sqlserver' ||
    value === 'cockroachdb' || value === 'postgresql'
  ) {
    return value;
  }
  return 'postgresql';
}

function resolveKvOAuthProviderEnv(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<{
  clientId: string;
  redirectUri: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
}> {
  return {
    clientId: env.NETSCRIPT_AUTH_CLIENT_ID ?? 'netscript-auth-local',
    redirectUri: env.NETSCRIPT_AUTH_REDIRECT_URI ??
      `${localAuthOrigin(env)}/api/v1/auth/callback`,
    authorizationEndpoint: env.NETSCRIPT_AUTH_AUTHORIZATION_ENDPOINT ??
      (env.NETSCRIPT_AUTH_ISSUER
        ? undefined
        : `${localAuthOrigin(env)}/v1/auth/signin/not-configured`),
    tokenEndpoint: env.NETSCRIPT_AUTH_TOKEN_ENDPOINT ??
      (env.NETSCRIPT_AUTH_ISSUER
        ? undefined
        : `${localAuthOrigin(env)}/v1/auth/token/not-configured`),
  };
}

function localAuthOrigin(env: Readonly<Record<string, string | undefined>>): string {
  return `http://localhost:${requiredEnv(env, 'PORT')}`; // aspire-host-port-ok: own origin from Aspire-allocated PORT
}

function resolveKvOAuthKey(env: Readonly<Record<string, string | undefined>>): ArrayBuffer {
  const configured = requiredEnv(env, 'NETSCRIPT_AUTH_KV_OAUTH_KEY');
  const normalized = configured.replaceAll('-', '+').replaceAll('_', '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  if (bytes.byteLength !== 32) {
    throw new Error('NETSCRIPT_AUTH_KV_OAUTH_KEY must decode to exactly 32 bytes.');
  }
  return copyArrayBuffer(bytes);
}

function copyArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

/** Creates a test-friendly kv-oauth registry using an in-memory KV adapter. */
export async function createInMemoryKvOAuthRegistry(
  options: Omit<CreateAuthServiceBackendRegistryOptions, 'kv'> = {},
): Promise<ResolvedAuthBackendRegistry> {
  return await createAuthServiceBackendRegistry({
    ...options,
    kv: new MemoryKvAdapter(),
    env: {
      NETSCRIPT_AUTH_BACKEND: 'kv-oauth',
      NETSCRIPT_AUTH_CLIENT_ID: 'client_test',
      NETSCRIPT_AUTH_CLIENT_SECRET: 'secret_test',
      NETSCRIPT_AUTH_AUTHORIZATION_ENDPOINT: 'https://issuer.example.test/oauth/authorize',
      NETSCRIPT_AUTH_TOKEN_ENDPOINT: 'https://issuer.example.test/oauth/token',
      NETSCRIPT_AUTH_REDIRECT_URI: 'https://app.example.test/api/v1/auth/callback',
      NETSCRIPT_AUTH_KV_OAUTH_KEY: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
      NETSCRIPT_AUTH_ALLOW_INSECURE_HTTP_REQUESTS: 'true',
      ...(options.env ?? {}),
    },
  });
}
