import type {
  AuthenticatorPort,
  AuthnRequest,
  AuthnResult,
  Principal,
} from '@netscript/service/auth';
import type { DbDialect } from '@netscript/database/ports';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import {
  type BetterAuthDrizzleConfig,
  betterAuthProvider,
  type BetterAuthSupportedProvider,
  isBetterAuthSpaceHandle,
  toBetterAuthDrizzleConfig,
} from './drizzle-bridge.ts';

export {
  type BetterAuthDrizzleConfig,
  betterAuthProvider,
  type BetterAuthSupportedProvider,
  isBetterAuthSpaceHandle,
  toBetterAuthDrizzleConfig,
};

const AUTH_PRISMA_MODEL_NAMES = {
  user: 'authUser',
  session: 'authSession',
  account: 'authAccount',
  verification: 'authVerification',
} as const;

/** Prisma providers supported by better-auth's first-party Prisma adapter. */
export type BetterAuthPrismaProvider =
  | 'sqlite'
  | 'cockroachdb'
  | 'mysql'
  | 'postgresql'
  | 'sqlserver'
  | 'mongodb';

/** Structural Prisma client accepted by better-auth's first-party Prisma adapter. */
export type BetterAuthPrismaClient = object;

/** Options for constructing a better-auth instance backed by a NetScript Drizzle database space. */
export interface NetscriptBetterAuthDrizzleOptions {
  /** Compiled NetScript auth space handle (for example, `db.spaces.ns_auth`). */
  readonly space: {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: Record<string, unknown>;
    };
    execute<T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T>;
  };
  /** Optional sibling space descriptors contributing plugin tables (for example, organization or two-factor). */
  readonly extensionSpaces?: readonly {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: Record<string, unknown>;
    };
  }[];
  /** Optional explicit dialect override validated via {@link betterAuthProvider}. */
  readonly dialect?: DbDialect;
  /** Enable better-auth Drizzle adapter debug logs. */
  readonly debugLogs?: boolean;
  /** Use plural better-auth table names. */
  readonly usePlural?: boolean;
  /** Enable better-auth adapter transactions when supported by the provider. */
  readonly transaction?: boolean;
  /** better-auth application name. */
  readonly appName?: string;
  /** better-auth base URL. */
  readonly baseURL?: string;
  /** better-auth base path. */
  readonly basePath?: string;
  /** better-auth secret. */
  readonly secret?: string;
  /** Origins trusted by better-auth. */
  readonly trustedOrigins?: string[];
  /** better-auth advanced runtime options used by NetScript tests and local adapters. */
  readonly advanced?: {
    readonly disableCSRFCheck?: boolean;
  };
  /** better-auth telemetry options. */
  readonly telemetry?: {
    readonly enabled?: boolean;
    readonly debug?: boolean;
  };
  /** better-auth server plugins. */
  readonly plugins?: BetterAuthOptions['plugins'];
  /**
   * Additional better-auth options not surfaced directly by NetScript.
   *
   * NetScript owns `database` through the Drizzle space adapter, and `plugins`
   * should use the dedicated top-level field.
   */
  readonly betterAuthOptions?: Omit<BetterAuthOptions, 'database' | 'plugins'>;
}

/**
 * Options for constructing a better-auth instance backed by either a canonical
 * NetScript Drizzle space (`{ space }`) or transitional consumer-owned Prisma (`{ prisma, provider }`).
 */
