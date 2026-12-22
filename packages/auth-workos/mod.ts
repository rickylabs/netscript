/**
 * WorkOS AuthKit authenticators for NetScript services.
 *
 * Supply a configured WorkOS SDK client to authenticate AuthKit sealed sessions.
 *
 * @example
 * ```ts
 * import { WorkOS } from '@workos-inc/node';
 * import { createWorkosBackend } from '@netscript/auth-workos';
 *
 * const workos = new WorkOS(Deno.env.get('WORKOS_API_KEY')!, {
 *   clientId: Deno.env.get('WORKOS_CLIENT_ID')!,
 * });
 * const backend = createWorkosBackend({
 *   workos,
 *   cookiePassword: Deno.env.get('WORKOS_COOKIE_PASSWORD')!,
 * });
 * ```
 *
 * @module
 */

export {
  createWorkosAccessTokenAuthenticator,
  type WorkosAccessTokenAuthenticatorOptions,
  type WorkosAccessTokenVerifier,
} from './src/workos-access-token.ts';

export {
  createWorkosAuthenticator,
  type WorkosAuthenticatorOptions,
  type WorkosCookieOptions,
  type WorkosCookieSession,
  type WorkosRefreshMode,
  type WorkosSessionAuthenticationFailure,
  type WorkosSessionAuthenticationResult,
  type WorkosSessionAuthenticationSuccess,
  type WorkosSessionClient,
  type WorkosSessionRefreshFailure,
  type WorkosSessionRefreshResult,
  type WorkosSessionRefreshSuccess,
} from './src/workos-authenticator.ts';

export { WorkosProviderUnavailableError, type WorkosUnavailableCode } from './src/workos-errors.ts';

export {
  AuthBackendOperationUnsupportedError,
  createWorkosBackend,
  type WorkosBackendOptions,
  type WorkosProviderOptions,
} from './src/workos-backend.ts';

export type {
  AUTH_SESSION_STATES,
  AuthBackendPort,
  AuthenticatorPort,
  AuthnRequest,
  AuthnResult,
  AuthPrincipalMapperPort,
  AuthProviderCapability,
  AuthProviderDescriptor,
  AuthProviderRegistryPort,
  AuthSession,
  AuthSessionCreateInput,
  AuthSessionCryptoPort,
  AuthSessionLookup,
  AuthSessionPrincipalMapping,
  AuthSessionState,
  AuthSessionStorePort,
  AuthSubjectRevocation,
  AuthSubjectRevocationInput,
  InteractiveCallbackResult,
  InteractiveFlowPort,
  Principal,
} from '@netscript/plugin-auth-core';

export type { WorkosRevocationRetention } from './src/ports/revocation-store.ts';
export { createWorkosRevocationStore } from './src/adapters/kv-revocation-store.ts';
export { revokeWorkosSubjectPage } from './src/application/revoke-subject-page.ts';
export type {
  WorkosRevocationClient,
  WorkosRevocationDelivery,
  WorkosRevocationJob,
  WorkosRevocationStore,
} from './src/ports/revocation-store.ts';

// Deno doc requires the foreign signature's transitively referenced types to be public.
export type {
  AtomicCheck,
  AtomicMutation,
  AtomicResult,
  KvEntry,
  KvKey,
  KvListOptions,
  KvSetOptions,
  KvStore,
} from '@netscript/kv';
