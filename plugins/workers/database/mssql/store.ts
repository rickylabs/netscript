/**
 * Typed Drizzle SQL Server 2022+ job storage and idempotency stores for `ns_workers`.
 *
 * @module
 */

import { asc, eq, sql } from 'drizzle-orm';
import type { NodeMsSqlDatabase } from 'drizzle-orm/node-mssql';
import type {
  RuntimeJobStoragePort,
  RuntimeRegistryExecutionRecord,
  RuntimeRegistryJobDefinition,
} from '@netscript/plugin-workers-core/runtime';
import { parseJson, serializeJsonString } from './idempotency-settlement.ts';
import { jobDefinitions, jobExecutionHistory } from './schema.ts';

export {
  createDrizzleMssqlWorkerIdempotency,
  type DrizzleMssqlWorkerIdempotency,
  type DrizzleMssqlWorkerIdempotencyOptions,
} from './idempotency-store.ts';

/** Typed Drizzle SQL Server job storage adapter implementing {@link RuntimeJobStoragePort}. */
export interface DrizzleMssqlJobStorage extends RuntimeJobStoragePort {
  /** Find job definitions tagged with `tag` using SQL Server `OPENJSON`. */
  findJobsByTag(tag: string): Promise<readonly RuntimeRegistryJobDefinition[]>;
}