export type NetscriptBetterAuthOptions =
  | NetscriptBetterAuthDrizzleOptions
  | {
    /** Consumer-owned Prisma client (transitional; removed in W9). */
    readonly prisma: BetterAuthPrismaClient;
    /** Prisma provider name passed to better-auth's first-party Prisma adapter. */
    readonly provider: BetterAuthPrismaProvider;
    /** Enable better-auth Prisma adapter debug logs. */
    readonly debugLogs?: boolean;
    /** Use plural better-auth table names. */
    readonly usePlural?: boolean;
    /** Enable better-auth adapter transactions when supported by the provider. */
    readonly transaction?: boolean;
    /** better-auth application name. */
    readonly appName?: string;
    /** better-auth base URL. */
    readonly baseURL?: string;
    /** better-auth base path. */
    readonly basePath?: string;
    /** better-auth secret. */
    readonly secret?: string;
    /** Origins trusted by better-auth. */
    readonly trustedOrigins?: string[];
    /** better-auth advanced runtime options used by NetScript tests and local adapters. */
    readonly advanced?: {
      readonly disableCSRFCheck?: boolean;
    };
    /** better-auth telemetry options. */
    readonly telemetry?: {
      readonly enabled?: boolean;
      readonly debug?: boolean;
    };
    /**
     * better-auth server plugins.
     *
     * Table-backed plugins such as organization, twoFactor, admin, and apiKey
     * require their better-auth schema to be generated and migrated before they
     * are runnable. Stateless plugins such as bearer and jwt can run through this
     * passthrough alone.
     */
    readonly plugins?: BetterAuthOptions['plugins'];
    /**
     * Additional better-auth options not surfaced directly by NetScript.
     *
     * NetScript owns `database` through the Prisma adapter, and `plugins` should
     * use the dedicated top-level field.
     */
    readonly betterAuthOptions?: Omit<BetterAuthOptions, 'database' | 'plugins'>;
  };

/** Session shape returned by `auth.api.getSession`. */
export interface BetterAuthSessionPayload {
  /** better-auth session record. */
  readonly session: {
    readonly id: string;
    readonly userId?: string;
    readonly activeOrganizationId?: string | null;
    readonly activeOrganizationRole?: string | null;
    readonly activeOrganizationRoles?: readonly string[] | null;
    readonly activeOrganizationPermissions?: readonly string[] | null;
    readonly [key: string]: unknown;
  };
  /** better-auth user record. */
  readonly user: {
    readonly id: string;
    readonly role?: string | null;
    readonly roles?: readonly string[] | null;
    readonly [key: string]: unknown;
  };
}

/** Minimal better-auth server instance consumed by this package. */
export interface BetterAuthInstance {
  /** better-auth Fetch handler for `/api/auth/**` routes. */
  readonly handler: (request: Request) => Promise<Response>;
  /** better-auth session API consumed by NetScript adapters. */
  readonly api: {
    readonly getSession: (
      input: BetterAuthGetSessionInput,
    ) => Promise<BetterAuthSessionLookupResponse>;
    /** Revokes every session of the user whose session the request headers carry. */
    readonly revokeSessions: (
      input: BetterAuthRevokeSessionsInput,
    ) => Promise<unknown>;
  };
}

/** Input accepted by better-auth's `api.revokeSessions` method. */
export type BetterAuthRevokeSessionsInput = Readonly<{
  headers: Headers;
}>;

/** Input accepted by better-auth's `api.getSession` method. */
export type BetterAuthGetSessionInput = Readonly<{
  headers: Headers;
  returnHeaders?: boolean;
  /** better-auth query flags; NetScript always sets `disableCookieCache`. */
  query?: Readonly<{ disableCookieCache?: boolean }>;
}>;

/**
 * Reads the request's session from better-auth's server-side store, never from the signed
 * `session_data` cookie cache.
 *
 * better-auth's own guidance for sensitive reads is to pass `disableCookieCache` so a revoked but
 * still-cached session cannot authorize anything; NetScript applies it to every lookup, so a
 * revocation (single or subject-wide) takes effect on the next request instead of after the cache
 * cookie's `maxAge`.
 */
export function getAuthoritativeSession(
  auth: BetterAuthInstance,
  headers: Headers,
): Promise<BetterAuthSessionLookupResponse> {
  return auth.api.getSession({
    headers,
    returnHeaders: true,
    query: { disableCookieCache: true },
  });
}

