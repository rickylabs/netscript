/**
 * Typed Drizzle PostgreSQL 18 stores and W4 Realtime handler for `ns_workers`.
 *
 * Implements {@link JobStoragePort}, {@link WorkerIdempotencyPort}, and an
 * idempotent `(event.pk, lsn)` Drizzle Realtime job enqueue bridge.
 *
 * @module
 */

import { and, asc, eq, lte, or, sql } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import {
  resolveWorkerIdempotencyKey,
  type RuntimeJobStoragePort,
  type RuntimeRegistryExecutionRecord,
  type RuntimeRegistryJobDefinition,
  type WorkerIdempotencyAppliedMetadata,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyPort,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
} from '@netscript/plugin-workers-core/runtime';
import { jobDefinitions, jobExecutionHistory, workerIdempotency } from './schema.ts';

const DEFAULT_ACTIVE_TTL_MS = 15 * 60_000;
const DEFAULT_APPLIED_TTL_MS = 24 * 60 * 60_000;

/** Minimal Drizzle PostgreSQL space handle consumed by `ns_workers` stores. */
export interface WorkersPostgresSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_workers`. */
  execute<T>(
    work: (db: PostgresDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Options configuring the PostgreSQL worker idempotency store. */
export interface DrizzlePostgresWorkerIdempotencyOptions {
  /** Active claim lease TTL in milliseconds (default: 15 minutes). */
  readonly activeTtlMs?: number;
  /** Applied deduplication window in milliseconds (default: 24 hours). */
  readonly appliedTtlMs?: number;
  /** Clock provider for expiry timestamps. */
  readonly now?: () => Date;
}

/** Minimal Drizzle Realtime row event shape consumed by {@link createRealtimeWorkerEnqueueHandler}. */
export interface RealtimeWorkerRowEvent {
  /** Row operation kind (`'insert' | 'update' | 'delete'`). */
  readonly op: 'insert' | 'update' | 'delete';
  /** Deterministic primary-key identity emitted by W4 Realtime. */
  readonly pk: string;
  /** Optional post-change row projection. */
  readonly row?: Readonly<Record<string, unknown>>;
  /** Optional pre-change row projection. */
  readonly oldRow?: Readonly<Record<string, unknown>>;
}

/** Options wiring a W4 Drizzle Realtime query event stream into idempotent worker job enqueuing. */
export interface RealtimeWorkerEnqueueOptions<TEvent extends RealtimeWorkerRowEvent> {
  /** Durable PostgreSQL worker idempotency port. */
  readonly idempotency: WorkerIdempotencyPort;
  /** Target worker job identifier. */
  readonly jobId: string;
  /** Applied deduplication TTL in milliseconds. */
  readonly ttlMs?: number;
  /** Side-effect callback that enqueues the worker job once per `(event.pk, lsn)`. */
  readonly enqueue: (event: TEvent, lsn: string, idempotencyKey: string) => Promise<void>;
}

/** Result returned by one invocation of a Realtime worker enqueue handler. */
export interface RealtimeWorkerEnqueueResult {
  /** Whether the downstream `enqueue` callback executed for this delivery. */
  readonly enqueued: boolean;
  /** Whether this `(event.pk, lsn)` delivery was deduplicated as already applied/claimed. */
  readonly deduplicated: boolean;
  /** Namespaced idempotency key checked in `ns_workers.worker_idempotency`. */
  readonly key: string;
}

/** Handler function directly attachable to W4 `defineRealtimeQueries` event subscriptions. */
export type RealtimeWorkerEnqueueHandler<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
> = (event: TEvent, lsn: string) => Promise<RealtimeWorkerEnqueueResult>;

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
): RuntimeJobStoragePort {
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

/** Create a typed Drizzle PostgreSQL 18 `WorkerIdempotencyPort` backed by `ns_workers.worker_idempotency`. */
export function createDrizzlePostgresWorkerIdempotency(
  space: WorkersPostgresSpaceHandle,
  options: DrizzlePostgresWorkerIdempotencyOptions = {},
): WorkerIdempotencyPort {
  const activeTtlMs = options.activeTtlMs ?? DEFAULT_ACTIVE_TTL_MS;
  const appliedTtlMs = options.appliedTtlMs ?? DEFAULT_APPLIED_TTL_MS;
  const nowFn = options.now ?? (() => new Date());
  const recoveryScope = {};

  return {
    recoveryScope,

    async claim(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim> {
      const resolved = await resolveWorkerIdempotencyKey(input);
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeTtlMs);
      const token = crypto.randomUUID();

      return await space.execute(async (drizzleDb) => {
        if (input.messageId) {
          const settled = await drizzleDb
            .select()
            .from(workerIdempotency)
            .where(eq(workerIdempotency.settledMessageId, input.messageId))
            .limit(1);
          if (settled[0]) {
            return {
              claimed: false,
              key: resolved.key,
              source: resolved.source,
              alreadyApplied: true,
              receiptSettled: true,
              ...(settled[0].executionId
                ? { appliedExecutionId: String(settled[0].executionId) }
                : {}),
            };
          }
        }

        const inserted = await drizzleDb
          .insert(workerIdempotency)
          .values({
            key: resolved.key,
            state: 'claimed',
            ownerToken: token,
            concept: input.concept,
            targetId: input.targetId,
            messageId: input.messageId ?? null,
            pendingCompletion: false,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: workerIdempotency.key,
            set: {
              state: 'claimed',
              ownerToken: token,
              concept: input.concept,
              targetId: input.targetId,
              messageId: input.messageId ?? null,
              expiresAt,
              updatedAt: now,
            },
            setWhere: and(
              sql`${workerIdempotency.state} <> 'quarantined'`,
              eq(workerIdempotency.pendingCompletion, false),
              lte(workerIdempotency.expiresAt, now),
            ),
          })
          .returning({ key: workerIdempotency.key });

        if (inserted.length === 1) {
          return {
            claimed: true,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
            token,
          };
        }

        const existingRows = await drizzleDb
          .select()
          .from(workerIdempotency)
          .where(eq(workerIdempotency.key, resolved.key))
          .limit(1);
        const existing = existingRows[0];
        if (!existing) {
          return {
            claimed: false,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
          };
        }
        if (existing.state === 'quarantined') {
          return {
            claimed: false,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
            quarantined: true,
            quarantine: existing.quarantineRecord as WorkerIdempotencyQuarantineRecord,
          };
        }
        const alreadyApplied = existing.state === 'applied' || Boolean(existing.pendingCompletion);
        return {
          claimed: false,
          key: resolved.key,
          source: resolved.source,
          alreadyApplied,
          ...(existing.executionId ? { appliedExecutionId: String(existing.executionId) } : {}),
          ...(existing.appliedMetadata
            ? { appliedMetadata: existing.appliedMetadata as WorkerIdempotencyAppliedMetadata }
            : {}),
          ...(existing.messageId ? { appliedMessageId: String(existing.messageId) } : {}),
          ...(existing.pendingCompletion && existing.state !== 'applied'
            ? { pendingCompletionOnly: true }
            : {}),
        };
      });
    },

    async markApplied(
      key: string,
      ttlMs: number = appliedTtlMs,
      token?: string,
      metadata?: WorkerIdempotencyAppliedMetadata,
    ): Promise<void> {
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + ttlMs);
      await space.execute(async (drizzleDb) => {
        const whereClause = token !== undefined
          ? and(eq(workerIdempotency.key, key), eq(workerIdempotency.ownerToken, token))
          : eq(workerIdempotency.key, key);
        await drizzleDb
          .update(workerIdempotency)
          .set({
            state: 'applied',
            executionId: metadata?.executionId ?? null,
            appliedMetadata: metadata ? serializeJson(metadata) : null,
            pendingCompletion: metadata?.executionId !== undefined,
            expiresAt,
            updatedAt: now,
          })
          .where(whereClause);
      });
    },

    async release(key: string, token?: string): Promise<void> {
      await space.execute(async (drizzleDb) => {
        const whereClause = token !== undefined
          ? and(
            eq(workerIdempotency.key, key),
            eq(workerIdempotency.state, 'claimed'),
            eq(workerIdempotency.ownerToken, token),
          )
          : and(eq(workerIdempotency.key, key), eq(workerIdempotency.state, 'claimed'));
        await drizzleDb.delete(workerIdempotency).where(whereClause);
      });
    },

    async quarantine(
      record: WorkerIdempotencyQuarantineRecord,
    ): Promise<WorkerIdempotencyQuarantineResult> {
      const now = nowFn();
      return await space.execute(async (drizzleDb) => {
        const existing = await drizzleDb
          .select()
          .from(workerIdempotency)
          .where(eq(workerIdempotency.key, record.key))
          .limit(1);
        if (existing[0]?.state === 'applied') {
          return {
            status: 'already_applied' as const,
            ...(existing[0].executionId
              ? { appliedExecutionId: String(existing[0].executionId) }
              : {}),
            ...(existing[0].appliedMetadata
              ? { appliedMetadata: existing[0].appliedMetadata as WorkerIdempotencyAppliedMetadata }
              : {}),
          };
        }
        await drizzleDb
          .insert(workerIdempotency)
          .values({
            key: record.key,
            state: 'quarantined',
            ownerToken: record.token ?? null,
            concept: record.concept,
            targetId: record.targetId,
            executionId: record.executionId ?? null,
            messageId: record.messageId ?? null,
            quarantineRecord: serializeJson(record),
            pendingCompletion: false,
            expiresAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: workerIdempotency.key,
            set: {
              state: 'quarantined',
              quarantineRecord: serializeJson(record),
              expiresAt: null,
              updatedAt: now,
            },
          });
        return { status: 'quarantined' as const, record };
      });
    },

    async getQuarantined(key: string): Promise<WorkerIdempotencyQuarantineRecord | null> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ quarantineRecord: workerIdempotency.quarantineRecord })
          .from(workerIdempotency)
          .where(and(eq(workerIdempotency.key, key), eq(workerIdempotency.state, 'quarantined')))
          .limit(1)
      );
      return rows[0]?.quarantineRecord
        ? (rows[0].quarantineRecord as WorkerIdempotencyQuarantineRecord)
        : null;
    },

    async inspect(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim | null> {
      const resolved = await resolveWorkerIdempotencyKey(input);
      const now = nowFn();
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select()
          .from(workerIdempotency)
          .where(
            or(
              eq(workerIdempotency.key, resolved.key),
              ...(input.messageId ? [eq(workerIdempotency.settledMessageId, input.messageId)] : []),
            ),
          )
          .limit(1)
      );
      const row = rows[0];
      if (!row) return null;
      if (row.state === 'quarantined') {
        return {
          claimed: false,
          key: resolved.key,
          source: resolved.source,
          alreadyApplied: false,
          quarantined: true,
          quarantine: row.quarantineRecord as WorkerIdempotencyQuarantineRecord,
        };
      }
      const expired = row.expiresAt instanceof Date && row.expiresAt.getTime() <= now.getTime();
      if (expired && !row.pendingCompletion && !row.settledMessageId) return null;
      return {
        claimed: false,
        key: resolved.key,
        source: resolved.source,
        alreadyApplied: row.state === 'applied' || Boolean(row.pendingCompletion) ||
          Boolean(row.settledMessageId),
        ...(row.settledMessageId ? { receiptSettled: true } : {}),
        ...(row.executionId ? { appliedExecutionId: String(row.executionId) } : {}),
      };
    },

    async clearPendingCompletion(
      key: string,
      _executionId?: string,
      clearOptions?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
    ): Promise<void> {
      const now = nowFn();
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(workerIdempotency)
          .set({
            pendingCompletion: false,
            ...(clearOptions?.recordSettledReceipt && clearOptions.settledMessageId
              ? { settledMessageId: clearOptions.settledMessageId }
              : {}),
            updatedAt: now,
          })
          .where(eq(workerIdempotency.key, key));
      });
    },
  };
}

/**
 * Create a W4 Drizzle Realtime worker enqueue handler keyed idempotently on `(event.pk, lsn)`.
 *
 * Reconnect replays sharing the same `(event.pk, lsn)` are deduplicated via
 * `ns_workers.worker_idempotency` without re-invoking `enqueue`.
 */
export function createRealtimeWorkerEnqueueHandler<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
>(
  options: RealtimeWorkerEnqueueOptions<TEvent>,
): RealtimeWorkerEnqueueHandler<TEvent> {
  return async (event: TEvent, lsn: string): Promise<RealtimeWorkerEnqueueResult> => {
    const idempotencyKey = `${event.pk}:${lsn}`;
    const claim = await options.idempotency.claim({
      concept: 'job',
      targetId: options.jobId,
      idempotencyKey,
      payload: { op: event.op, pk: event.pk, lsn },
    });
    if (!claim.claimed) {
      return { enqueued: false, deduplicated: true, key: claim.key };
    }
    try {
      await options.enqueue(event, lsn, claim.key);
      await options.idempotency.markApplied(claim.key, options.ttlMs, claim.token);
      return { enqueued: true, deduplicated: false, key: claim.key };
    } catch (error) {
      await options.idempotency.release(claim.key, claim.token);
      throw error;
    }
  };
}
