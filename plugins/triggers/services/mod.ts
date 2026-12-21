/**
 * Start the Triggers API with a host-supplied policy and listener.
 * @module
 */
import { assertServiceAuthPolicy, type ServiceAuthPolicy } from '@netscript/service/auth';
import type { CorsOptions, RunningService, ServeOptions } from '@netscript/service';

/** Host policy for the Triggers API. */
export interface TriggersServiceOptions {
  /** Required authentication policy or explicit public reason. */
  readonly auth: ServiceAuthPolicy;
  /** Optional cross-origin policy. */
  readonly cors?: CorsOptions;
  /** Listener options, including an optional port and shutdown signal. */
  readonly serve?: ServeOptions;
}

/** Start the listener after validating the host policy, before loading runtime dependencies. */
export async function startTriggersService(
  options: TriggersServiceOptions,
): Promise<RunningService> {
  assertServiceAuthPolicy(options?.auth);
  const runtime = await import('./src/main.ts');
  return await runtime.startTriggersService(options);
}

export type {
  CorsOptions,
  RunningService,
  RunningServiceAddress,
  ServeOptions,
  ServiceApp,
  ServiceEnvironment,
  ServiceTlsOptions,
} from '@netscript/service';
export type {
  AuthenticatorPort,
  AuthnOptions,
  AuthnRequest,
  AuthnResult,
  AuthorizerPort,
  AuthzDecision,
  AuthzOptions,
  AuthzRequest,
  Principal,
  ProcedureErrorCode,
  ServiceAuthPolicy,
  ServiceGuardedAuthPolicy,
  ServicePublicAuthPolicy,
} from '@netscript/service/auth';
