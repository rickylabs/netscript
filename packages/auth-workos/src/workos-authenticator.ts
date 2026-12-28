import type {
  AuthenticatorPort,
  AuthnRequest,
  AuthnResult,
  Principal,
} from '@netscript/service/auth';
import { decodeJwt } from 'jose';
import type { WorkosRevocationStore } from './ports/revocation-store.ts';
import { WorkosProviderUnavailableError } from './workos-errors.ts';

/**
 * Controls when the sealed-session authenticator refreshes a WorkOS cookie:
 * - `'never'`: verify the access token locally and never call WorkOS refresh.
 * - `'on-expiry'`: call WorkOS refresh only when local verification returns `invalid_jwt`.
 * - `'always'`: refresh on every request (and recover `invalid_jwt`), preserving the already
 *   verified principal without emitting `Set-Cookie` on transient refresh failures.
 */
export type WorkosRefreshMode = 'never' | 'on-expiry' | 'always';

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
  /** Whether to refresh sealed sessions (`never`, `on-expiry`, or `always`). Defaults to `never`. */
  readonly refresh?: WorkosRefreshMode;
  /** Shared durable fence used by the backend and background revocation worker. */
  readonly revocations?: WorkosRevocationStore;
}

const DEFAULT_COOKIE_NAME = 'wos-session';

/** Creates a NetScript authenticator backed by WorkOS AuthKit sealed sessions.
 *
 * Sets `mayEmitSetCookies: true` whenever `refresh` is `'on-expiry'` or `'always'` so non-HTTP
 * service pipelines protect single-use refresh tokens. Infrastructure outages throw
 * `WorkosProviderUnavailableError` so service middleware returns HTTP 503 instead of 401.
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
 *   refresh: 'on-expiry',
 * });
 * ```
 */
export function createWorkosAuthenticator<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
>(
  options: WorkosAuthenticatorOptions<TUser>,
): AuthenticatorPort {
  const cookieName = options.cookie?.name ?? DEFAULT_COOKIE_NAME;
  const refreshMode: WorkosRefreshMode = options.refresh ?? 'never';

  return {
    ...(refreshMode !== 'never' ? { mayEmitSetCookies: true } : {}),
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
        throw new WorkosProviderUnavailableError(
          'workos_provider_unavailable',
          'WorkOS authentication service unavailable.',
          { cause: error },
        );
      }

      if (!authenticated.authenticated) {
        if (refreshMode !== 'never' && authenticated.reason === 'invalid_jwt') {
          return await refreshExpiredSession(session, options);
        }
        return { ok: false, reason: `workos_${authenticated.reason}` };
      }

      if (await isWorkosSessionRevoked(authenticated, options.revocations)) {
        return { ok: false, reason: 'workos_subject_revoked' };
      }

      if (refreshMode === 'always') {
        return await refreshVerifiedSession(session, authenticated, options);
      }

      return {
        ok: true,
        principal: principalFromWorkosSession(authenticated, authenticated.accessToken),
      };
    },
  };
}

async function refreshExpiredSession(
  session: WorkosCookieSession<{ readonly id: string }>,
  options: WorkosAuthenticatorOptions<{ readonly id: string }>,
): Promise<AuthnResult> {
  let refreshed: WorkosSessionRefreshResult<{ readonly id: string }>;
  try {
    refreshed = await session.refresh({
      cookiePassword: options.cookiePassword,
    });
  } catch (error) {
    throw new WorkosProviderUnavailableError(
      'workos_refresh_unavailable',
      'WorkOS session refresh service unavailable.',
      { cause: error },
    );
  }

  if (!refreshed.authenticated) {
    if (refreshed.retryable === true) {
      throw new WorkosProviderUnavailableError(
        'workos_refresh_unavailable',
        'WorkOS session refresh service unavailable.',
        { cause: refreshed.error },
      );
    }
    return { ok: false, reason: `workos_${refreshed.reason}` };
  }

  const refreshedAccessToken = extractRefreshedAccessToken(refreshed);
  if (
    options.revocations && await isWorkosCredentialRevoked(
      refreshed.user.id,
      refreshed.sessionId,
      refreshedAccessToken,
      options.revocations,
    )
  ) {
    return { ok: false, reason: 'workos_subject_revoked' };
  }

  const setCookies = refreshed.sealedSession
    ? [serializeSessionCookie(refreshed.sealedSession, options.cookie)]
    : undefined;

  return {
    ok: true,
    principal: principalFromWorkosSession(refreshed, refreshedAccessToken),
    ...(setCookies ? { setCookies } : {}),
  };
}

