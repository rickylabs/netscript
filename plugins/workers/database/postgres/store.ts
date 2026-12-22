/**
 * Typed Drizzle PostgreSQL 18 stores and Drizzle Realtime handler for `ns_workers`.
 *
 * Implements {@link JobStoragePort}, {@link WorkerIdempotencyPort}, and an
 * idempotent `(event.pk, lsn)` Drizzle Realtime job enqueue bridge.
 *
 * @module
 */

import { asc, eq } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import type {
  RuntimeJobStoragePort,
  RuntimeRegistryExecutionRecord,
  RuntimeRegistryJobDefinition,
} from '@netscript/plugin-workers-core/runtime';
import { jobDefinitions, jobExecutionHistory } from './schema.ts';

export {
  createDrizzlePostgresWorkerIdempotency,
  createRealtimeWorkerEnqueueHandler,
  type DrizzlePostgresWorkerIdempotency,
  type DrizzlePostgresWorkerIdempotencyOptions,
  type RealtimeWorkerEnqueueHandler,
  type RealtimeWorkerEnqueueOptions,
  type RealtimeWorkerEnqueueResult,
  type RealtimeWorkerRowEvent,
} from './idempotency-store.ts';

/** Typed Drizzle PostgreSQL 18 job storage adapter implementing {@link RuntimeJobStoragePort}. */
export interface DrizzlePostgresJobStorage extends RuntimeJobStoragePort {}

/** Minimal Drizzle PostgreSQL space handle consumed by `ns_workers` stores. */
export interface WorkersPostgresSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_workers`. */
  execute<T>(
    work: (db: PostgresDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

function mapJobRow(row: Record<string, unknown>): RuntimeRegistryJobDefinition {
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
    ...(Array.isArray(row.allowedImportHosts)
      ? { allowedImportHosts: row.allowedImportHosts.map(String) }
      : {}),
    ...(row.wrapperType != null ? { wrapperType: String(row.wrapperType) } : {}),
    ...(row.wrapperConfig && typeof row.wrapperConfig === 'object'
      ? { wrapperConfig: row.wrapperConfig as Record<string, unknown> }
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
    ...(row.permissions && typeof row.permissions === 'object'
      ? { permissions: row.permissions as RuntimeRegistryJobDefinition['permissions'] }
      : {}),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    ...(row.metadata && typeof row.metadata === 'object'
      ? { metadata: row.metadata as Record<string, unknown> }
      : {}),
    ...(row.retention && typeof row.retention === 'object'
      ? { retention: row.retention as Record<string, unknown> }
      : {}),
    ...(row.signature && typeof row.signature === 'object'
      ? { signature: row.signature as Record<string, unknown> }
      : {}),
  };
}

/** Create a typed Drizzle PostgreSQL 18 `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzlePostgresJobStorage(
  space: WorkersPostgresSpaceHandle,
): DrizzlePostgresJobStorage {
  return {
    id: 'drizzle-postgres-job-storage',

    async saveJob(job: RuntimeRegistryJobDefinition): Promise<void> {
      const now = new Date();
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .insert(jobDefinitions)
          .values({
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
            allowedImportHosts: job.allowedImportHosts
              ? serializeJson(job.allowedImportHosts)
              : null,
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
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: jobDefinitions.id,
            set: {
              name: job.name,
              description: job.description ?? null,
              topic: job.topic ?? 'default',
              source: job.source ?? 'database',
              pluginId: job.pluginId ?? null,
              executionType: job.executionType ?? 'deno',
              entrypoint: job.entrypoint ?? null,
              sourceUrl: job.sourceUrl ?? null,
              importMapUrl: job.importMapUrl ?? null,
              allowedImportHosts: job.allowedImportHosts
                ? serializeJson(job.allowedImportHosts)
                : null,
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
              updatedAt: now,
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
      return rows[0] ? (rows[0].record as RuntimeRegistryExecutionRecord) : undefined;
    },
  };
}
