import { KvOAuthError } from '@netscript/auth-kv-oauth/errors';
import type { AuthnRequest, AuthSession } from '@netscript/plugin-auth-core/domain';
import type {
  AuthSessionResponse,
  AuthUserResponse,
} from '@netscript/plugin-auth-core/contracts/v1';
import { AuthServiceHandlerError, type AuthServiceRequest } from './v1-types.ts';

/** Convert a backend session into the public contract response shape. */
export function mapSession(session: AuthSession): AuthSessionResponse {
  return {
    id: session.id,
    userId: session.userId,
    providerId: session.providerId,
    state: session.state,
    subject: session.subject,
    scopes: [...session.scopes],
    roles: [...session.roles],
    claims: { ...session.claims },
    issuedAt: session.issuedAt,
    expiresAt: session.expiresAt,
    refreshedAt: session.refreshedAt,
    revokedAt: session.revokedAt,
  };
}

/** Convert a backend principal into the public `me` response user shape. */
export function mapUserFromSession(session: AuthSession): AuthUserResponse {
  const claims = session.claims;
  return {
    id: session.userId,
    displayName: stringClaim(claims.displayName ?? claims.name),
    email: stringClaim(claims.email),
    emailVerified: booleanClaim(claims.emailVerified ?? claims.email_verified),
    imageUrl: stringClaim(claims.imageUrl ?? claims.picture),
    claims: { ...claims },
  };
}

/** Build a Web Request for backend interactive-flow primitives. */
export function toRequest(
  serviceRequest: AuthServiceRequest | undefined,
  path: string,
  params: URLSearchParams,
): Request {
  if (!serviceRequest) {
    throw new AuthServiceHandlerError(
      'INTERNAL',
      'Auth interactive flow requires a captured service request.',
    );
  }
  const base = serviceRequest.url;
  const url = new URL(base);
  url.pathname = path;
  for (const [key, value] of params) {
    url.searchParams.set(key, value);
  }
  return new Request(url, {
    method: serviceRequest.method ?? 'GET',
    headers: serviceRequest.headers ?? new Headers(),
  });
}

/** Build an AuthnRequest for backend authenticate/session ports. */
export function toAuthnRequest(
  serviceRequest: AuthServiceRequest | undefined,
  sessionId?: string,
  cookieName = '__Host-ns_session',
): AuthnRequest {
  const headers = new Headers(serviceRequest?.headers ?? {});
  if (sessionId && !headers.has('cookie')) {
    headers.set('cookie', `${cookieName}=${encodeURIComponent(sessionId)}`);
  }
  return {
    method: serviceRequest?.method ?? 'GET',
    path: serviceRequest ? new URL(serviceRequest.url).pathname : '/v1/auth/session',
    header: (name: string) => headers.get(name) ?? undefined,
    headers: () => new Headers(headers),
    cookie: (name: string) => readCookie(headers.get('cookie') ?? undefined, name),
  };
}

/** Replace the active session cookie on `serviceRequest` when refresh-on-read emitted a rotated cookie. */
export function applyRefreshedCookie(
  serviceRequest: AuthServiceRequest | undefined,
  setCookies: readonly string[] | undefined,
  cookieName: string | undefined,
): AuthServiceRequest | undefined {
  if (!serviceRequest || !setCookies || setCookies.length === 0) {
    return serviceRequest;
  }
  const targetName = cookieName ?? '__Host-ns_session';
  let rotatedPair: string | undefined;
  for (const header of setCookies) {
    const pair = header.split(';', 1)[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq > 0 && pair.slice(0, eq) === targetName) {
      rotatedPair = pair;
    }
  }
  if (!rotatedPair) {
    return serviceRequest;
  }
  const headers = new Headers(serviceRequest.headers ?? {});
  const existing = headers.get('cookie');
  const filtered = existing
    ? existing.split(';').map((part) => part.trim()).filter((part) => {
      const eq = part.indexOf('=');
      return eq > 0 && part.slice(0, eq) !== targetName;
    })
    : [];
  filtered.push(rotatedPair);
  headers.set('cookie', filtered.join('; '));
  return { ...serviceRequest, headers };
}

/** Extract a redirect location from a backend flow response. */
export function responseLocation(response: Response): string | undefined {
  return response.headers.get('location') ?? undefined;
}

/** Convert unsupported backend operations into a contract-level provider failure. */
export function unsupportedOperation(backendName: string, operation: string): never {
  throw new AuthServiceHandlerError(
    'AUTH_PROVIDER_ERROR',
    `${backendName} does not expose an interactive ${operation} flow through its AS2 backend port.`,
    { providerId: backendName },
  );
}

/** Normalize unknown backend errors into contract-level provider failures. */
export function providerFailure(error: unknown, providerId?: string): AuthServiceHandlerError {
  if (error instanceof AuthServiceHandlerError) {
    return error;
  }
  if (error instanceof KvOAuthError) {
    if (error.code === 'oauth_cookie_missing') {
      return new AuthServiceHandlerError(
        'oauth_cookie_missing',
        'OAuth transaction cookie is missing. Restart sign-in.',
        { providerId },
      );
    }
    if (error.code === 'flow_https_required' || error.code === 'cookie_https_required') {
      return new AuthServiceHandlerError('AUTH_TRANSPORT_ERROR', error.message, { providerId });
    }
    if (error.code === 'configuration_error') {
      return new AuthServiceHandlerError('AUTH_CONFIGURATION_ERROR', error.message, { providerId });
    }
  }
  const reason = error instanceof Error ? error.message : 'Auth backend operation failed.';
  return new AuthServiceHandlerError('AUTH_PROVIDER_ERROR', reason, { providerId });
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function booleanClaim(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const [rawKey, ...rawValue] = part.trim().split('=');
    if (rawKey === name) {
      return decodeURIComponent(rawValue.join('='));
    }
  }
  return undefined;
}
