/**
 * OpenAPI primitives for API documentation generation.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 * import {
 *   createOpenAPISpec,
 *   createScalarDocs,
 *   createScalarJs,
 *   type ServiceRouter,
 * } from '@netscript/service';
 *
 * declare const app: Hono;
 * declare const router: ServiceRouter;
 *
 * app.get('/api/openapi.json', createOpenAPISpec(router, {
 *   title: 'Users API',
 *   version: '1.0.0',
 * }));
 *
 * app.get('/api/docs', createScalarDocs({ specUrl: '/api/openapi.json' }));
 * app.get('/api/docs/scalar.js', createScalarJs());
 * ```
 *
 * @module
 */

import { createServiceLogger } from '@netscript/logger';
import { getAccessMeta, type NetScriptProcedureMeta } from '@netscript/contracts';
import { getOpenAPIMeta, OpenAPIGenerator, type OpenAPIV3_2 as OpenAPI } from '@orpc/openapi';
import {
  type AnySchema,
  type ErrorMap,
  getAsyncIteratorObjectSchemasDetails,
} from '@orpc/contract';
import { mergeHttpPath, pathToHttpPath } from '@orpc/shared';
import { walkProcedureContractsSync } from '@orpc/server';
import { StandardJsonSchemaConverter } from '@orpc/json-schema';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { codecStatuses, handlerStatusMap } from './error-statuses.ts';
import type { ServiceHandler, ServiceRouter } from '../types.ts';
import { isOrpcRouter } from './orpc-router.ts';
import { SCALAR_MIN_JS } from './scalar.generated.ts';

const DEFAULT_OPENAPI_SERVER_URL = '/api';
const DEFAULT_SCALAR_TITLE = 'API Documentation';
const DEFAULT_SCALAR_THEME = 'kepler';
const SCALAR_JS_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const BEARER_SECURITY_SCHEME = 'bearerAuth';
const OPENAPI_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
  'query',
] as const;

type ProcedureAccess = NonNullable<NetScriptProcedureMeta['access']>;
type NetScriptOpenAPIOperation = OpenAPI.OperationObject & {
  /** Roles are a NetScript extension because OpenAPI security schemes cannot express them. */
  'x-netscript-roles'?: readonly string[];
};

interface ProcedureAccessIndex {
  readonly byOperationId: ReadonlyMap<string, ProcedureAccess>;
  readonly byRoute: ReadonlyMap<string, ProcedureAccess>;
}

/**
 * Configuration for OpenAPI spec generation.
 */
export interface OpenAPIConfig {
  /** API title */
  title: string;
  /** API version (e.g., '1.0.0') */
  version: string;
  /** API description */
  description?: string;
  /** Match custom HTTP status overrides used by the RPC and REST handlers. */
  errorStatusMap?: Readonly<Record<string, number>>;
  /** Server URLs for the API */
  servers?: Array<{ url: string; description?: string }>;
}

/**
 * Configuration for Scalar docs UI.
 */
export interface ScalarDocsOptions {
  /** URL to the OpenAPI spec JSON */
  specUrl: string;
  /** Page title */
  title?: string;
  /** Scalar theme */
  theme?: 'default' | 'kepler' | 'moon' | 'purple' | 'saturn';
}

const standard = new StandardJsonSchemaConverter();
const zod = new ZodToJsonSchemaConverter();
const openApiGenerator = new OpenAPIGenerator({ converters: [zod] });

function routeKey(method: string, path: string): string {
  return `${method.toLowerCase()} ${path}`;
}

// Inspect eager contracts at registration. The generator visits any lazy
// contracts as they resolve. A handler keeps one warning pass per path even
// when multiple document requests resolve the same router concurrently.
function schemaInspector(title: string) {
  const inspected = new Set<string>();
  const inspect: Parameters<typeof walkProcedureContractsSync>[1] = (contract, path) => {
    const key = JSON.stringify(path);
    if (inspected.has(key)) return;
    inspected.add(key);
    const { inputSchemas, outputSchemas, errorMap } = contract['~orpc'];
    const route = getOpenAPIMeta(contract);
    function check(schemas: readonly AnySchema[] | undefined, strategy: 'input' | 'output') {
      // oRPC converts the yielded and returned data separately, never the iterator itself.
      const stream = getAsyncIteratorObjectSchemasDetails(schemas);
      for (
        const item of stream ? [...stream.yieldSchemas, ...stream.returnSchemas] : schemas ?? []
      ) {
        if (!item || zod.condition(item, strategy) || standard.condition(item, strategy)) continue;
        createServiceLogger(title).warn(
          'Missing OpenAPI schema converter for {route} ({strategy}, {vendor})',
          {
            procedure: path.join('.'),
            route: route?.path ?? '/' + path.join('/'),
            strategy,
            vendor: item['~standard'].vendor,
          },
        );
      }
    }
    check(inputSchemas, 'input');
    check(outputSchemas, 'output');
    const errors: ErrorMap = errorMap ?? {};
    for (const error of Object.values(errors)) if (error?.data) check([error.data], 'output');
  };
  return inspect;
}

