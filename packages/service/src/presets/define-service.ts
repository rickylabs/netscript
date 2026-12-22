/**
 * defineService - Layer 3 one-liner preset for service creation.
 *
 * @example
 * ```typescript
 * import { defineService, type ServiceRouter } from '@netscript/service';
 * import { db } from '@database';
 *
 * declare const router: ServiceRouter;
 *
 * await defineService(router, {
 *   name: 'users',
 *   port: 3000,
 *   db,
 *   auth: { public: true, reason: 'Public database health example' },
 * });
 * ```
 *
 * This creates a fully-configured service with:
 * - CORS enabled
 * - Request logging
 * - Optional caller middleware (after CORS and logging, before auth)
 * - Optional request-body size limit (typed JSON 413)
 * - OpenAPI spec at /api/openapi.json
 * - Scalar docs at /api/docs
 * - oRPC RPC endpoint at /api/rpc/*
 * - oRPC OpenAPI endpoint at /api/*
 * - Health checks at /health, /health/live, /health/ready
 * - Database health check (if db provided)
 * - Service info at /
 *
 * @module
 */

import { env } from 'node:process';
import {
  createService,
  type ServiceBuilder,
  type ServiceConfig,
} from '../builder/service-builder.ts';
import type { StreamProxyMount } from '../builder/stream-proxy-mount.ts';
import type { ServiceAuthPolicy } from '../auth/options.ts';
import { assertServiceAuthPolicy } from '../auth/service-auth-policy.ts';
import { createDatabaseConnectivityStartupHook } from '../diagnostics/database-connectivity.ts';
import type { ServiceBodyLimitOptions } from '../primitives/body-limit.ts';
import { healthChecks, isDbHealthPort } from '../primitives/health.ts';
import type {
  CorsOptions,
  Database,
  DbContext,
  DbExecutionContextResolver,
  RunningService,
  ServiceHealthDatabase,
  ServiceMiddleware,
  ServiceRouter,
  ServiceTlsOptions,
} from '../types.ts';

interface DatabaseHealthCandidate {
  readonly name: string;
  readonly database: ServiceHealthDatabase;
  readonly configured: boolean;
}

const DATABASE_PROVIDER_ALIASES: readonly (readonly [string, string])[] = [
  ['postgres', 'postgresql'],
  ['mssql', 'sqlserver'],
];

/**
 * Extract a `$queryRaw`-capable client from a db context object.
 *
 * - Single-db: `db` itself has `$queryRaw` → return it directly
 * - Multi-db: every `$queryRaw` client becomes a named candidate; the key matching
 *   `DB_PROVIDER` / `DATABASE_PROVIDER` is configured and the others are excluded
 *
 * Returns an empty array if no such client is found (health checks are skipped).
 */
function findDatabaseHealthCandidates(db: DbContext): readonly DatabaseHealthCandidate[] {
  if (isDatabase(db)) {
    return [{ name: 'database', database: db, configured: true }];
  }

  const candidates = Object.entries(db)
    .filter((entry): entry is [string, ServiceHealthDatabase] => isDatabase(entry[1]));
  if (candidates.length === 0) return [];

  const provider = readConfiguredProvider();
  const configuredIndex = provider === undefined
    ? 0
    : candidates.findIndex(([name]) => databaseNamesMatch(name, provider));
  const selectedIndex = configuredIndex >= 0 ? configuredIndex : 0;

  return candidates.map(([name, database], index) => ({
    name: `database:${name}`,
    database,
    configured: index === selectedIndex,
  }));
}

function readConfiguredProvider(): string | undefined {
  return env.DB_PROVIDER ?? env.DATABASE_PROVIDER ?? undefined;
}

function databaseNamesMatch(name: string, provider: string): boolean {
  const normalizedName = name.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
  const normalizedProvider = provider.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
  if (normalizedName === normalizedProvider) return true;
  return DATABASE_PROVIDER_ALIASES.some(([left, right]) =>
    (normalizedName === left && normalizedProvider === right) ||
    (normalizedName === right && normalizedProvider === left)
  );
}

function isDatabase(value: unknown): value is ServiceHealthDatabase {
  if (isDbHealthPort(value)) return true;
  return typeof value === 'object' &&
    value !== null &&
    typeof (value as Database).$queryRaw === 'function';
}

