import type {
  AuthBackendPort,
  AuthProviderDescriptor,
  AuthSession,
  AuthSessionCreateInput,
  AuthSessionLookup,
  AuthSessionPrincipalMapping,
  AuthSubjectRevocation,
  AuthSubjectRevocationInput,
} from '@netscript/plugin-auth-core';
import {
  AuthBackendOperationUnsupportedError,
  createHmacSessionTokenCrypto,
} from '@netscript/plugin-auth-core';
import type { AuthnRequest, AuthnResult } from '@netscript/service/auth';
import {
  bearerTokenFromRequest,
  createWorkosAccessTokenVerifier,
  type WorkosAccessTokenVerifier,
  type WorkosVerifiedAccessTokenResult,
} from './workos-access-token.ts';
import {
  createWorkosAuthenticator,
  isWorkosSessionRevoked,
  principalFromWorkosSession,
  type WorkosAuthenticatorOptions,
  type WorkosSessionAuthenticationResult,
} from './workos-authenticator.ts';
import {
  isWorkosSessionAlreadyEndedError,
  WorkosProviderUnavailableError,
} from './workos-errors.ts';
import {
  authSessionFromAccessToken,
  authSessionFromWorkos,
  mapAuthSessionToPrincipal,
} from './workos-session-projection.ts';

export { AuthBackendOperationUnsupportedError } from '@netscript/plugin-auth-core';

/** Configured WorkOS connection or access-token provider exposed by the backend. */
export interface WorkosProviderOptions {
  /** Stable provider id used by backend-selection and sign-in orchestration. */
  readonly id: string;
  /** Human-readable provider name. */
  readonly displayName: string;
  /** Provider protocol or WorkOS connection kind. */
  readonly kind?: AuthProviderDescriptor['kind'];
  /** Capabilities supported by this configured WorkOS provider. */
  readonly capabilities?: AuthProviderDescriptor['capabilities'];
}

/** Options for creating a pure WorkOS auth backend. */
export interface WorkosBackendOptions<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
> extends WorkosAuthenticatorOptions<TUser> {
  /** Configured WorkOS connections exposed through the provider registry. */
  readonly providers?: readonly WorkosProviderOptions[];
  /** Secret used to sign backend-owned opaque session tokens. Defaults to `cookiePassword`. */
  readonly sessionTokenSecret?: string;
  /** Injectable logout clock; defaults to the system clock. */
  readonly now?: () => Date;
  /**
   * Optional WorkOS client ID for verifying raw AuthKit bearer access tokens alongside sealed
   * session cookies. Defaults to `workos.clientId` when the WorkOS SDK client exposes it.
   */
  readonly clientId?: string;
  /** Optional JWKS URL for direct bearer verification when `workos` lacks `verifyAccessToken`. */
  readonly jwksUrl?: string | URL;
  /** Optional expected JWT issuer(s) for direct bearer verification. */
  readonly issuer?: string | readonly string[];
  /** Optional expected JWT audience(s) for bearer JWT-template verification. */
  readonly audience?: string | readonly string[];
  /** Optional allowed JWS algorithms for direct bearer verification. Defaults to `['RS256']`. */
  readonly algorithms?: readonly string[];
}

const DEFAULT_COOKIE_NAME = 'wos-session';
const WORKOS_BACKEND_NAME = 'workos';
const JWT_SHAPE_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Creates a pure WorkOS AuthBackendPort backed by AuthKit sealed sessions and optional bearer JWTs.
 *
 * @param options - WorkOS SDK client, cookie password, provider registry, and token behavior.
 * @returns An `AuthBackendPort` that exposes WorkOS authentication, provider, session, crypto, and
 * principal-mapping ports.
 *
 * @example
 * ```ts
 * import { createWorkosBackend, type WorkosSessionClient } from "@netscript/auth-workos";
 *
 * declare const workos: WorkosSessionClient;
 * declare const cookiePassword: string;
 *
 * const backend = createWorkosBackend({
 *   workos,
 *   cookiePassword,
 *   providers: [{ id: "workos", displayName: "WorkOS" }],
 * });
 * ```
 */
export function createWorkosBackend<
  TUser extends { readonly id: string } = { readonly id: string; readonly [key: string]: unknown },
