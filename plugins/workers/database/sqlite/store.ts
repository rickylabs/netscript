/**
 * Typed Drizzle SQLite and Turso job storage and idempotency stores for `ns_workers`.
 *
 * @module
 */

import { asc, eq, sql } from 'drizzle-orm';
import type { SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import type {
  RuntimeJobStoragePort,
  RuntimeRegistryExecutionRecord,
  RuntimeRegistryJobDefinition,
} from '@netscript/plugin-workers-core/runtime';
import { parseJson, serializeJson } from './idempotency-settlement.ts';
import { jobDefinitions, jobExecutionHistory } from './schema.ts';

export {
  createDrizzleSqliteWorkerIdempotency,
  type DrizzleSqliteWorkerIdempotency,
  type DrizzleSqliteWorkerIdempotencyOptions,
} from './idempotency-store.ts';

/** Typed Drizzle SQLite/Turso job storage adapter implementing {@link RuntimeJobStoragePort}. */
export interface DrizzleSqliteJobStorage extends RuntimeJobStoragePort {
  /** Find job definitions tagged with `tag` using SQLite/Turso `json_each`. */
  findJobsByTag(tag: string): Promise<readonly RuntimeRegistryJobDefinition[]>;
}

/** Minimal Drizzle SQLite or Turso space handle consumed by `ns_workers` stores. */
export interface WorkersSqliteSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_workers`. */
  execute<T>(
    work: (db: SqliteRemoteDatabase) => Promise<T>,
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

/** Create a typed Drizzle SQLite or Turso `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzleSqliteJobStorage(
  space: WorkersSqliteSpaceHandle,
): DrizzleSqliteJobStorage {
  return {
    id: 'drizzle-sqlite-job-storage',

    async saveJob(job: RuntimeRegistryJobDefinition): Promise<void> {
      const now = new Date();
      const row = {
        id: job.id,
        name: job.name,
        description: job.description ?? null,
        topic: job.topic ?? 'default',
        source: job.source ?? 'database',
        pluginId: job.pluginId ?? null,
        executionType: job.executionType ?? 'deno',
        entrypoint: job.entrypoint ?? null,
        sourceUrl: job.sourceUrl ?? null,
        importMapUrl: job.importMapUrl ?? null,
        allowedImportHosts: job.allowedImportHosts ? serializeJson(job.allowedImportHosts) : null,
        wrapperType: job.wrapperType ?? null,
        wrapperConfig: job.wrapperConfig ? serializeJson(job.wrapperConfig) : null,
        schedule: job.schedule ?? null,
        timezone: job.timezone ?? 'UTC',
        timeout: job.timeout ?? 300_000,
        maxRetries: job.maxRetries ?? 3,
        retryDelay: job.retryDelay ?? 1000,
        priority: job.priority ?? 50,
        maxConcurrency: job.maxConcurrency ?? 1,
        persist: job.persist ?? true,
        enabled: job.enabled ?? true,
        permissions: job.permissions ? serializeJson(job.permissions) : null,
        tags: [...(job.tags ?? [])],
        metadata: job.metadata ? serializeJson(job.metadata) : null,
        retention: job.retention ? serializeJson(job.retention) : null,
        signature: job.signature ? serializeJson(job.signature) : null,
        createdAt: now,
        updatedAt: now,
      };
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .insert(jobDefinitions)
          .values(row)
          .onConflictDoUpdate({
            target: jobDefinitions.id,
            set: {
              ...row,
              createdAt: undefined,
            },
          });
      });
    },

    async findJob(jobId: string): Promise<RuntimeRegistryJobDefinition | undefined> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb.select().from(jobDefinitions).where(eq(jobDefinitions.id, jobId))
      );
      return rows[0] ? mapJobRow(rows[0]) : undefined;
    },

    async listJobs(topic?: string): Promise<readonly RuntimeRegistryJobDefinition[]> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select()
          .from(jobDefinitions)
          .where(topic !== undefined ? eq(jobDefinitions.topic, topic) : undefined)
          .orderBy(asc(jobDefinitions.id))
      );
      return Object.freeze(rows.map(mapJobRow));
    },

    async findJobsByTag(tag: string): Promise<readonly RuntimeRegistryJobDefinition[]> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select()
          .from(jobDefinitions)
          .where(sql`EXISTS (SELECT 1 FROM json_each(${jobDefinitions.tags}) WHERE value = ${tag})`)
          .orderBy(asc(jobDefinitions.id))
      );
      return Object.freeze(rows.map(mapJobRow));
    },

    async saveExecution(record: RuntimeRegistryExecutionRecord): Promise<void> {
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .insert(jobExecutionHistory)
          .values({
            id: record.id,
            jobId: record.jobId,
            topic: record.topic,
            concept: record.concept,
            status: record.status,
            triggeredBy: record.triggeredBy,
            triggeredAt: new Date(record.triggeredAt),
            startedAt: record.startedAt ? new Date(record.startedAt) : null,
            completedAt: record.completedAt ? new Date(record.completedAt) : null,
            exitCode: record.exitCode,
            duration: record.duration,
            error: record.error,
            result: record.result ? serializeJson(record.result) : null,
            record: serializeJson(record),
          })
          .onConflictDoUpdate({
            target: jobExecutionHistory.id,
            set: {
              status: record.status,
              startedAt: record.startedAt ? new Date(record.startedAt) : null,
              completedAt: record.completedAt ? new Date(record.completedAt) : null,
              exitCode: record.exitCode,
              duration: record.duration,
              error: record.error,
              result: record.result ? serializeJson(record.result) : null,
              record: serializeJson(record),
            },
          });
      });
    },

    async findExecution(executionId: string): Promise<RuntimeRegistryExecutionRecord | undefined> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ record: jobExecutionHistory.record })
          .from(jobExecutionHistory)
          .where(eq(jobExecutionHistory.id, executionId))
      );
      return rows[0] ? (parseJson(rows[0].record) as RuntimeRegistryExecutionRecord) : undefined;
    },
  };
}
