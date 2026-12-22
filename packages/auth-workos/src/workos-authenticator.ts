import type {
  AuthenticatorPort,
  AuthnRequest,
  AuthnResult,
  Principal,
} from '@netscript/service/auth';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';
import type { WorkosRevocationStore } from './ports/revocation-store.ts';
import type { JWTPayload } from 'jose';

/** Controls whether the authenticator refreshes the WorkOS sealed session after verification. */
export type WorkosRefreshMode = 'never' | 'always';

/** Cookie attributes used when a refreshed WorkOS sealed session is emitted. */
export interface WorkosCookieOptions {
  /** Cookie name that carries the WorkOS sealed session. */
  readonly name?: string;
  /** Cookie path attribute. */
  readonly path?: string;
  /** Cookie domain attribute. */
  readonly domain?: string;
  /** Max-Age attribute in seconds. */
  readonly maxAge?: number;
  /** SameSite attribute. */
  readonly sameSite?: 'Strict' | 'Lax' | 'None';
  /** Whether to include the Secure attribute. */
  readonly secure?: boolean;
  /** Whether to include the HttpOnly attribute. */
  readonly httpOnly?: boolean;
}

/** Minimal WorkOS SDK surface consumed by the sealed-session authenticator. */
export interface WorkosSessionClient<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> {
  /** WorkOS User Management client. */
  readonly userManagement: {
    /** Loads a sealed session from a WorkOS AuthKit cookie. */
    loadSealedSession(options: {
      readonly sessionData: string;
      readonly cookiePassword: string;
    }): WorkosCookieSession<TUser>;
  };
}

/** Minimal WorkOS sealed-session surface consumed by the authenticator. */
export interface WorkosCookieSession<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> {
  /** Authenticates the current sealed session. */
  authenticate(): Promise<WorkosSessionAuthenticationResult<TUser>>;
  /** Refreshes the session and returns a rotated sealed session when WorkOS issues one. */
  refresh(options?: {
    readonly cookiePassword?: string;
    readonly organizationId?: string;
  }): Promise<WorkosSessionRefreshResult<TUser>>;
}

/** Successful WorkOS sealed-session authentication result. */
export interface WorkosSessionAuthenticationSuccess<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> {
  /** Indicates WorkOS accepted the sealed session. */
  readonly authenticated: true;
  /** Verified WorkOS access token embedded in the sealed session. */
  readonly accessToken: string;
  /** WorkOS authentication method used for the session. */
  readonly authenticationMethod?: string;
  /** WorkOS session identifier. */
  readonly sessionId: string;
  /** Active WorkOS organization identifier. */
  readonly organizationId?: string;
  /** Active WorkOS role. */
  readonly role?: string;
  /** WorkOS roles present on the token. */
  readonly roles?: readonly string[];
  /** WorkOS permission strings present on the token. */
  readonly permissions?: readonly string[];
  /** WorkOS entitlement strings present on the token. */
  readonly entitlements?: readonly string[];
  /** WorkOS feature flags present on the token. */
  readonly featureFlags?: readonly string[];
  /** WorkOS user object, preserved in claims. Defaults to an open record for extra-field access. */
  readonly user: TUser;
  /** WorkOS impersonator metadata when the session is impersonated. */
  readonly impersonator?: unknown;
}

/** Failed WorkOS sealed-session authentication result. */
export interface WorkosSessionAuthenticationFailure {
  /** Indicates WorkOS rejected the sealed session. */
  readonly authenticated: false;
  /** WorkOS failure reason. */
  readonly reason: string;
}

/** WorkOS sealed-session authentication result. */
export type WorkosSessionAuthenticationResult<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> =
  | WorkosSessionAuthenticationSuccess<TUser>
  | WorkosSessionAuthenticationFailure;

/** Successful WorkOS sealed-session refresh result. */
export type WorkosSessionRefreshSuccess<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> =
  & Omit<WorkosSessionAuthenticationSuccess<TUser>, 'accessToken'>
  & {
    readonly authenticated: true;
    readonly sealedSession?: string;
    readonly session?: unknown;
  };