/** Session lookup response shape consumed by NetScript better-auth adapters. */
export type BetterAuthSessionLookupResponse =
  | BetterAuthSessionPayload
  | null
  | {
    readonly headers?: Headers;
    readonly response: BetterAuthSessionPayload | null;
  };

/** Options for creating a better-auth-backed NetScript authenticator. */
export interface BetterAuthAuthenticatorOptions {
  /** Configured better-auth server instance. */
  readonly auth: BetterAuthInstance;
}

/** Creates a better-auth server instance backed by better-auth's Prisma adapter.
 *
 * @param options - Consumer Prisma client, provider, and better-auth options.
 * @returns A better-auth instance suitable for `createBetterAuthAuthenticator`.
 *
 * @example
 * ```ts
 * import { type BetterAuthPrismaClient, createNetscriptBetterAuth } from '@netscript/auth-better-auth';
 * import { organization } from 'better-auth/plugins';
 *
 * declare const prisma: BetterAuthPrismaClient;
 *
 * const auth = createNetscriptBetterAuth({
 *   prisma,
 *   provider: 'postgresql',
 *   secret: Deno.env.get('BETTER_AUTH_SECRET')!,
 *   plugins: [organization()],
 * });
 * ```
 */
export function createNetscriptBetterAuth(
  options: NetscriptBetterAuthOptions,
): BetterAuthInstance {
  return betterAuth(configureNetscriptBetterAuthOptions(options));
}

/** Compose better-auth options with NetScript-owned Drizzle or transitional Prisma adapter precedence. */
export function configureNetscriptBetterAuthOptions(
  options: NetscriptBetterAuthOptions,
): BetterAuthOptions {
  if ('space' in options) {
    const {
      space,
      extensionSpaces,
      dialect,
      debugLogs,
      usePlural,
      transaction,
      plugins,
      betterAuthOptions,
      ...explicitBetterAuthOptions
    } = options;
    if (dialect !== undefined) {
      betterAuthProvider(dialect);
    }
    const drizzleConfig = toBetterAuthDrizzleConfig(space, extensionSpaces);
    return {
      ...betterAuthOptions,
      ...explicitBetterAuthOptions,
      ...(plugins === undefined ? {} : { plugins }),
      database: drizzleAdapter(drizzleConfig.db, {
        provider: drizzleConfig.provider,
        schema: { ...drizzleConfig.schema },
        debugLogs,
        usePlural,
        transaction,
      }),
    };
  }
  const {
    prisma,
    provider,
    debugLogs,
    usePlural,
    transaction,
    plugins,
    betterAuthOptions,
    ...explicitBetterAuthOptions
  } = options;
  return {
    user: { modelName: AUTH_PRISMA_MODEL_NAMES.user },
    session: { modelName: AUTH_PRISMA_MODEL_NAMES.session },
    account: { modelName: AUTH_PRISMA_MODEL_NAMES.account },
    verification: { modelName: AUTH_PRISMA_MODEL_NAMES.verification },
    ...betterAuthOptions,
    ...explicitBetterAuthOptions,
    ...(plugins === undefined ? {} : { plugins }),
    database: prismaAdapter(prisma, {
      provider,
      debugLogs,
      usePlural,
      transaction,
    }),
  };
}

/** Creates a NetScript authenticator backed by `auth.api.getSession`.
 *
 * @param options - better-auth server instance.
 * @returns An `AuthenticatorPort` that maps better-auth sessions to NetScript principals.
 *
 * @example
 * ```ts
 * import { type BetterAuthInstance, createBetterAuthAuthenticator } from '@netscript/auth-better-auth';
 *
 * declare const auth: BetterAuthInstance;
 *
 * const authenticator = createBetterAuthAuthenticator({ auth });
 * ```
 */
