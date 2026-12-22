/**
 * @module @netscript/plugin-workers
 *
 * Plugin manifest for NetScript background workers.
 *
 * @example Load the plugin manifest
 * ```ts
 * import { workersPlugin } from "@netscript/plugin-workers";
 *
 * console.log(workersPlugin.name);
 * ```
 */

import { definePlugin, type PluginManifest } from '@netscript/plugin';
import type { StreamTopicContribution } from '@netscript/plugin';
import { PLUGIN_PACKAGE_VERSION } from '../package-metadata.generated.ts';
import {
  PublicJobDefinitionSchema,
  PublicTaskDefinitionSchema,
  PublicWorkflowDefinitionSchema,
} from '@netscript/plugin-workers-core/schemas';
import { defineStreamTopic, streamsPlugin } from '@netscript/plugin-streams';
import type { StreamTopicDefinition } from '@netscript/plugin-streams';
import type { StandardSchemaV1 } from '@standard-schema/spec';

const WORKERS_SERVICE_PERMISSIONS = [
  '--unstable-kv',
  '--allow-net',
  '--allow-env',
  '--allow-read',
  '--allow-write',
  '--allow-run',
] as const;

type WorkerTopicPayload =
  | NonNullable<typeof PublicJobDefinitionSchema['~standard']['types']>['output']
  | NonNullable<typeof PublicTaskDefinitionSchema['~standard']['types']>['output']
  | NonNullable<typeof PublicWorkflowDefinitionSchema['~standard']['types']>['output'];

type WorkerTopicSchema = StandardSchemaV1<WorkerTopicPayload, WorkerTopicPayload>;

function toTopicContribution(
  topic: StreamTopicDefinition<WorkerTopicPayload>,
): StreamTopicContribution {
  return {
    name: topic.name,
    subject: topic.name,
  };
}

/** Plugin package version, single-sourced from the package `deno.json`. */
const VERSION: string = PLUGIN_PACKAGE_VERSION;

const workersManifest = definePlugin('@netscript/plugin-workers', VERSION)
  .withDisplayName('Background Workers')
  .withType('background-processor')
  .withDescription('Background job scheduling and execution for NetScript applications.')
  .withAuthor('NetScript Team')
  .withLicense('Apache-2.0')
  .withTags(['jobs', 'scheduler', 'worker', 'background', 'cron', 'tasks'])
  .withPermissions(WORKERS_SERVICE_PERMISSIONS)
  .withDependencies({ streams: streamsPlugin })
  .withService({
    name: 'workers-api',
    entrypoint: './services/src/main.ts',
  })
  .withBackgroundProcessor({
    name: 'workers-combined',
    entrypoint: './bin/combined.ts',
    concurrency: 2,
  })
  .withBackgroundProcessor({
    name: 'workers-worker',
    entrypoint: './bin/worker.ts',
    concurrency: 2,
  })
  .withBackgroundProcessor({
    name: 'workers-scheduler',
    entrypoint: './bin/scheduler.ts',
  })
  .withStreamTopics(() => [
    toTopicContribution(
      defineStreamTopic<WorkerTopicPayload>(
        'workers.jobs',
        PublicJobDefinitionSchema as WorkerTopicSchema,
      ),
    ),
    toTopicContribution(
      defineStreamTopic<WorkerTopicPayload>(
        'workers.tasks',
        PublicTaskDefinitionSchema as WorkerTopicSchema,
      ),
    ),
    toTopicContribution(
      defineStreamTopic<WorkerTopicPayload>(
        'workers.workflows',
        PublicWorkflowDefinitionSchema as WorkerTopicSchema,
      ),
    ),
  ])
  .withDbSchemas([{ path: './database/workers.prisma', engine: 'postgres' }])
  .withDatabaseSpaces([{
    id: 'ns_workers',
    dialect: 'postgres',
    module: '@netscript/plugin-workers/database/postgres',
    export: 'nsWorkersSpace',
    dialectModules: {
      postgres: {
        module: '@netscript/plugin-workers/database/postgres',
        export: 'nsWorkersSpace',
        requires: ['skipLocked'],
      },
      mysql: {
        module: '@netscript/plugin-workers/database/mysql',
        export: 'nsWorkersSpace',
        requires: ['skipLocked'],
      },
      mssql: {
        module: '@netscript/plugin-workers/database/mssql',
        export: 'nsWorkersSpace',
        requires: ['skipLocked'],
      },
      sqlite: {
        module: '@netscript/plugin-workers/database/sqlite',
        export: 'nsWorkersSpace',
        requires: [],
      },
      turso: {
        module: '@netscript/plugin-workers/database/sqlite',
        export: 'nsWorkersTursoSpace',
        requires: [],
      },
    },
    requires: ['skipLocked'],
  }])
  .withContractVersions([{ version: 'v1', loader: './contracts/v1/mod.ts' }])
  .withRuntimeConfigTopics([{ name: 'workers', schemaPath: './runtime/workers.schema.json' }])
  .withE2e([{
    name: 'workers-health',
    command: 'deno task workers:e2e',
  }])
  .withAspire('./src/aspire/mod.ts')
  .withDoctor('./src/adapter/plugin.ts')
  .withHooks({
    setup: (ctx): void => {
      ctx.logger.info('Workers plugin loaded', {
        pluginRoot: ctx.pluginRoot ?? '',
        projectRoot: ctx.projectRoot,
        isDev: ctx.isDev ?? false,
      });
    },
    beforeGenerate: (ctx): void => {
      ctx.logger.info('Workers plugin beforeGenerate hook');
    },
    afterGenerate: (ctx): void => {
      ctx.logger.info('Workers plugin afterGenerate hook');
    },
    teardown: (ctx): void => {
      ctx.logger.info('Workers plugin unloaded');
    },
  })
  .withMetadata({
    repository: 'https://github.com/rickylabs/netscript-start',
    documentation: 'https://netscript.dev/plugins/workers',
    features: [
      'Cron-based job scheduling',
      'Multi-runtime task execution',
      'Real-time stream updates',
      'Extensible workflow support',
      'REST API for job management',
      'Distributed tracing support',
      'Plugin job registration',
    ],
    requirements: {
      deno: '>=2.0.0',
      netscript: '>=1.0.0',
    },
  })
  .build();

/** Plugin manifest for NetScript background workers. */
export const workersPlugin: PluginManifest = workersManifest;