/** Failed WorkOS sealed-session refresh result (mirrors `@workos-inc/node` v12 terminal/retryable failures). */
export interface WorkosSessionRefreshFailure extends WorkosSessionAuthenticationFailure {
  /** Whether WorkOS classified the refresh failure as transient and safe to retry later. */
  readonly retryable?: boolean;
  /** Optional `Retry-After` delay in seconds reported by WorkOS on rate-limited refreshes. */
  readonly retryAfter?: number;
  /** Optional underlying transport or SDK error surfaced for retryable refresh failures. */
  readonly error?: unknown;
}

/** WorkOS sealed-session refresh result. */
export type WorkosSessionRefreshResult<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> =
  | WorkosSessionRefreshSuccess<TUser>
  | WorkosSessionRefreshFailure;

/** Options for creating a WorkOS AuthKit sealed-session authenticator. */
export interface WorkosAuthenticatorOptions<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> {
  /** Configured WorkOS SDK client. */
  readonly workos: WorkosSessionClient<TUser>;
  /** Password used by WorkOS to unseal and reseal session cookie data. */
  readonly cookiePassword: string;
  /** Cookie attributes for reading and writing the WorkOS sealed session. */
  readonly cookie?: WorkosCookieOptions;
  /** Whether to refresh a valid session after authentication. Defaults to `never`. */
  readonly refresh?: WorkosRefreshMode;
  /** Shared durable fence used by the backend and background revocation worker. */
  readonly revocations?: WorkosRevocationStore;
}

/** Options for creating a WorkOS bearer access-token authenticator. */
export interface WorkosAccessTokenAuthenticatorOptions {
  /** WorkOS client ID used as the expected JWT audience and default JWKS URL suffix. */
  readonly clientId: string;
  /** WorkOS JWKS URL. Defaults to `https://api.workos.com/sso/jwks/<clientId>`. */
  readonly jwksUrl?: string | URL;
  /** Expected JWT issuer or allowed issuer list. Omit when a WorkOS environment uses a custom issuer. */
  readonly issuer?: string | readonly string[];
  /** Use the same durable fence as the sealed-session backend for global logout. */
  readonly revocations?: WorkosRevocationStore;
}

const DEFAULT_COOKIE_NAME = 'wos-session';

/** Creates a NetScript authenticator backed by WorkOS AuthKit sealed sessions.
 *
 * @param options - WorkOS SDK client, cookie password, and cookie behavior.
 * @returns An `AuthenticatorPort` that maps WorkOS sessions to NetScript principals.
 *
 * @example
 * ```ts
 * import { createWorkosAuthenticator, type WorkosSessionClient } from '@netscript/auth-workos';
 *
 * declare const workos: WorkosSessionClient;
 * declare const cookiePassword: string;
 *
 * const authenticator = createWorkosAuthenticator({
 *   workos,
 *   cookiePassword,
 *   refresh: 'always',
 * });
 * ```
 */
export function createWorkosAuthenticator<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
>(
  options: WorkosAuthenticatorOptions<TUser>,
): AuthenticatorPort {
  const cookieName = options.cookie?.name ?? DEFAULT_COOKIE_NAME;

  return {
    async authenticate(request: AuthnRequest): Promise<AuthnResult> {
      const sessionData = request.cookie(cookieName);
      if (!sessionData) {
        return { ok: false, reason: 'workos_session_cookie_missing' };
      }

      const session = options.workos.userManagement.loadSealedSession({
        sessionData,
        cookiePassword: options.cookiePassword,
      });

      let authenticated: WorkosSessionAuthenticationResult<{ readonly id: string }>;
      try {
        authenticated = await session.authenticate();
      } catch (error) {
        return {
          ok: false,
          reason: normalizeProviderError(error, 'workos_authentication_failed'),
        };
      }

      if (!authenticated.authenticated) {
        return { ok: false, reason: `workos_${authenticated.reason}` };
      }

      if (await isWorkosSessionRevoked(authenticated, options.revocations)) {
        return { ok: false, reason: 'workos_subject_revoked' };
      }

      if (options.refresh === 'always') {
        return await authenticateWithRefresh(session, authenticated, options);
      }

      return {
        ok: true,
        principal: principalFromWorkosSession(authenticated),
      };
    },
  };
}