function projectProcedureAccess(
  spec: OpenAPI.OpenAPIObject,
  index: ProcedureAccessIndex,
): void {
  let needsBearerScheme = false;

  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    if (!pathItem) {
      continue;
    }

    for (const method of OPENAPI_METHODS) {
      const operation = pathItem[method] as NetScriptOpenAPIOperation | undefined;
      if (!operation) {
        continue;
      }

      const access =
        (operation.operationId ? index.byOperationId.get(operation.operationId) : undefined) ??
          index.byRoute.get(routeKey(method, path));
      if (!access) {
        continue;
      }

      switch (access.authentication) {
        case 'none':
          operation.security = [];
          break;
        case 'optional':
          operation.security = [{}, { [BEARER_SECURITY_SCHEME]: [] }];
          needsBearerScheme = true;
          break;
        case 'required': {
          operation.security = [{
            [BEARER_SECURITY_SCHEME]: [...(access.authorization?.scopes ?? [])],
          }];
          if (access.authorization?.roles) {
            operation['x-netscript-roles'] = [...access.authorization.roles];
          }
          needsBearerScheme = true;
          break;
        }
      }
    }
  }

  if (needsBearerScheme) {
    spec.components = {
      ...spec.components,
      securitySchemes: {
        ...spec.components?.securitySchemes,
        [BEARER_SECURITY_SCHEME]: spec.components?.securitySchemes?.[
          BEARER_SECURITY_SCHEME
        ] ?? { type: 'http', scheme: 'bearer' },
      },
    };
  }
}

/**
 * Creates an OpenAPI specification endpoint handler.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 * import type { ServiceRouter } from '@netscript/service';
 *
 * declare const app: Hono;
 * declare const router: ServiceRouter;
 *
 * app.get('/api/openapi.json', createOpenAPISpec(router, {
 *   title: 'Users API',
 *   version: '1.0.0',
 *   description: 'API for user management',
 * }));
 * ```
 */
export function createOpenAPISpec<T extends ServiceRouter>(
  router: T,
  config: OpenAPIConfig,
): ServiceHandler {
  const inspect = schemaInspector(config.title);
  if (isOrpcRouter(router)) walkProcedureContractsSync(router, inspect);
  return async (c): Promise<Response> => {
    if (!isOrpcRouter(router)) {
      return c.json({ error: 'INVALID_ROUTER', message: 'Service router is not an object' }, 500);
    }

    const byOperationId = new Map<string, ProcedureAccess>();
    const byRoute = new Map<string, ProcedureAccess>();
    const spec = await openApiGenerator.generate(router, {
      errorStatuses: codecStatuses(handlerStatusMap(router, config.errorStatusMap)),
      filter(contract, path) {
        inspect(contract, path);
        const route = getOpenAPIMeta(contract) ?? {};
        const access = getAccessMeta(contract);
        if (access?.authentication) {
          byOperationId.set(route.operationId ?? path.join('.'), access);
          const relative = route.path ?? pathToHttpPath(path);
          const fullPath = route.prefix ? mergeHttpPath(route.prefix, relative) : relative;
          byRoute.set(routeKey(route.method ?? 'POST', fullPath), access);
        }
        return true;
      },
      base: {
        info: {
          title: config.title,
          version: config.version,
          description: config.description,
        },
        servers: config.servers ?? [{ url: DEFAULT_OPENAPI_SERVER_URL }],
      },
    });
    projectProcedureAccess(spec, { byOperationId, byRoute });
    return c.json(spec);
  };
}

/**
 * Creates a Scalar API documentation UI handler.
 * Returns an HTML page with the Scalar UI that loads the OpenAPI spec.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 *
 * declare const app: Hono;
 *
 * app.get('/api/docs', createScalarDocs({
 *   specUrl: '/api/openapi.json',
 *   title: 'Users API',
 *   theme: 'kepler',
 * }));
 * ```
 */
export function createScalarDocs(options: ScalarDocsOptions): ServiceHandler {
  const {
    specUrl,
    title = DEFAULT_SCALAR_TITLE,
    theme = DEFAULT_SCALAR_THEME,
  } = options;

  return (c): Response => {
    // Serve Scalar UI with locally bundled JS (no CDN dependency)
    const html = `<!doctype html>
<html>
  <head>
    <title>${title}</title>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <div id="app"></div>
    <!-- Load the locally bundled Scalar JS -->
    <script src="/api/docs/scalar.js"></script>
    <script>
      Scalar.createApiReference('#app', {
        url: '${specUrl}',
        theme: '${theme}',
        layout: 'modern',
        darkMode: true,
      });
    </script>
  </body>
</html>`;

    return c.html(html);
  };
}

/**
 * Creates a handler to serve the bundled Scalar JS file.
 * This allows Scalar to work offline without CDN access.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 *
 * declare const app: Hono;
 *
 * app.get('/api/docs/scalar.js', createScalarJs());
 * ```
 */
export function createScalarJs(): ServiceHandler {
  return (c): Response => {
    return c.body(SCALAR_MIN_JS, 200, {
      'Content-Type': 'application/javascript',
      'Cache-Control': SCALAR_JS_CACHE_CONTROL,
    });
  };
}