async function refreshVerifiedSession(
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
  } catch {
    // Transient/unclassified refresh failure (e.g. HTML 503 or network blip): never sign out a
    // user whose access token was just verified. Recheck the revocation fence and keep the
    // verified principal without emitting a rotated cookie.
    if (await isWorkosSessionRevoked(authenticated, options.revocations)) {
      return { ok: false, reason: 'workos_subject_revoked' };
    }
    return {
      ok: true,
      principal: principalFromWorkosSession(authenticated, authenticated.accessToken),
    };
  }

  if (!refreshed.authenticated) {
    if (refreshed.retryable === true) {
      if (await isWorkosSessionRevoked(authenticated, options.revocations)) {
        return { ok: false, reason: 'workos_subject_revoked' };
      }
      return {
        ok: true,
        principal: principalFromWorkosSession(authenticated, authenticated.accessToken),
      };
    }
    return { ok: false, reason: `workos_${refreshed.reason}` };
  }

  // Recheck the original verified credential after refresh: a concurrent logout wins.
  if (await isWorkosSessionRevoked(authenticated, options.revocations)) {
    return { ok: false, reason: 'workos_subject_revoked' };
  }

  if (
    options.revocations && (refreshed.user.id !== authenticated.user.id ||
      refreshed.sessionId !== authenticated.sessionId)
  ) {
    return { ok: false, reason: 'workos_session_identity_changed' };
  }

  const refreshedAccessToken = extractRefreshedAccessToken(refreshed);
  const setCookies = refreshed.sealedSession
    ? [serializeSessionCookie(refreshed.sealedSession, options.cookie)]
    : undefined;

  return {
    ok: true,
    principal: principalFromWorkosSession(refreshed, refreshedAccessToken),
    ...(setCookies ? { setCookies } : {}),
  };
}

/** Map a verified WorkOS sealed-session payload onto a NetScript `Principal` with numeric `exp`. */
export function principalFromWorkosSession(
  session:
    | WorkosSessionAuthenticationSuccess<{ readonly id: string }>
    | WorkosSessionRefreshSuccess<{ readonly id: string }>,
  accessToken: string | undefined,
): Principal {
  const exp = extractNumericExp(accessToken);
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
      ...(exp !== undefined ? { exp } : {}),
    },
  };
}

function extractRefreshedAccessToken(
  refreshed: WorkosSessionRefreshSuccess<{ readonly id: string }>,
): string | undefined {
  if (typeof refreshed.session === 'object' && refreshed.session !== null) {
    const token = Reflect.get(refreshed.session, 'accessToken');
    if (typeof token === 'string' && token.length > 0) {
      return token;
    }
  }
  const direct = Reflect.get(refreshed, 'accessToken');
  return typeof direct === 'string' && direct.length > 0 ? direct : undefined;
}

function extractNumericExp(token: string | undefined): number | undefined {
  if (!token) return undefined;
  try {
    const payload = decodeJwt(token);
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp
      : undefined;
  } catch {
    return undefined;
  }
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

/** Check only the access token WorkOS has already verified; missing iat fails closed after logout. */
export async function isWorkosSessionRevoked(
  session: WorkosSessionAuthenticationSuccess<{ readonly id: string }>,
  store: WorkosRevocationStore | undefined,
): Promise<boolean> {
  return await isWorkosCredentialRevoked(
    session.user.id,
    session.sessionId,
    session.accessToken,
    store,
  );
}

async function isWorkosCredentialRevoked(
  subject: string,
  sessionId: string,
  accessToken: string | undefined,
  store: WorkosRevocationStore | undefined,
): Promise<boolean> {
  if (!store) return false;
  let issuedAt: number | undefined;
  let expiresAt = NaN;
  if (accessToken) {
    try {
      const payload = decodeJwt(accessToken);
      issuedAt = typeof payload.iat === 'number' ? payload.iat * 1000 : undefined;
      expiresAt = typeof payload.exp === 'number' ? payload.exp * 1000 : NaN;
    } catch {
      // The upstream verifier is authoritative. A missing time claim cannot bypass our fence.
    }
  }
  return await store.isRevoked(subject, sessionId, issuedAt, expiresAt);
}