/**
 * Options for defineService preset.
 */
export interface DefineServiceOptions extends ServiceConfig {
  /**
   * CORS options. An omitted `origin` reads the comma-separated
   * `NETSCRIPT_CORS_ORIGINS` allowlist at construction; unset means no
   * cross-origin access. Explicit origins override the environment.
   */
  readonly cors?: CorsOptions;
  /**
   * Database context injected into handler context as `context.db`.
   *
   * Accepts either a single Prisma client (with `$queryRaw`) or a multi-db
   * record such as `{ netscript, mdb, prosco, prev }`. The health-check client
   * is resolved automatically: the first value (or the object itself) that
   * exposes `$queryRaw` is used for `/health` and `/health/ready` probes.
   */
  db?: DbContext;
  /**
   * Resolves a trusted `DbExecutionContext` from the verified oRPC principal
   * inside the procedure pipeline (applied identically across HTTP, fetch-link,
   * and in-process `createRouterClient`).
   */
  readonly dbExecutionContext?: DbExecutionContextResolver;
  /** OpenAPI configuration */
  openapi?: {
    title?: string;
    description?: string;
  };
  /** Enable debug mode for verbose oRPC logging (default: NETSCRIPT_DEBUG env var) */
  debug?: boolean;
  /**
   * Interface the listener binds to, forwarded to `serve({ hostname })`. Pass
   * `'127.0.0.1'` to keep the service loopback-only. When omitted, the listener
   * binds all IPv4 interfaces (`0.0.0.0`).
   */
  hostname?: string;
  /**
   * Opt-in TLS material. When set, the service serves HTTPS and negotiates
   * HTTP/2 via ALPN. When omitted, the listener still honors the
   * `NETSCRIPT_TLS_CERT_FILE` / `NETSCRIPT_TLS_KEY_FILE` env pair before
   * defaulting to plain HTTP/1.1.
   */
  tls?: ServiceTlsOptions;
  /**
   * Required service posture: native guards or an explicit public opt-out with a
   * nonblank reason. Validated before configuring the builder or starting IO.
   */
  readonly auth: ServiceAuthPolicy;
  /**
   * Caller middleware applied in order via `ServiceBuilder.use()`.
   *
   * Installed after CORS and request logging, so a rejection returned here keeps
   * CORS headers and is logged. It runs before authentication, authorization,
   * and the body limit, so it sees unauthenticated requests and has no
   * `principal` yet. Middleware that reads the request body runs before
   * `bodyLimit` is enforced.
   */
  readonly middleware?: readonly ServiceMiddleware[];
  /**
   * Opt-in request-body size limit. Bodies larger than `maxBytes` are rejected
   * with a typed JSON `413` (`PAYLOAD_TOO_LARGE`) on both the RPC and OpenAPI
   * projections before they are parsed, including chunked bodies sent without
   * `Content-Length`. Enforced after authentication. When omitted, no limit is
   * applied.
   */
  readonly bodyLimit?: ServiceBodyLimitOptions;
  /**
   * Authorizing SSE stream proxy mounts registered on the service via
   * `ServiceBuilder.withStreamProxy()`.
   */
  readonly streamProxies?: readonly StreamProxyMount[];
}

