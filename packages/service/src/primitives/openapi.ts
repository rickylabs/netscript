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
import type { NetScriptProcedureMeta } from '@netscript/contracts';
import { type ConditionalSchemaConverter, type OpenAPI, OpenAPIGenerator } from '@orpc/openapi';
import { type ErrorMap, getEventIteratorSchemaDetails } from '@orpc/contract';
import {
  type TraverseContractProcedureCallbackOptions,
  traverseContractProcedures,
} from '@orpc/server';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import type { TypeBoxContractSchema } from '@netscript/contracts/typebox';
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

// Read the schema's own Standard JSON Schema adapter. A runtime import of
// @netscript/contracts/typebox would bundle its compiler even in Zod-only apps.
function typeBoxJson(schema: unknown) {
  const standard = (schema as TypeBoxContractSchema | undefined)?.['~standard'];
  return standard?.vendor === 'typebox' ? standard.jsonSchema : undefined;
}
const typeBox: ConditionalSchemaConverter = {
  condition: (schema, { strategy }) => typeof typeBoxJson(schema)?.[strategy] === 'function',
  convert(schema, { strategy }) {
    return [true, typeBoxJson(schema)![strategy]({ target: 'draft-2020-12' })];
  },
};

const zod = new ZodToJsonSchemaConverter();
const openApiGenerator = new OpenAPIGenerator({
  schemaConverters: [zod, typeBox],
});

function routeKey(method: string, path: string): string {
  return `${method.toLowerCase()} ${path}`;
}

// Inspect eager contracts at registration. The generator visits any lazy
// contracts as they resolve. A handler keeps one warning pass per path even
// when multiple document requests resolve the same router concurrently.
function schemaInspector(title: string) {
  const inspected = new Set<string>();
  return ({ contract, path }: TraverseContractProcedureCallbackOptions) => {
    const key = JSON.stringify(path);
    if (inspected.has(key)) return;
    inspected.add(key);
    const { inputSchema, outputSchema, route, errorMap } = contract['~orpc'];
    function check(schema: typeof inputSchema, strategy: 'input' | 'output') {
      // oRPC converts the yielded and returned data separately, never the iterator itself.
      const stream = getEventIteratorSchemaDetails(schema);
      for (const item of stream ? [stream.yields, stream.returns] : [schema]) {
        if (!item || zod.condition(item) || typeBox.condition(item, { strategy })) continue;
        createServiceLogger(title).warn(
          'Missing OpenAPI schema converter for {route} ({strategy}, {vendor})',
          {
            procedure: path.join('.'),
            route: route.path ?? '/' + path.join('/'),
            strategy,
            vendor: item['~standard'].vendor,
          },
        );
      }
    }
    check(inputSchema, 'input');
    check(outputSchema, 'output');
    const errors: ErrorMap = errorMap;
    for (const error of Object.values(errors)) check(error?.data, 'output');
  };
}

function projectProcedureAccess(
  spec: OpenAPI.Document,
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
  if (isOrpcRouter(router)) traverseContractProcedures({ router, path: [] }, inspect);
  return async (c): Promise<Response> => {
    if (!isOrpcRouter(router)) {
      return c.json({ error: 'INVALID_ROUTER', message: 'Service router is not an object' }, 500);
    }

    const byOperationId = new Map<string, ProcedureAccess>();
    const byRoute = new Map<string, ProcedureAccess>();
    const spec = await openApiGenerator.generate(router, {
      filter(options) {
        inspect(options);
        const { contract, path } = options;
        const { route, meta } = contract['~orpc'];
        const access: NetScriptProcedureMeta['access'] = meta.access;
        if (access?.authentication) {
          byOperationId.set(route.operationId ?? path.join('.'), access);
          byRoute.set(routeKey(route.method ?? 'POST', route.path ?? '/' + path.join('/')), access);
        }
        return true;
      },
      info: {
        title: config.title,
        version: config.version,
        description: config.description,
      },
      servers: config.servers ?? [{ url: DEFAULT_OPENAPI_SERVER_URL }],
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