>(options: WorkosBackendOptions<TUser>): AuthBackendPort {
  const cookieName = options.cookie?.name ?? DEFAULT_COOKIE_NAME;
  const authenticator = createWorkosAuthenticator(options);
  const bearerVerifier = resolveBearerVerifier(options);
  const providers = normalizeWorkosProviders(options.providers);
  const tokenSecret = options.sessionTokenSecret ?? options.cookiePassword;
  const sessionCrypto = createHmacSessionTokenCrypto(tokenSecret);
  const revokeUpstream = resolveUpstreamSessionRevoker(options.workos);

  return {
    name: WORKOS_BACKEND_NAME,
    ...(authenticator.mayEmitSetCookies ? { mayEmitSetCookies: true } : {}),
    providers: {
      listProviders(): readonly AuthProviderDescriptor[] {
        return providers;
      },
      getProvider(providerId: string): AuthProviderDescriptor | undefined {
        return providers.find((provider) => provider.id === providerId);
      },
    },
    sessions: {
      async getSession(lookup: AuthSessionLookup): Promise<AuthSession | undefined> {
        const explicitToken = lookup.token ??
          (lookup.request ? bearerTokenFromRequest(lookup.request) : undefined);
        if (explicitToken !== undefined) {
          if (bearerVerifier && isRawJwt(explicitToken)) {
            const verified = await bearerVerifier(explicitToken);
            return verified.ok ? authSessionFromAccessToken(verified) : undefined;
          }
          const result = await authenticateSealedSessionToken(explicitToken, options);
          if (!result.authenticated || await isWorkosSessionRevoked(result, options.revocations)) {
            return undefined;
          }
          return authSessionFromWorkos(result);
        }
        const cookieToken = lookup.request?.cookie(cookieName);
        if (!cookieToken) {
          return undefined;
        }
        const result = await authenticateSealedSessionToken(cookieToken, options);
        if (!result.authenticated || await isWorkosSessionRevoked(result, options.revocations)) {
          return undefined;
        }
        return authSessionFromWorkos(result);
      },
      createSession(input: AuthSessionCreateInput): AuthSession {
        throw unsupportedWorkosOperation(
          'sessions.createSession',
          `WorkOS AuthKit creates sessions through hosted sign-in, not arbitrary userId "${input.userId}" records.`,
        );
      },
      refreshSession(sessionId: string): AuthSession {
        throw unsupportedWorkosOperation(
          'sessions.refreshSession',
          `WorkOS refresh requires the current sealed session cookie, not only session id "${sessionId}".`,
        );
      },
      async revokeSession(sessionId: string): Promise<AuthSession> {
        if (!options.revocations || !revokeUpstream) {
          throw unsupportedWorkosOperation(
            'sessions.revokeSession',
            `WorkOS session revocation requires a durable revocation store and a WorkOS client with revokeSession for "${sessionId}".`,
          );
        }
        await options.revocations.revokeSessionId?.(sessionId);
        try {
          await revokeUpstream({ sessionId });
        } catch (error) {
          if (!isWorkosSessionAlreadyEndedError(error)) {
            throw error;
          }
        }
        await options.revocations.confirmSessionIdRevoked?.(sessionId);
        const nowIso = (options.now?.() ?? new Date()).toISOString();
        return {
          id: sessionId,
          userId: 'unknown',
          providerId: WORKOS_BACKEND_NAME,
          state: 'revoked',
          subject: 'unknown',
          scopes: [],
          roles: [],
          claims: {},
          issuedAt: nowIso,
          expiresAt: nowIso,
          revokedAt: nowIso,
        };
      },
      async revokeSubjectSessions(
        input: AuthSubjectRevocationInput,
      ): Promise<AuthSubjectRevocation> {
        if (!options.revocations) {
          throw unsupportedWorkosOperation(
            'sessions.revokeSubjectSessions',
            'Configure a durable WorkOS revocation store and its background worker.',
          );
        }
        const job = await options.revocations.revokeSubject(
          input.subject,
          (options.now?.() ?? new Date()).toISOString(),
        );
        return { subject: job.subject, revokedAt: job.revokedAt };
      },
    },
    crypto: {
      async sealSessionToken(session: AuthSession): Promise<string> {
        return await sessionCrypto.sealSessionToken(session);
      },
      async openSessionToken(token: string): Promise<string> {
        return await sessionCrypto.openSessionToken(token);
      },
    },
    principalMapper: {
      mapSessionToPrincipal(session: AuthSession): AuthSessionPrincipalMapping {
        return mapAuthSessionToPrincipal(session);
      },
    },
    async authenticate(request: AuthnRequest): Promise<AuthnResult> {
      const bearerToken = bearerTokenFromRequest(request);
      if (bearerToken !== undefined) {
        if (bearerVerifier && isRawJwt(bearerToken)) {
          const verified = await bearerVerifier(bearerToken);
          return verified.ok ? { ok: true, principal: verified.principal } : verified;
        }
        let result: WorkosSessionAuthenticationResult<{ readonly id: string }>;
        try {
          result = await authenticateSealedSessionToken(bearerToken, options);
        } catch (error) {
          throw new WorkosProviderUnavailableError(
            'workos_provider_unavailable',
            'WorkOS authentication service unavailable.',
            { cause: error },
          );
        }
        if (!result.authenticated) {
          return { ok: false, reason: `workos_${result.reason}` };
        }
        if (await isWorkosSessionRevoked(result, options.revocations)) {
          return { ok: false, reason: 'workos_subject_revoked' };
        }
        return {
          ok: true,
          principal: principalFromWorkosSession(result, result.accessToken),
        };
      }
      return await authenticator.authenticate(request);
    },
  };
}

