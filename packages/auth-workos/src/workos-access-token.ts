import type {
  AuthenticatorPort,
  AuthnRequest,
  AuthnResult,
  Principal,
} from '@netscript/service/auth';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { WorkosRevocationStore } from './ports/revocation-store.ts';
import {
  isJoseExpiredError,
  isJoseValidationError,
  WorkosProviderUnavailableError,
} from './workos-errors.ts';

const DEFAULT_JWT_ALGORITHMS: readonly string[] = ['RS256'];

/** Minimal `@workos-inc/node` v12 access-token verification surface. */
export interface WorkosAccessTokenVerifier {
  /** Optional client ID configured on the WorkOS SDK instance. */
  readonly clientId?: string;
  /** WorkOS User Management client exposing `verifyAccessToken`. */
  readonly userManagement: {
    /**
     * Verify a WorkOS user access token against the SDK's cached JWKS and configured issuer.
     * Resolves to `null` for invalid tokens and throws on infrastructure failures.
     */
    verifyAccessToken(accessToken: string): Promise<Readonly<Record<string, unknown>> | null>;
  };
}

/** Options for creating a WorkOS bearer access-token authenticator. */
export interface WorkosAccessTokenAuthenticatorOptions {
  /** WorkOS client ID enforced against the token's `client_id` claim and default JWKS URL. */
  readonly clientId: string;
  /**
   * Optional configured `@workos-inc/node` v12 SDK client. When supplied, JWT verification
   * delegates to `workos.userManagement.verifyAccessToken()`, sharing one JWKS cache and honoring
   * the SDK's `apiHostname` and `issuer`. Mutually exclusive with `jwksUrl` and `algorithms`.
   */
  readonly workos?: WorkosAccessTokenVerifier;
  /** WorkOS JWKS URL. Defaults to `https://api.workos.com/sso/jwks/<clientId>`. */
  readonly jwksUrl?: string | URL;
  /** Expected JWT issuer or allowed issuer list. Omit to skip issuer matching. */
  readonly issuer?: string | readonly string[];
  /**
   * Optional expected JWT audience (`aud`) or allowed audience list. Default AuthKit access tokens
   * omit `aud` and identify the application with `client_id`; set this only when your WorkOS JWT
   * template emits an `aud` claim.
   */
  readonly audience?: string | readonly string[];
  /** Allowed JWS algorithms for direct JWKS verification. Defaults to `['RS256']`. */
  readonly algorithms?: readonly string[];
  /** Use the same durable fence as the sealed-session backend for global logout. */
  readonly revocations?: WorkosRevocationStore;
}

/**
 * Verified claims returned by `verifyWorkosAccessToken` for both stateless bearer authenticators
 * and backend session lookups.
 *
 * @internal
 */
export type WorkosVerifiedAccessTokenResult =
  | {
    readonly ok: true;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly principal: Principal;
  }
  | { readonly ok: false; readonly reason: string };

/**
 * Creates a reusable bearer JWT verifier shared by `createWorkosAccessTokenAuthenticator` and
 * `createWorkosBackend`.
 *
 * @internal
 */
export function createWorkosAccessTokenVerifier(
  options: WorkosAccessTokenAuthenticatorOptions,
): (token: string) => Promise<WorkosVerifiedAccessTokenResult> {
  if (!options.clientId) {
    throw new RangeError('WorkOS clientId must not be empty.');
  }
  if (
    options.workos !== undefined &&
    (options.jwksUrl !== undefined || options.algorithms !== undefined)
  ) {
    throw new RangeError(
      'WorkOS access-token options jwksUrl and algorithms cannot be combined with workos; configure JWKS endpoints on the WorkOS SDK client instead.',
    );
  }

  const issuer = normalizeExpectedList(options.issuer, 'issuer');
  const audience = normalizeExpectedList(options.audience, 'audience');
  const algorithms = options.workos === undefined
    ? normalizeAlgorithms(options.algorithms)
    : undefined;
  const jwks = options.workos === undefined
    ? createRemoteJWKSet(
      new URL(options.jwksUrl ?? `https://api.workos.com/sso/jwks/${options.clientId}`),
    )
    : undefined;

  return async (token: string): Promise<WorkosVerifiedAccessTokenResult> => {
    let payload: Readonly<Record<string, unknown>>;
    if (options.workos !== undefined) {
      let verified: Readonly<Record<string, unknown>> | null;
      try {
        verified = await options.workos.userManagement.verifyAccessToken(token);
      } catch (error) {
        throw new WorkosProviderUnavailableError(
          'workos_jwks_unavailable',
          'WorkOS JWKS verification service unavailable.',
          { cause: error },
        );
      }
      if (verified === null) {
        return { ok: false, reason: 'workos_bearer_token_invalid' };
      }
      payload = verified;
      if (issuer !== undefined && !matchesExpectedString(payload.iss, issuer)) {
        return { ok: false, reason: 'workos_bearer_token_invalid' };
      }
      if (audience !== undefined && !matchesExpectedAudience(payload.aud, audience)) {
        return { ok: false, reason: 'workos_bearer_token_invalid' };
      }
    } else {
      try {
        const verified = await jwtVerify(token, jwks!, {
          algorithms,
          ...(issuer !== undefined ? { issuer } : {}),
          ...(audience !== undefined ? { audience } : {}),
        });
        payload = verified.payload;
      } catch (error) {
        if (isJoseExpiredError(error)) {
          return { ok: false, reason: 'workos_bearer_token_expired' };
        }
        if (isJoseValidationError(error)) {
          return { ok: false, reason: 'workos_bearer_token_invalid' };
        }
        throw new WorkosProviderUnavailableError(
          'workos_jwks_unavailable',
          'WorkOS JWKS verification service unavailable.',
          { cause: error },
        );
      }
    }

    if (!hasRequiredWorkosUserAccessTokenClaims(payload, options.clientId)) {
      return { ok: false, reason: 'workos_bearer_token_invalid' };
    }

    const principal = principalFromAccessToken(payload);
    if (!principal) {
      return { ok: false, reason: 'workos_bearer_token_invalid' };
    }
    if (
      options.revocations && await options.revocations.isRevoked(
        principal.subject,
        stringClaim(payload.sid),
        typeof payload.iat === 'number' ? payload.iat * 1000 : undefined,
        typeof payload.exp === 'number' ? payload.exp * 1000 : NaN,
      )
    ) {
      return { ok: false, reason: 'workos_subject_revoked' };
    }

    return { ok: true, payload, principal };
  };
}