/** Minimal Drizzle SQL Server space handle consumed by `ns_workers` stores. */
export interface WorkersMssqlSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_workers`. */
  execute<T>(
    work: (db: NodeMsSqlDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

function mapJobRow(row: Record<string, unknown>): RuntimeRegistryJobDefinition {
  const tags = parseJson(row.tags);
  const hosts = parseJson(row.allowedImportHosts);
  const wrapperConfig = parseJson(row.wrapperConfig);
  const permissions = parseJson(row.permissions);
  const metadata = parseJson(row.metadata);
  const retention = parseJson(row.retention);
  const signature = parseJson(row.signature);
  return {
    id: String(row.id),
    name: String(row.name),
    ...(row.description != null ? { description: String(row.description) } : {}),
    topic: String(row.topic ?? 'default'),
    source: String(row.source ?? 'database') as RuntimeRegistryJobDefinition['source'],
    ...(row.pluginId != null ? { pluginId: String(row.pluginId) } : {}),
    executionType: String(row.executionType ?? 'deno'),
    ...(row.entrypoint != null ? { entrypoint: String(row.entrypoint) } : {}),
    ...(row.sourceUrl != null ? { sourceUrl: String(row.sourceUrl) } : {}),
    ...(row.importMapUrl != null ? { importMapUrl: String(row.importMapUrl) } : {}),
    ...(Array.isArray(hosts) ? { allowedImportHosts: hosts.map(String) } : {}),
    ...(row.wrapperType != null ? { wrapperType: String(row.wrapperType) } : {}),
    ...(wrapperConfig && typeof wrapperConfig === 'object'
      ? { wrapperConfig: wrapperConfig as Record<string, unknown> }
      : {}),
    ...(row.schedule != null ? { schedule: String(row.schedule) } : {}),
    timezone: String(row.timezone ?? 'UTC'),
    timeout: Number(row.timeout ?? 300_000),
    maxRetries: Number(row.maxRetries ?? 3),
    retryDelay: Number(row.retryDelay ?? 1000),
    priority: Number(row.priority ?? 50),
    maxConcurrency: Number(row.maxConcurrency ?? 1),
    persist: Boolean(row.persist ?? true),
    enabled: Boolean(row.enabled ?? true),
    ...(permissions && typeof permissions === 'object'
      ? { permissions: permissions as RuntimeRegistryJobDefinition['permissions'] }
      : {}),
    tags: Array.isArray(tags) ? tags.map(String) : [],
    ...(metadata && typeof metadata === 'object'
      ? { metadata: metadata as Record<string, unknown> }
      : {}),
    ...(retention && typeof retention === 'object'
      ? { retention: retention as Record<string, unknown> }
      : {}),
    ...(signature && typeof signature === 'object'
      ? { signature: signature as Record<string, unknown> }
      : {}),
  };
}

/** Create a typed Drizzle SQL Server `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzleMssqlJobStorage(
  space: WorkersMssqlSpaceHandle,
): DrizzleMssqlJobStorage {
  return {
    id: 'drizzle-mssql-job-storage',

    async saveJob(job: RuntimeRegistryJobDefinition): Promise<void> {
      const now = new Date();
      const hostsJson = job.allowedImportHosts ? serializeJsonString(job.allowedImportHosts) : null;
      const wrapperJson = job.wrapperConfig ? serializeJsonString(job.wrapperConfig) : null;
      const permsJson = job.permissions ? serializeJsonString(job.permissions) : null;
      const tagsJson = serializeJsonString([...(job.tags ?? [])]);
      const metaJson = job.metadata ? serializeJsonString(job.metadata) : null;
      const retentionJson = job.retention ? serializeJsonString(job.retention) : null;
      const sigJson = job.signature ? serializeJsonString(job.signature) : null;

      await space.execute(async (drizzleDb) => {
        await drizzleDb.execute(sql`
          MERGE [ns_workers].[job_definitions] WITH (HOLDLOCK) AS t
          USING (SELECT ${job.id} AS [id]) AS s
          ON t.[id] = s.[id]
          WHEN MATCHED THEN UPDATE SET
            [name] = ${job.name}, [description] = ${job.description ?? null},
            [topic] = ${job.topic ?? 'default'}, [source] = ${job.source ?? 'database'},
            [plugin_id] = ${job.pluginId ?? null}, [execution_type] = ${
          job.executionType ?? 'deno'
        },
            [entrypoint] = ${job.entrypoint ?? null}, [source_url] = ${job.sourceUrl ?? null},
            [import_map_url] = ${job.importMapUrl ?? null}, [allowed_import_hosts] = ${hostsJson},
            [wrapper_type] = ${job.wrapperType ?? null}, [wrapper_config] = ${wrapperJson},
            [schedule] = ${job.schedule ?? null}, [timezone] = ${job.timezone ?? 'UTC'},
            [timeout] = ${job.timeout ?? 300_000}, [max_retries] = ${job.maxRetries ?? 3},
            [retry_delay] = ${job.retryDelay ?? 1000}, [priority] = ${job.priority ?? 50},
            [max_concurrency] = ${job.maxConcurrency ?? 1}, [persist] = ${job.persist ?? true},
            [enabled] = ${job.enabled ?? true}, [permissions] = ${permsJson}, [tags] = ${tagsJson},
            [metadata] = ${metaJson}, [retention] = ${retentionJson}, [signature] = ${sigJson},
            [updated_at] = ${now}
          WHEN NOT MATCHED THEN INSERT (
            [id], [name], [description], [topic], [source], [plugin_id], [execution_type],
            [entrypoint], [source_url], [import_map_url], [allowed_import_hosts], [wrapper_type],
            [wrapper_config], [schedule], [timezone], [timeout], [max_retries], [retry_delay],
            [priority], [max_concurrency], [persist], [enabled], [permissions], [tags],
            [metadata], [retention], [signature], [created_at], [updated_at]
          ) VALUES (
            ${job.id}, ${job.name}, ${job.description ?? null}, ${job.topic ?? 'default'},
            ${job.source ?? 'database'}, ${job.pluginId ?? null}, ${job.executionType ?? 'deno'},
            ${job.entrypoint ?? null}, ${job.sourceUrl ?? null}, ${job.importMapUrl ?? null},
            ${hostsJson}, ${job.wrapperType ?? null}, ${wrapperJson}, ${job.schedule ?? null},
            ${job.timezone ?? 'UTC'}, ${job.timeout ?? 300_000}, ${job.maxRetries ?? 3},
            ${job.retryDelay ?? 1000}, ${job.priority ?? 50}, ${job.maxConcurrency ?? 1},
            ${job.persist ?? true}, ${job.enabled ?? true}, ${permsJson}, ${tagsJson},
            ${metaJson}, ${retentionJson}, ${sigJson}, ${now}, ${now}
          );
        `);
      });
    },

    async findJob(jobId: string): Promise<RuntimeRegistryJobDefinition | undefined> {
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb.select().from(jobDefinitions).where(eq(jobDefinitions.id, jobId))
      );
      return rows[0] ? mapJobRow(rows[0]) : undefined;
    },

    async listJobs(topic?: string): Promise<readonly RuntimeRegistryJobDefinition[]> {
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb
          .select()
          .from(jobDefinitions)
          .where(topic !== undefined ? eq(jobDefinitions.topic, topic) : undefined)
          .orderBy(asc(jobDefinitions.id))
      );
      return Object.freeze(rows.map(mapJobRow));
    },

    async findJobsByTag(tag: string): Promise<readonly RuntimeRegistryJobDefinition[]> {
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb
          .select()
          .from(jobDefinitions)
          .where(
            sql`EXISTS (SELECT 1 FROM OPENJSON(${jobDefinitions.tags}) WHERE [value] = ${tag})`,
          )
          .orderBy(asc(jobDefinitions.id))
      );
      return Object.freeze(rows.map(mapJobRow));
    },

    async saveExecution(record: RuntimeRegistryExecutionRecord): Promise<void> {
      const resultJson = record.result ? serializeJsonString(record.result) : null;
      const recordJson = serializeJsonString(record);
      const triggeredAt = new Date(record.triggeredAt);
      const startedAt = record.startedAt ? new Date(record.startedAt) : null;
      const completedAt = record.completedAt ? new Date(record.completedAt) : null;
      await space.execute(async (drizzleDb) => {
        await drizzleDb.execute(sql`
          MERGE [ns_workers].[job_execution_history] WITH (HOLDLOCK) AS t
          USING (SELECT ${record.id} AS [id]) AS s
          ON t.[id] = s.[id]
          WHEN MATCHED THEN UPDATE SET
            [status] = ${record.status}, [started_at] = ${startedAt}, [completed_at] = ${completedAt},
            [exit_code] = ${record.exitCode}, [duration] = ${record.duration}, [error] = ${record.error},
            [result] = ${resultJson}, [record] = ${recordJson}
          WHEN NOT MATCHED THEN INSERT (
            [id], [job_id], [topic], [concept], [status], [triggered_by], [triggered_at],
            [started_at], [completed_at], [exit_code], [duration], [error], [result], [record]
          ) VALUES (
            ${record.id}, ${record.jobId}, ${record.topic}, ${record.concept}, ${record.status},
            ${record.triggeredBy}, ${triggeredAt}, ${startedAt}, ${completedAt},
            ${record.exitCode}, ${record.duration}, ${record.error}, ${resultJson}, ${recordJson}
          );
        `);
      });
    },

    async findExecution(executionId: string): Promise<RuntimeRegistryExecutionRecord | undefined> {
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb
          .select({ record: jobExecutionHistory.record })
          .from(jobExecutionHistory)
          .where(eq(jobExecutionHistory.id, executionId))
      );
      return rows[0] ? (parseJson(rows[0].record) as RuntimeRegistryExecutionRecord) : undefined;
    },
  };
}
