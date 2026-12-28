/**
 * Sagas Service
 *
 * oRPC-based Sagas API service for saga management, instance tracking,
 * and SSE streaming.
 *
 * Features:
 * - oRPC type-safe API
 * - OpenAPI documentation
 * - SSE streaming for real-time saga updates
 * - OpenTelemetry tracing
 * - Durable KV-backed saga state, idempotency, and applied-key stores
 *
 * @module
 */

// Register Redis/Garnet KV adapter - must run before any getKv() call.
import '@netscript/kv/redis';

import type { PluginServiceContext } from '@netscript/plugin/sdk';
import type { RunningService } from '@netscript/service';
import type { CorsOptions, ServeOptions } from '@netscript/service';
import { assertServiceAuthPolicy, type ServiceAuthPolicy } from '@netscript/service/auth';
import { createPluginService, resolvePluginApiAuth } from '@netscript/plugin/service';
import { resolveSagaInstanceQuery } from './instance-query.ts';
import { loadSagaBackendSettings } from '../../src/runtime/saga-runner.ts';
import { startSagasStreamMirror } from '../../streams/server.ts';
import { createSagaDeliveryPublisher } from '../../src/runtime/saga-delivery.ts';
import { router } from './router.ts';
import {
  assertSagaStreamAuthorizer,
  type SagaStreamAuthorizerPort,
} from './routers/stream-access.ts';
import { registerSagas } from './init.ts';

export type { PluginServiceContext } from '@netscript/plugin/sdk';

type SagaServiceContextSettings = Readonly<{
  sagas?: { store?: { backend?: string }; projection?: { backend?: string } };
  Sagas?: { Store?: { Backend?: string }; Projection?: { Backend?: string } };
}>;
type PluginServiceBootstrap = {
  createPluginServiceContext(pluginName: string): Promise<PluginServiceContext>;
};

// A legacy host may supply only the saga backend selectors. In that case the
// project file still owns authentication. Never discard a full or invalid policy.
function sagaAuthHost(ctx: PluginServiceContext) {
  const settings = ctx.appsettings;
  if (!settings || typeof settings !== 'object' || 'NetScript' in settings) return ctx;
  const keys = Object.keys(settings);
  const storageOnly = keys.length > 0 &&
    keys.every((key) => ['Sagas', 'sagas', 'SagaStore', 'SagasStore'].includes(key));
  return storageOnly ? { env: ctx.env, projectRoot: ctx.projectRoot } : ctx;
}

/**
 * Starts the Sagas API service using host-provided infrastructure.
 *
 * @param ctx - Host-provided plugin service context
 */
export default async function createSagasService(
  ctx: PluginServiceContext,
  options: Readonly<{
    /** Request-start level; defaults to debug rather than the native middleware's info. */
    readonly requestLevel?: 'debug' | 'info';
    /** Successful-response level; defaults to debug rather than the native middleware's info. */
    readonly responseLevel?: 'debug' | 'info';
    /** Decides who reads the live event stream; without it only event metadata is sent. */
    readonly streamAuthorizer?: SagaStreamAuthorizerPort;
  }> = {},
): Promise<RunningService> {
  return await startSagasService(ctx, {
    ...options,
    auth: await resolvePluginApiAuth('sagas-api', sagaAuthHost(ctx)),
    serve: { onCleanup: ctx.dispose ? [ctx.dispose] : [], disposeDatabaseOnSignal: !ctx.dispose },
  });
}

/** Start a saga API with the host's explicit authentication and listener policy. */
export async function startSagasService(ctx: PluginServiceContext, options: {
  readonly auth: ServiceAuthPolicy;
  readonly streamAuthorizer?: SagaStreamAuthorizerPort;
  readonly serve?: ServeOptions;
  readonly cors?: CorsOptions;
  readonly requestLevel?: 'debug' | 'info';
  readonly responseLevel?: 'debug' | 'info';
}): Promise<RunningService> {
  assertServiceAuthPolicy(options?.auth);
  assertSagaStreamAuthorizer(options.streamAuthorizer);
  const portValue = options.serve?.port?.toString() ?? ctx.env.PORT ?? Deno.env.get('PORT');
  if (portValue === undefined) {
    throw new Error('Sagas API requires the host-provided PORT environment variable.');
  }
  const port = Number.parseInt(portValue, 10);
  const query = await resolveSagaInstanceQuery({
    env: {
      NETSCRIPT_SAGA_PROJECTION: ctx.env.NETSCRIPT_SAGA_PROJECTION ??
        Deno.env.get('NETSCRIPT_SAGA_PROJECTION'),
      NETSCRIPT_SAGA_STORE: ctx.env.NETSCRIPT_SAGA_STORE ?? Deno.env.get('NETSCRIPT_SAGA_STORE'),
    },
    appsettings: await loadSagaBackendSettings(
      ctx.env.NETSCRIPT_PROJECT_ROOT ?? Deno.env.get('NETSCRIPT_PROJECT_ROOT') ?? Deno.cwd(),
      serviceAppsettings(ctx),
    ),
  }, { loadDatabase: () => ctx.db.getClient() });
  const sagaDbClient = query.database;
  const sagaPublisher = createSagaDeliveryPublisher();

  const service = await createPluginService(router, {
    auth: options.auth,
    cors: options.cors,
    logger: {
      requestLevel: options.requestLevel ?? 'debug',
      responseLevel: options.responseLevel ?? 'debug',
    },
    name: 'sagas',
    version: '1.0.0',
    port,
    openApi: {
      title: 'Sagas API',
      description: 'Sagas service for workflow orchestration and management',
    },
    context: () => ({
      ...query.context,
      sagaRuntime: sagaPublisher,
      streamAuthorizer: options.streamAuthorizer,
    }),
    onShutdown: [() => sagaPublisher.stop()],
  }).serve(options.serve);

  queueMicrotask(async () => {
    try {
      await registerSagas();
      if (sagaDbClient) {
        void startSagasStreamMirror({ database: sagaDbClient })
          .catch((error) => {
            console.warn('[Sagas API] Durable stream hook skipped:', error);
          });
      }
    } catch (error) {
      console.error('[Sagas API] Failed to finish post-listen startup:', error);
    }
  });
  console.log(`[Sagas API] Running on http://localhost:${port}`);

  return service;
}

function serviceAppsettings(ctx: PluginServiceContext): SagaServiceContextSettings | undefined {
  const candidate = ctx as PluginServiceContext & {
    readonly appsettings?: SagaServiceContextSettings;
    readonly settings?: SagaServiceContextSettings;
    readonly config?: SagaServiceContextSettings;
  };
  return candidate.appsettings ?? candidate.settings ?? candidate.config;
}

async function loadSagasServiceContext(): Promise<PluginServiceContext> {
  const bootstrapModule = Deno.env.get('NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE');
  if (!bootstrapModule) {
    throw new Error(
      'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE is required to start sagas service directly.',
    );
  }

  const { createPluginServiceContext } = await import(bootstrapModule) as PluginServiceBootstrap;
  return createPluginServiceContext('sagas');
}

if (import.meta.main) {
  const ctx = await loadSagasServiceContext();
  await createSagasService(ctx);
}