/**
 * One-liner preset for creating a fully-configured service.
 *
 * This is the Layer 3 API - maximum convenience with sensible defaults.
 * For more control, use `createService()` (Layer 2) or individual
 * primitives (Layer 1).
 *
 * @example
 * ```typescript
 * // Minimal usage
 * import { defineService, type ServiceRouter } from '@netscript/service';
 *
 * declare const router: ServiceRouter;
 *
 * await defineService(router, {
 *   name: 'users',
 *   port: 3000,
 *   auth: { public: true, reason: 'Public example service' },
 * });
 * ```
 *
 * @example
 * ```typescript
 * // With database health check
 * import { defineService, type ServiceRouter } from '@netscript/service';
 * import { db } from '@database';
 *
 * declare const router: ServiceRouter;
 *
 * await defineService(router, {
 *   name: 'users',
 *   port: 3000,
 *   auth: { public: true, reason: 'Public database health example' },
 *   db,
 *   openapi: {
 *     title: 'Users API',
 *     description: 'User management service',
 *   },
 * });
 * ```
 *
 * @example
 * ```typescript
 * // With auth enabled for /api paths
 * import { defineService, type ServiceRouter } from '@netscript/service';
 * import {
 *   createScopeAuthorizer,
 *   createStaticCredentialAuthenticator,
 * } from '@netscript/service/auth';
 *
 * declare const router: ServiceRouter;
 *
 * await defineService(router, {
 *   name: 'users',
 *   auth: {
 *     authn: {
 *       authenticator: createStaticCredentialAuthenticator({
 *         credentials: {
 *           'local-token': {
 *             subject: 'service:local',
 *             scopes: ['users:read'],
 *           },
 *         },
 *       }),
 *     },
 *     authz: {
 *       authorizer: createScopeAuthorizer({
 *         rules: [{
 *           match: (request) => request.path.startsWith('/api/users'),
 *           requireScopes: ['users:read'],
 *         }],
 *       }),
 *     },
 *   },
 * });
 * ```
 *
 * @example
 * ```typescript
 * // With caller middleware and a 1 MiB request-body limit
 * import { defineService, type ServiceRouter } from '@netscript/service';
 *
 * declare const router: ServiceRouter;
 *
 * await defineService(router, {
 *   name: 'documents',
 *   auth: { public: true, reason: 'Public middleware and body-limit example' },
 *   middleware: [async (c, next) => {
 *     c.header('x-served-by', 'documents');
 *     await next();
 *   }],
 *   bodyLimit: { maxBytes: 1024 * 1024 },
 * });
 * ```
 *
 * @param router - oRPC router with contract handlers
 * @param options - Service configuration options
 */
export async function defineService<T extends ServiceRouter>(
  router: T,
  options: DefineServiceOptions,
): Promise<RunningService> {
  return await createServicePreset(router, options).serve({
    hostname: options.hostname,
    tls: options.tls,
  });
}

/**
 * Configure the same policy and resources as defineService without opening a listener.
 * Call start() to mount the service in a host, or serve() for a dedicated listener.
 *
 * @param router - Versioned procedures shared by the HTTP and in-process transports.
 * @param options - Auth, middleware, database and health settings for the service.
 * @returns The configured builder before startup.
 */
export function createServicePreset<T extends ServiceRouter>(
  router: T,
  options: DefineServiceOptions,
): ServiceBuilder<T> {
  assertServiceAuthPolicy(options.auth);

  const builder = createService(router, {
    name: options.name,
    version: options.version,
    port: options.port,
  })
    .withCors(options.cors)
    .withLogger();

  for (const middleware of options.middleware ?? []) {
    builder.use(middleware);
  }

  builder
    .withOpenAPI(options.openapi)
    .withDocs()
    .withRPC({ debug: options.debug })
    .withServiceInfo();

  if (options.db) {
    const databaseCandidates = findDatabaseHealthCandidates(options.db);
    const healthCheckDb = databaseCandidates.find((candidate) => candidate.configured)?.database;
    const configuredCandidate = databaseCandidates.find((candidate) => candidate.configured);
    builder.withDatabase(
      options.db,
      configuredCandidate?.database,
      configuredCandidate === undefined ? undefined : { name: configuredCandidate.name },
    );

    for (const candidate of databaseCandidates) {
      if (candidate.configured) continue;
      builder.withHealthCheck(
        healthChecks.database(candidate.database, {
          name: candidate.name,
          configured: candidate.configured,
        }),
      );
    }

    if (healthCheckDb) {
      builder.onStartup(
        createDatabaseConnectivityStartupHook({
          serviceName: options.name ?? 'unknown',
          database: healthCheckDb,
        }),
      );
    }
  }

  if (options.auth.public !== true) {
    builder.withAuthn(options.auth.authn);
    if (options.auth.authz) {
      builder.withAuthz(options.auth.authz);
    }
  }

  if (options.dbExecutionContext) {
    builder.withDbExecutionContext(options.dbExecutionContext);
  }

  if (options.bodyLimit) {
    builder.withBodyLimit(options.bodyLimit);
  }

  for (const mount of options.streamProxies ?? []) {
    builder.withStreamProxy(mount);
  }

  return builder.withHealth();
}
