/**
 * Start the Sagas API with a host-supplied policy and listener.
 * @module
 */
import { assertServiceAuthPolicy, type ServiceAuthPolicy } from '@netscript/service/auth';
import type { CorsOptions, RunningService, ServeOptions } from '@netscript/service';
import type { PluginServiceContext } from '@netscript/plugin/sdk';
import type { SagaStreamAuthorizerPort } from './src/routers/stream-access.ts';

/** Host policy for the Sagas API. */
export interface SagasServiceOptions {
  /** Required authentication policy or explicit public reason. */
  readonly auth: ServiceAuthPolicy;
  /** Decides who reads the live event stream; without it only event metadata is sent. */
  readonly streamAuthorizer?: SagaStreamAuthorizerPort;
  /** Optional cross-origin policy. */
  readonly cors?: CorsOptions;
  /** Listener options, including an optional port and shutdown signal. */
  readonly serve?: ServeOptions;
}

/** Start the listener after validating the host policy, before loading runtime dependencies. */
export async function startSagasService(
  ctx: PluginServiceContext,
  options: SagasServiceOptions,
): Promise<RunningService> {
  assertServiceAuthPolicy(options?.auth);
  const runtime = await import('./src/main.ts');
  return await runtime.startSagasService(ctx, options);
}

export type {
  SagaStreamAuthorizerPort,
  SagaStreamAuthzRequest,
  SagaStreamDecision,
} from './src/routers/stream-access.ts';
export type { SagaSSEEvent } from '@netscript/plugin-sagas-core/domain';
export type { PluginServiceContext } from '@netscript/plugin/sdk';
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
