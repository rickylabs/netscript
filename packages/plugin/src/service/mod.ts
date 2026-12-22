/**
 * @module @netscript/plugin/service
 *
 * Plugin service factory over `@netscript/service`.
 *
 * Connectors describe their service as data and call `.serve()`; the factory
 * applies the mandated builder chain so the order (and the context→rpc→health
 * invariant) cannot be expressed incorrectly.
 *
 * @example
 * ```ts
 * import {
 *   type AuthenticatorPort,
 *   createPluginService,
 *   type ServiceRouter,
 * } from '@netscript/plugin/service';
 *
 * declare const router: ServiceRouter;
 * declare const authenticator: AuthenticatorPort;
 *
 * const running = await createPluginService(router, { name: 'workers', auth: { authn: { authenticator } } }).serve({ port: 3000 });
 * await running.stop();
 * ```
 */

export {
  createPluginService,
  type PluginDatabaseConfig,
  type PluginRawRoute,
  type PluginServiceConfig,
} from './presentation/create-plugin-service.ts';
export type {
  BoundPluginContract,
  PluginContractAssemblyConfig,
  PluginContractBinder,
  PluginContractHandlers,
  PluginContractImplementer,
  PluginContractRouteKey,
  PluginContractRouter,
} from './presentation/plugin-contract-binder.ts';
export {
  assemblePluginContractRouter,
  bindPluginContract,
} from './presentation/plugin-contract-binder.ts';

// Re-export the leaf `@netscript/service` contracts this surface names directly
// so the documented public API is self-complete for the JSR `private-type-ref`
// doc rule. `ServiceBuilder` is intentionally not re-exported here: it is the
// factory's return type and is documented by `@netscript/service` itself, and
// re-exposing it would drag that package's internal builder option types into
// this surface.
export type {
  AuthenticatorPort,
  AuthnOptions,
  AuthnRequest,
  AuthnResult,
  AuthorizerPort,
  AuthzDecision,
  AuthzOptions,
  AuthzRequest,
  ContextFactory,
  CorsOptions,
  Database,
  DbContext,
  DbExecutionContext,
  DbExecutionContextResolver,
  DbHealthPort,
  DbOperations,
  HealthCheck,
  Principal,
  ServiceAuthPolicy,
  ServiceConfig,
  ServiceGuardedAuthPolicy,
  ServiceHandler,
  ServiceHandlerContext,
  ServiceHealthDatabase,
  ServiceMiddleware,
  ServicePublicAuthPolicy,
  ServiceRouteMethod,
  ServiceRouter,
} from '@netscript/service';
export {
  type PluginApiHost,
  requirePublicPluginApi,
  resolvePluginApiAuth,
} from './presentation/plugin-api-auth.ts';