/** Creates a NetScript authenticator backed by WorkOS bearer user access tokens.
 *
 * Mirrors `@workos-inc/node` v12 `userManagement.verifyAccessToken()` by requiring the full user
 * access-token claim set (`sub`, `sid`, `iss`, `exp`, `iat`, `auth_time`, no non-user
 * `sub_profile`, no `sub_type`) plus `client_id === options.clientId`. Infrastructure and JWKS
 * fetch outages throw `WorkosProviderUnavailableError` so service middleware replies with HTTP 503.
 *
 * @param options - WorkOS client ID, optional SDK client or JWKS URL, issuer, and audience.
 * @returns An `AuthenticatorPort` that verifies bearer user JWTs before mapping them.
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
  const verifyToken = createWorkosAccessTokenVerifier(options);

  return {
    async authenticate(request: AuthnRequest): Promise<AuthnResult> {
      const token = bearerTokenFromRequest(request);
      if (!token) {
        return { ok: false, reason: 'workos_bearer_token_missing' };
      }

      const verified = await verifyToken(token);
      if (!verified.ok) {
        return verified;
      }

      return {
        ok: true,
        principal: verified.principal,
      };
    },
  };
}

/**
 * Mirrors `@workos-inc/node` v12 `UserManagement.hasRequiredAccessTokenClaims` and adds
 * application binding via `client_id`. Rejects M2M tokens (no `sid`/`auth_time`), agent tokens
 * (non-`'user'` `sub_profile`), widget session tokens (`sub_type` present), and third-party
 * Connect tokens minted for another `client_id`.
 */
export function hasRequiredWorkosUserAccessTokenClaims(
  payload: Readonly<Record<string, unknown>>,
  expectedClientId: string,
): boolean {
  return typeof payload.sub === 'string' && payload.sub.length > 0 &&
    typeof payload.sid === 'string' && payload.sid.length > 0 &&
    typeof payload.iss === 'string' && payload.iss.length > 0 &&
    typeof payload.exp === 'number' && Number.isFinite(payload.exp) &&
    typeof payload.iat === 'number' && Number.isFinite(payload.iat) &&
    typeof payload.auth_time === 'number' && Number.isFinite(payload.auth_time) &&
    (payload.sub_profile === undefined || payload.sub_profile === 'user') &&
    payload.sub_type === undefined &&
    payload.client_id === expectedClientId;
}

/** Extract a raw Bearer token from an incoming `AuthnRequest`. */
export function bearerTokenFromRequest(request: AuthnRequest): string | undefined {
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

function principalFromAccessToken(
  payload: Readonly<Record<string, unknown>>,
): Principal | undefined {
  const subject = stringClaim(payload.sub);
  if (!subject) {
    return undefined;
  }

  return {
    subject,
    scopes: stringArrayClaim(payload.permissions),
    roles: collectAccessTokenRoles(payload),
    scheme: 'custom',
    claims: {
      // Spread custom claims first so verified WorkOS identifiers always win.
      ...payload,
      organizationId: stringClaim(payload.org_id),
      sessionId: stringClaim(payload.sid),
    },
  };
}

function collectAccessTokenRoles(payload: Readonly<Record<string, unknown>>): readonly string[] {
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

function matchesExpectedString(
  claim: unknown,
  expected: string | readonly string[],
): boolean {
  if (typeof claim !== 'string') return false;
  return typeof expected === 'string' ? claim === expected : expected.includes(claim);
}

function matchesExpectedAudience(
  aud: unknown,
  expected: string | readonly string[],
): boolean {
  const allowed = typeof expected === 'string' ? [expected] : expected;
  if (typeof aud === 'string') {
    return allowed.includes(aud);
  }
  if (Array.isArray(aud)) {
    return aud.some((entry) => typeof entry === 'string' && allowed.includes(entry));
  }
  return false;
}

function normalizeExpectedList(
  value: string | readonly string[] | undefined,
  label: string,
): string | string[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') {
    if (value.length === 0) {
      throw new RangeError(`WorkOS expected ${label} must not be empty.`);
    }
    return value;
  }
  if (value.length === 0 || value.some((entry) => entry.length === 0)) {
    throw new RangeError(`WorkOS expected ${label} list must contain non-empty strings.`);
  }
  return [...value];
}

function normalizeAlgorithms(algorithms: readonly string[] | undefined): string[] {
  if (algorithms === undefined) {
    return [...DEFAULT_JWT_ALGORITHMS];
  }
  if (algorithms.length === 0 || algorithms.some((entry) => entry.length === 0)) {
    throw new RangeError('WorkOS allowed algorithms list must contain non-empty algorithm names.');
  }
  return [...algorithms];
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stringArrayClaim(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}