function resolveBearerVerifier<TUser extends { readonly id: string }>(
  options: WorkosBackendOptions<TUser>,
): ((token: string) => Promise<WorkosVerifiedAccessTokenResult>) | undefined {
  const sdkClientId = readClientId(options.workos);
  const clientId = options.clientId ?? sdkClientId;
  if (!clientId) {
    return undefined;
  }
  const hasDirectJwksOverrides = options.jwksUrl !== undefined || options.algorithms !== undefined;
  const sdkVerifier = !hasDirectJwksOverrides && isWorkosAccessTokenVerifier(options.workos)
    ? options.workos
    : undefined;
  return createWorkosAccessTokenVerifier({
    clientId,
    ...(sdkVerifier ? { workos: sdkVerifier } : {
      jwksUrl: options.jwksUrl,
      algorithms: options.algorithms,
    }),
    issuer: options.issuer,
    audience: options.audience,
    revocations: options.revocations,
  });
}

function isWorkosAccessTokenVerifier(value: unknown): value is WorkosAccessTokenVerifier {
  if (typeof value !== 'object' || value === null) return false;
  const um = Reflect.get(value, 'userManagement');
  return typeof um === 'object' && um !== null &&
    typeof Reflect.get(um, 'verifyAccessToken') === 'function';
}

function readClientId(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const clientId = Reflect.get(value, 'clientId');
  return typeof clientId === 'string' && clientId.length > 0 ? clientId : undefined;
}

function resolveUpstreamSessionRevoker(
  value: unknown,
): ((input: { sessionId: string }) => Promise<unknown>) | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const um = Reflect.get(value, 'userManagement');
  if (typeof um !== 'object' || um === null) return undefined;
  const revoke = Reflect.get(um, 'revokeSession');
  if (typeof revoke !== 'function') return undefined;
  return (input) => revoke.call(um, input);
}

function isRawJwt(token: string): boolean {
  return JWT_SHAPE_RE.test(token);
}

async function authenticateSealedSessionToken(
  sessionData: string,
  options: WorkosAuthenticatorOptions<{ readonly id: string }>,
): Promise<WorkosSessionAuthenticationResult<{ readonly id: string }>> {
  const session = options.workos.userManagement.loadSealedSession({
    sessionData,
    cookiePassword: options.cookiePassword,
  });
  return await session.authenticate();
}

function normalizeWorkosProviders(
  providers: readonly WorkosProviderOptions[] | undefined,
): readonly AuthProviderDescriptor[] {
  if (!providers || providers.length === 0) {
    return [{
      id: 'workos',
      displayName: 'WorkOS',
      kind: 'oidc',
      capabilities: ['signin', 'callback', 'refresh', 'signout', 'session'],
    }];
  }
  return providers.map((provider) => ({
    id: provider.id,
    displayName: provider.displayName,
    kind: provider.kind ?? 'oidc',
    capabilities: provider.capabilities ?? ['signin', 'callback', 'refresh', 'signout', 'session'],
  }));
}

function unsupportedWorkosOperation(
  operation: string,
  reason: string,
): AuthBackendOperationUnsupportedError {
  return new AuthBackendOperationUnsupportedError(WORKOS_BACKEND_NAME, operation, reason);
}
