/**
 * better-auth integration helpers for NetScript services.
 *
 * @example
 * ```ts
 * import {
 *   createBetterAuthBackend,
 *   createNetscriptBetterAuth,
 *   type NetscriptBetterAuthOptions,
 * } from '@netscript/auth-better-auth';
 *
 * declare const space: NetscriptBetterAuthOptions['space'];
 *
 * const auth = createNetscriptBetterAuth({
 *   space,
 *   secret: Deno.env.get('BETTER_AUTH_SECRET')!,
 * });
 * const backend = createBetterAuthBackend({
 *   auth,
 *   sessionTokenSecret: Deno.env.get('BETTER_AUTH_SECRET')!,
 * });
 * ```
 *
 * @module
 */

export {
  type BetterAuthAuthenticatorOptions,
  type BetterAuthDrizzleConfig,
  type BetterAuthGetSessionInput,
  type BetterAuthInstance,
  betterAuthProvider,
  type BetterAuthRevokeSessionsInput,
  type BetterAuthSessionLookupResponse,
  type BetterAuthSessionPayload,
  type BetterAuthSupportedProvider,
  createBetterAuthAuthenticator,
  createNetscriptBetterAuth,
  type NetscriptBetterAuthDrizzleOptions,
  type NetscriptBetterAuthOptions,
  toBetterAuthDrizzleConfig,
} from './src/better-auth.ts';

export {
  AuthBackendOperationUnsupportedError,
  type BetterAuthBackendOptions,
  type BetterAuthProviderOptions,
  createBetterAuthBackend,
} from './src/better-auth-backend.ts';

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
export type { DbDialect } from '@netscript/database/ports';