/** Creates a NetScript authenticator backed by WorkOS bearer access tokens.
 *
 * @param options - WorkOS client ID, JWKS URL, and optional issuer constraint.
 * @returns An `AuthenticatorPort` that verifies bearer JWTs before mapping them.
 *
 * @example
 * ```ts
 * const authenticator = createWorkosAccessTokenAuthenticator({
 *   clientId: 'client_123',
 * });
 * ```
 */
export function createWorkosAccessTokenAuthenticator(
  options: WorkosAccessTokenAuthenticatorOptions,
): AuthenticatorPort {
  const issuer = normalizeExpectedIssuer(options.issuer);
  const jwks = createRemoteJWKSet(
    new URL(options.jwksUrl ?? `https://api.workos.com/sso/jwks/${options.clientId}`),
  );

  return {
    async authenticate(request: AuthnRequest): Promise<AuthnResult> {
      const token = bearerTokenFromRequest(request);
      if (!token) {
        return { ok: false, reason: 'workos_bearer_token_missing' };
      }

      let payload: JWTPayload;
      try {
        const verified = await jwtVerify(token, jwks, {
          audience: options.clientId,
          ...(issuer !== undefined ? { issuer } : {}),
        });
        payload = verified.payload;
      } catch (error) {
        return {
          ok: false,
          reason: normalizeProviderError(error, 'workos_bearer_token_invalid'),
        };
      }

      try {
        const principal = principalFromAccessToken(payload);
        if (
          options.revocations && await options.revocations.isRevoked(
            principal.subject,
            stringClaim(payload.sid),
            typeof payload.iat === 'number' ? payload.iat * 1000 : undefined,
            typeof payload.exp === 'number' ? payload.exp * 1000 : NaN,
          )
        ) return { ok: false, reason: 'workos_subject_revoked' };
        return {
          ok: true,
          principal,
        };
      } catch (error) {
        return {
          ok: false,
          reason: normalizeProviderError(error, 'workos_bearer_token_invalid'),
        };
      }
    },
  };
}

async function authenticateWithRefresh(
  session: WorkosCookieSession<{ readonly id: string }>,
  authenticated: WorkosSessionAuthenticationSuccess<{ readonly id: string }>,
  options: WorkosAuthenticatorOptions<{ readonly id: string }>,
): Promise<AuthnResult> {
  let refreshed: WorkosSessionRefreshResult<{ readonly id: string }>;
  try {
    refreshed = await session.refresh({
      cookiePassword: options.cookiePassword,
      organizationId: authenticated.organizationId,
    });
  } catch (error) {
    return {
      ok: false,
      reason: normalizeProviderError(error, 'workos_session_refresh_failed'),
    };
  }

  if (!refreshed.authenticated) {
    return { ok: false, reason: `workos_${refreshed.reason}` };
  }

  // Recheck the original verified credential after refresh: a concurrent logout wins.
  if (
    options.revocations && (
      await isWorkosSessionRevoked(authenticated, options.revocations)
    )
  ) {
    return { ok: false, reason: 'workos_subject_revoked' };
  }

  if (
    options.revocations && (refreshed.user.id !== authenticated.user.id ||
      refreshed.sessionId !== authenticated.sessionId)
  ) {
    return { ok: false, reason: 'workos_session_identity_changed' };
  }

  const setCookies = refreshed.sealedSession
    ? [serializeSessionCookie(refreshed.sealedSession, options.cookie)]
    : undefined;

  return {
    ok: true,
    principal: principalFromWorkosSession(refreshed),
    ...(setCookies ? { setCookies } : {}),
  };
}

function principalFromWorkosSession(
  session:
    | WorkosSessionAuthenticationSuccess<{ readonly id: string }>
    | WorkosSessionRefreshSuccess<{ readonly id: string }>,
): Principal {
  return {
    subject: session.user.id,
    scopes: [...(session.permissions ?? [])],
    roles: collectRoles(session),
    scheme: 'custom',
    claims: {
      organizationId: session.organizationId,
      sessionId: session.sessionId,
      authenticationMethod: session.authenticationMethod,
      entitlements: session.entitlements ?? [],
      featureFlags: session.featureFlags ?? [],
      impersonator: session.impersonator,
      workosUser: session.user,
    },
  };
}

