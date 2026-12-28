import type { AuthSession, AuthSessionPrincipalMapping } from '@netscript/plugin-auth-core';
import { decodeJwt, type JWTPayload } from 'jose';
import type { WorkosVerifiedAccessTokenResult } from './workos-access-token.ts';
import type { WorkosSessionAuthenticationSuccess } from './workos-authenticator.ts';

const WORKOS_BACKEND_NAME = 'workos';
const SAFE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Build a normalized `AuthSession` from a verified WorkOS sealed-session cookie. */
export function authSessionFromWorkos(
  session: WorkosSessionAuthenticationSuccess<{ readonly id: string }>,
): AuthSession {
  const payload = decodeJwtPayload(session.accessToken);
  const issuedAt = dateFromSecondsClaim(payload.iat) ?? new Date(0).toISOString();
  const expiresAt = dateFromSecondsClaim(payload.exp) ?? new Date(8640000000000000).toISOString();
  const safeUser = projectSessionWorkosUser(session.user);
  const profileClaims = extractSafeProfileClaims(session.user);

  return {
    id: session.sessionId,
    userId: session.user.id,
    providerId: WORKOS_BACKEND_NAME,
    state: 'active',
    subject: session.user.id,
    scopes: [...(session.permissions ?? [])],
    roles: collectRoles(session),
    claims: {
      organizationId: session.organizationId,
      authenticationMethod: session.authenticationMethod,
      entitlements: session.entitlements ?? [],
      featureFlags: session.featureFlags ?? [],
      impersonator: session.impersonator,
      workosUser: safeUser,
      accessTokenClaims: payload,
      ...profileClaims,
    },
    issuedAt,
    expiresAt,
  };
}

/** Build a normalized `AuthSession` from a verified WorkOS AuthKit bearer access token. */
export function authSessionFromAccessToken(
  verified: Extract<WorkosVerifiedAccessTokenResult, { readonly ok: true }>,
): AuthSession {
  const { payload, principal } = verified;
  const issuedAt = dateFromSecondsClaim(payload.iat) ?? new Date(0).toISOString();
  const expiresAt = dateFromSecondsClaim(payload.exp) ?? new Date(8640000000000000).toISOString();
  const sessionId = typeof payload.sid === 'string' ? payload.sid : principal.subject;

  return {
    id: sessionId,
    userId: principal.subject,
    providerId: WORKOS_BACKEND_NAME,
    state: 'active',
    subject: principal.subject,
    scopes: principal.scopes,
    roles: principal.roles,
    claims: {
      organizationId: principal.claims.organizationId,
      entitlements: Array.isArray(payload.entitlements) ? payload.entitlements : [],
      featureFlags: Array.isArray(payload.feature_flags) ? payload.feature_flags : [],
      accessTokenClaims: payload,
    },
    issuedAt,
    expiresAt,
  };
}

/** Map a normalized `AuthSession` back to a NetScript `Principal`. */
export function mapAuthSessionToPrincipal(session: AuthSession): AuthSessionPrincipalMapping {
  return {
    session,
    principal: {
      subject: session.subject,
      scopes: session.scopes,
      roles: session.roles,
      scheme: 'custom',
      claims: {
        ...session.claims,
        sessionId: session.id,
        userId: session.userId,
        providerId: session.providerId,
      },
    },
  };
}

/**
 * Allowlist-only session projection for `AuthSession.claims.workosUser`.
 * Excludes `metadata` and `externalId` and serializes `Date` timestamps to ISO strings so
 * `/api/v1/auth/me` and `/api/v1/auth/session` never emit arbitrary SDK metadata or `Date`
 * instances.
 */
function projectSessionWorkosUser(
  user: { readonly id: string },
): Readonly<Record<string, unknown>> {
  const projected: Record<string, unknown> = { id: user.id };
  const copyStringOrNull = (key: string) => {
    const value: unknown = Reflect.get(user, key);
    if (typeof value === 'string' || value === null) {
      projected[key] = value;
    }
  };
  const copyIsoDateOrNull = (key: string) => {
    const value: unknown = Reflect.get(user, key);
    if (value instanceof Date) {
      if (Number.isFinite(value.getTime())) {
        projected[key] = value.toISOString();
      }
    } else if (typeof value === 'string' || value === null) {
      projected[key] = value;
    }
  };

  const email: unknown = Reflect.get(user, 'email');
  if (typeof email === 'string') projected.email = email;
  const emailVerified: unknown = Reflect.get(user, 'emailVerified');
  if (typeof emailVerified === 'boolean') projected.emailVerified = emailVerified;
  copyStringOrNull('name');
  copyStringOrNull('firstName');
  copyStringOrNull('lastName');
  copyStringOrNull('profilePictureUrl');
  copyStringOrNull('locale');
  copyIsoDateOrNull('createdAt');
  copyIsoDateOrNull('updatedAt');
  copyIsoDateOrNull('lastSignInAt');
  return projected;
}

/**
 * Emit validated OIDC-style display claims (`name`, `email`, `email_verified`, `picture`) so
 * `mapUserFromSession` populates `/api/v1/auth/me` without ever failing contract `email()` or
 * `url()` schema checks.
 */
function extractSafeProfileClaims(
  user: { readonly id: string },
): Readonly<Record<string, unknown>> {
  const claims: Record<string, unknown> = {};

  const fullName = nonEmptyString(Reflect.get(user, 'name')) ??
    joinName(Reflect.get(user, 'firstName'), Reflect.get(user, 'lastName'));
  if (fullName !== undefined) claims.name = fullName;

  const email = nonEmptyString(Reflect.get(user, 'email'));
  if (email !== undefined && SAFE_EMAIL_RE.test(email)) {
    claims.email = email;
  }

  const emailVerified: unknown = Reflect.get(user, 'emailVerified');
  if (typeof emailVerified === 'boolean') {
    claims.email_verified = emailVerified;
  }

  const picture = nonEmptyString(Reflect.get(user, 'profilePictureUrl'));
  if (picture !== undefined && isHttpUrl(picture)) {
    claims.picture = picture;
  }

  return claims;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function joinName(first: unknown, last: unknown): string | undefined {
  const parts = [nonEmptyString(first), nonEmptyString(last)].filter(
    (part): part is string => part !== undefined,
  );
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function collectRoles(
  session: WorkosSessionAuthenticationSuccess<{ readonly id: string }>,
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

function decodeJwtPayload(token: string | undefined): JWTPayload {
  if (!token) {
    return {};
  }
  try {
    return decodeJwt(token);
  } catch {
    return {};
  }
}

function dateFromSecondsClaim(value: unknown): string | undefined {
  return typeof value === 'number' ? new Date(value * 1000).toISOString() : undefined;
}