export function createBetterAuthAuthenticator(
  options: BetterAuthAuthenticatorOptions,
): AuthenticatorPort {
  return {
    async authenticate(request: AuthnRequest): Promise<AuthnResult> {
      let resolved: unknown;
      try {
        resolved = await getAuthoritativeSession(options.auth, request.headers());
      } catch (error) {
        return {
          ok: false,
          reason: normalizeProviderError(error, 'better_auth_session_lookup_failed'),
        };
      }

      const { session, headers } = unwrapSessionResponse(resolved);
      if (!session) {
        return { ok: false, reason: 'better_auth_session_missing' };
      }

      return {
        ok: true,
        principal: principalFromBetterAuthSession(session),
        ...headersFromBetterAuth(headers),
      };
    },
  };
}

export function unwrapSessionResponse(
  value: unknown,
): { readonly session: BetterAuthSessionPayload | null; readonly headers?: Headers } {
  if (!value) {
    return { session: null };
  }
  if (!isObject(value)) {
    return { session: null };
  }

  if ('response' in value) {
    const response = Reflect.get(value, 'response');
    const headers = Reflect.get(value, 'headers');
    return {
      session: isBetterAuthSessionPayload(response) ? response : null,
      ...(headers instanceof Headers ? { headers } : {}),
    };
  }

  return {
    session: isBetterAuthSessionPayload(value) ? value : null,
  };
}

function isBetterAuthSessionPayload(value: unknown): value is BetterAuthSessionPayload {
  if (!isObject(value)) {
    return false;
  }
  const session = Reflect.get(value, 'session');
  const user = Reflect.get(value, 'user');
  return isObject(session) &&
    isObject(user) &&
    typeof Reflect.get(session, 'id') === 'string' &&
    typeof Reflect.get(user, 'id') === 'string';
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

export function principalFromBetterAuthSession(payload: BetterAuthSessionPayload): Principal {
  const organizationId = stringValue(
    payload.session.activeOrganizationId ?? payload.session.organizationId,
  );
  const sessionId = payload.session.id;

  return {
    subject: payload.user.id,
    scopes: collectScopes(payload),
    roles: collectRoles(payload),
    scheme: 'custom',
    claims: {
      organizationId,
      sessionId,
      activeOrganizationId: organizationId,
      session: payload.session,
      user: payload.user,
    },
  };
}

function collectScopes(payload: BetterAuthSessionPayload): readonly string[] {
  return [
    ...stringArray(payload.session.activeOrganizationPermissions),
    ...stringArray(payload.session.permissions),
    ...stringArray(payload.user.permissions),
  ];
}

function collectRoles(payload: BetterAuthSessionPayload): readonly string[] {
  const roles = new Set<string>();
  for (
    const value of [
      payload.user.role,
      payload.session.activeOrganizationRole,
      ...stringArray(payload.user.roles),
      ...stringArray(payload.session.activeOrganizationRoles),
      ...stringArray(payload.session.roles),
    ]
  ) {
    if (typeof value === 'string' && value.length > 0) {
      roles.add(value);
    }
  }
  return [...roles];
}

function headersFromBetterAuth(
  headers: Headers | undefined,
): Pick<AuthnResult & { ok: true }, 'responseHeaders' | 'setCookies'> {
  if (!headers) {
    return {};
  }

  const setCookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : splitSetCookie(headers.get('set-cookie'));
  const responseHeaders: Record<string, string> = {};
  headers.forEach((value, key) => {
    if (key.toLowerCase() !== 'set-cookie') {
      responseHeaders[key] = value;
    }
  });

  return {
    ...(Object.keys(responseHeaders).length > 0 ? { responseHeaders } : {}),
    ...(setCookies.length > 0 ? { setCookies } : {}),
  };
}

function splitSetCookie(header: string | null): readonly string[] {
  if (!header) {
    return [];
  }
  return header.split(/,(?=\s*[^;,]+=)/).map((value) => value.trim()).filter(Boolean);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stringArray(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function normalizeProviderError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return `${fallback}: ${error.message}`;
  }
  return fallback;
}