function collectRoles(
  session:
    | WorkosSessionAuthenticationSuccess<{ readonly id: string }>
    | WorkosSessionRefreshSuccess<{ readonly id: string }>,
): readonly string[] {
  const roles = new Set<string>();
  if (session.role) {
    roles.add(session.role);
  }
  for (const role of session.roles ?? []) {
    roles.add(role);
  }
  return [...roles];
}

function principalFromAccessToken(payload: JWTPayload): Principal {
  // Reject non-user WorkOS tokens signed by the same environment JWKS (mirrors
  // `@workos-inc/node` v12 UserManagement.hasRequiredAccessTokenClaims: agent tokens set a
  // non-'user' `sub_profile`, and widget session tokens carry `sub_type`).
  if (
    (payload.sub_profile !== undefined && payload.sub_profile !== 'user') ||
    payload.sub_type !== undefined
  ) {
    throw new Error('non-user access token');
  }
  const subject = stringClaim(payload.sub);
  if (!subject) {
    throw new Error('missing subject claim');
  }

  return {
    subject,
    scopes: stringArrayClaim(payload.permissions),
    roles: collectAccessTokenRoles(payload),
    scheme: 'custom',
    claims: {
      organizationId: stringClaim(payload.org_id),
      sessionId: stringClaim(payload.sid),
      ...payload,
    },
  };
}

function normalizeExpectedIssuer(
  issuer: string | readonly string[] | undefined,
): string | string[] | undefined {
  if (issuer === undefined) return undefined;
  if (typeof issuer === 'string') {
    if (issuer.length === 0) {
      throw new RangeError('WorkOS expected issuer must not be empty.');
    }
    return issuer;
  }
  if (issuer.length === 0 || issuer.some((entry) => entry.length === 0)) {
    throw new RangeError('WorkOS expected issuer list must contain non-empty strings.');
  }
  return [...issuer];
}

function collectAccessTokenRoles(payload: JWTPayload): readonly string[] {
  const roles = new Set<string>();
  const role = stringClaim(payload.role);
  if (role) {
    roles.add(role);
  }
  for (const value of stringArrayClaim(payload.roles)) {
    roles.add(value);
  }
  return [...roles];
}

function bearerTokenFromRequest(request: AuthnRequest): string | undefined {
  const header = request.header('authorization') ?? request.header('Authorization');
  if (!header) {
    return undefined;
  }

  const [scheme, token] = header.split(/\s+/, 2);
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return undefined;
  }
  return token;
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stringArrayClaim(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function serializeSessionCookie(
  value: string,
  options: WorkosCookieOptions | undefined,
): string {
  const name = options?.name ?? DEFAULT_COOKIE_NAME;
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options?.path ?? '/'}`,
    'HttpOnly',
    `SameSite=${options?.sameSite ?? 'Lax'}`,
  ];

  if (options?.domain) {
    attributes.push(`Domain=${options.domain}`);
  }
  if (typeof options?.maxAge === 'number') {
    attributes.push(`Max-Age=${options.maxAge}`);
  }
  if (options?.secure ?? true) {
    attributes.push('Secure');
  }
  if (options?.httpOnly === false) {
    return attributes.filter((attribute) => attribute !== 'HttpOnly').join('; ');
  }

  return attributes.join('; ');
}

function normalizeProviderError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return `${fallback}: ${error.message}`;
  }
  return fallback;
}

/** Check only the access token WorkOS has already verified; missing iat fails closed after logout. */
export async function isWorkosSessionRevoked(
  session: WorkosSessionAuthenticationSuccess<{ readonly id: string }>,
  store: WorkosRevocationStore | undefined,
): Promise<boolean> {
  if (!store) return false;
  let issuedAt: number | undefined;
  let expiresAt = NaN;
  try {
    const payload = decodeJwt(session.accessToken);
    issuedAt = typeof payload.iat === 'number' ? payload.iat * 1000 : undefined;
    expiresAt = typeof payload.exp === 'number' ? payload.exp * 1000 : NaN;
  } catch {
    // The upstream verifier is authoritative. A missing time claim cannot bypass our fence.
  }
  return await store.isRevoked(session.user.id, session.sessionId, issuedAt, expiresAt);
}
