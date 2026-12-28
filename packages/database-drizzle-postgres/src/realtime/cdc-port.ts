import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import type { DbCdcPort } from '@netscript/database/ports';
import type {
  CdcCommit,
  CdcDeliveryHandlers,
  CdcRunnerHandle,
  CdcSubscriptionSpec,
} from '@netscript/database/ports/operations';
import { replicate, SlotInvalidatedError } from 'drizzle-orm/postgres/cdc';
import type { ReplicationEvent, TransactionBatch } from 'drizzle-orm/postgres/client/replication';
import { mapPostgresError } from '../domain/errors.ts';
import { targetIdentifier } from '../domain/identifiers.ts';
import { dropIncompleteBackfillSlot, runExportedSnapshotBackfill } from './cdc-snapshot.ts';
import {
  projectRowChange,
  verifyCdcPrerequisites,
  verifyRelationReplicaIdentity,
} from './projection.ts';
import { parsePgLsn } from './standard-schema.ts';
import type { CdcStreamProjection, PostgresCdcPortOptions } from './types.ts';

function parseAfterCheckpoint(
  after: string | undefined,
): Readonly<{ readonly generationId?: string; readonly lsn: string }> | null {
  if (!after || !after.trim()) return null;
  const trimmed = after.trim();
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > 0) {
    const lsnPart = trimmed.slice(lastColon + 1);
    parsePgLsn(lsnPart);
    return { generationId: trimmed.slice(0, lastColon), lsn: lsnPart };
  }
  parsePgLsn(trimmed);
  return { lsn: trimmed };
}

function defaultCdcRetryDelayMs(attempt: number): number | null {
  return attempt >= 10
    ? null
    : Math.min(1_000 * 2 ** (attempt - 1) + Math.random() * 1_000, 30_000);
}

/**
 * Create a live PostgreSQL 18 `DbCdcPort` backed by `drizzle-orm/postgres/cdc` (`replicate()`).
 *
 * Enforces `wal_level = logical` & composite/tenant `REPLICA IDENTITY` at preflight and on
 * every mid-stream `relation` announce, streams exported-snapshot `REPEATABLE READ` backfills
 * pinned to `streamStartLsn`, assembles chunked (`done: false`) transactions until `done: true`,
 * emits strictly allowlisted tenant-routed changes (including paired retract+upsert on tenant
 * moves), and advances PostgreSQL WAL acknowledgement strictly after `handlers.deliver(commit)`
 * resolves.
 *
 * @param options Target, replication connection URL, projections, and lifecycle policies.
 * @returns A `@netscript/database` `DbCdcPort`.
 * @example
 * ```ts
 * import { createPostgresCdcPort, defineCdcStreamProjection } from '@netscript/database-drizzle-postgres/realtime';
 * const proj = defineCdcStreamProjection({
 *   space: 'orders',
 *   name: 'live',
 *   tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
 *   fields: ['id', 'tenant_id', 'status'],
 *   routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:orders`,
 * });
 * const cdc = createPostgresCdcPort({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 *   projections: [proj],
 * });
 * ```
 */
export function createPostgresCdcPort(
  options: PostgresCdcPortOptions,
): Readonly<{
  start(
    spec: Readonly<{
      readonly target: string;
      readonly subscriptionId: string;
      readonly spaceIds: readonly string[];
      readonly after?: string;
      readonly signal?: AbortSignal;
    }>,
    handlers: Readonly<{
      deliver(
        commit: Readonly<{
          readonly checkpoint: string;
          readonly changes: readonly Readonly<{
            readonly space: string;
            readonly eventId: string;
            readonly payload: unknown;
          }>[];
        }>,
      ): Promise<void>;
    }>,
  ): Promise<AsyncDisposable & Readonly<{ stop(): Promise<void> }>>;
}> {
  const target = targetIdentifier(options.target);
  const url = normalizePostgresConnectionString(options.connection);
  if (!Array.isArray(options.projections) || options.projections.length === 0) {
    throw new TypeError('createPostgresCdcPort requires at least one CdcStreamProjection.');
  }

  const bySlot = new Map<string, CdcStreamProjection>();
  const bySpace = new Map<string, CdcStreamProjection[]>();
  for (const proj of options.projections) {
    if (bySlot.has(proj.slotName)) {
      throw new TypeError(`Duplicate CDC projection slot '${proj.slotName}'.`);
    }
    bySlot.set(proj.slotName, proj);
    const list = bySpace.get(proj.space) ?? [];
    list.push(proj);
    bySpace.set(proj.space, list);
  }

  const port: DbCdcPort = {
    async start(
      spec: CdcSubscriptionSpec,
      handlers: CdcDeliveryHandlers,
    ): Promise<CdcRunnerHandle> {
      if (spec.target !== target) {
        throw new DbError('db.policy.denied', { target: spec.target });
      }
      const matched = bySlot.get(spec.subscriptionId) ??
        spec.spaceIds.flatMap((id) => bySpace.get(id) ?? [])[0];
      if (!matched) {
        throw new DbError('db.policy.denied', { target, entity: spec.subscriptionId });
      }
      if (!spec.spaceIds.includes(matched.space)) {
        throw new DbError('db.policy.denied', { target, space: matched.space });
      }

      const preflight = await verifyCdcPrerequisites({
        target,
        connection: url,
        projection: matched,
      });

      let activeAfter = parseAfterCheckpoint(spec.after);
      let generationEpoch = 0;
      const baseGenerationId = `${preflight.systemId}:${preflight.timeline}:${matched.slotName}`;
      const currentGenerationId = (): string =>
        generationEpoch === 0 ? baseGenerationId : `${baseGenerationId}:g${generationEpoch}`;

      const tableByName = new Map(matched.tables.map((t) => [t.table, t]));
      const pendingByXid = new Map<number, ReplicationEvent[]>();
      let fatalError: Error | null = null;
      let fatalNotified = false;
      let readyResolved = false;
      let snapshotIncomplete = false;
      let slotDropPromise: Promise<boolean> | null = null;
      let stopPromise: Promise<void> | null = null;

      const safeWarn = (kind: string, detail: string): void => {
        try {
          options.onWarning?.(Object.freeze({ kind, detail }));
        } catch {
          // Observer failures must never replace CDC errors or terminate the process.
        }
      };

      const notifyFatalOnce = (err: Error): void => {
        if (fatalNotified || spec.signal?.aborted) return;
        fatalNotified = true;
        try {
          options.onFatalError?.(err);
        } catch {
          // Observer failures must never replace CDC errors or terminate the process.
        }
      };

      const dropIncompleteSlot = (): Promise<boolean> => {
        if (!snapshotIncomplete) return Promise.resolve(true);
        if (!slotDropPromise) {
          slotDropPromise = dropIncompleteBackfillSlot(url, matched.slotName).then((dropped) => {
            if (dropped) {
              snapshotIncomplete = false;
            } else {
              slotDropPromise = null;
              safeWarn(
                'incomplete-backfill-slot-retained',
                `Failed to drop incomplete backfill slot '${matched.slotName}'. Drop it with pg_drop_replication_slot('${matched.slotName}') before restarting so the initial snapshot runs again.`,
              );
            }
            return dropped;
          });
        }
        return slotDropPromise;
      };

      const handle = replicate({
        url,
        slot: { name: matched.slotName },
        publications: [matched.publicationName],
        signal: spec.signal,
        idleAck: false,
        onSlotBusy: options.onSlotBusy ?? 'error',
        onSlotInvalidated: options.onSlotInvalidated ?? 'error',
        ...(options.maxTransactionEvents !== undefined
          ? { maxTransactionEvents: options.maxTransactionEvents }
          : {}),
        ...(options.backfillTimeoutMs !== undefined
          ? { backfillTimeoutMs: options.backfillTimeoutMs }
          : {}),
        retryDelayMs: (attempt, error) => {
          if (
            error instanceof DbError &&
            (error.code === 'db.rls.snapshot_filtered' ||
              (snapshotIncomplete && error.code === 'db.policy.denied'))
          ) {
            return null;
          }
          return options.retryDelayMs
            ? options.retryDelayMs(attempt, error)
            : defaultCdcRetryDelayMs(attempt);
        },
        onWarning: (warning) => {
          safeWarn(warning.kind, `CDC warning (${warning.kind}) on slot ${matched.slotName}`);
        },
        onFatalError: (err) => {
          const mapped = err instanceof SlotInvalidatedError
            ? new DbError('db.connection.unavailable', { target, space: matched.space })
            : mapPostgresError(err, { target, space: matched.space });
          fatalError = mapped;
          if (snapshotIncomplete) {
            if (readyResolved) {
              void handle.stop()
                .catch(() => {})
                .finally(() => dropIncompleteSlot())
                .finally(() => notifyFatalOnce(mapped));
            }
            return;
          }
          notifyFatalOnce(mapped);
        },
        onResume: ({ confirmedFlush, isReconnect }): void | 'recreate' => {
          pendingByXid.clear();
          if (!activeAfter) {
            if (matched.initialSnapshot && !isReconnect) {
              safeWarn(
                'snapshot-skipped-on-resume',
                `Resuming existing slot '${matched.slotName}' at ${confirmedFlush} without an 'after' checkpoint; initialSnapshot backfill is skipped. If a prior backfill was interrupted, drop the slot with pg_drop_replication_slot('${matched.slotName}') before restarting.`,
              );
            }
            return undefined;
          }
          const after = activeAfter;
          activeAfter = null;
          if (
            after.generationId !== undefined &&
            after.generationId !== currentGenerationId()
          ) {
            generationEpoch += 1;
            return 'recreate';
          }
          if (parsePgLsn(confirmedFlush) > parsePgLsn(after.lsn)) {
            generationEpoch += 1;
            return 'recreate';
          }
          return undefined;
        },
        backfill: matched.initialSnapshot
          ? async ({ snapshot, streamStartLsn, signal }) => {
            snapshotIncomplete = true;
            slotDropPromise = null;
            pendingByXid.clear();
            await runExportedSnapshotBackfill({
              url,
              target,
              snapshot,
              streamStartLsn,
              sourceGenerationId: currentGenerationId(),
              projection: matched,
              handlers,
              signal,
            });
            snapshotIncomplete = false;
          }
          : undefined,
        onTransaction: async (batch: TransactionBatch) => {
          if (!batch.done) {
            const buf = pendingByXid.get(batch.xid) ?? [];
            for (const ev of batch.events) buf.push(ev);
            pendingByXid.set(batch.xid, buf);
            return;
          }
          const buffered = pendingByXid.get(batch.xid);
          const events = buffered ? [...buffered, ...batch.events] : batch.events;
          const genId = currentGenerationId();
          const changes: {
            readonly space: string;
            readonly eventId: string;
            readonly payload: unknown;
          }[] = [];
          let ordinal = 0;

          for (const ev of events) {
            if (ev.kind === 'relation') {
              verifyRelationReplicaIdentity(ev.relation, matched, target);
              continue;
            }
            if (ev.kind !== 'insert' && ev.kind !== 'update' && ev.kind !== 'delete') {
              continue;
            }
            if (ev.schema !== matched.schema) continue;
            const tableSpec = tableByName.get(ev.table);
            if (!tableSpec) continue;

            const projected = projectRowChange({
              kind: ev.kind,
              table: ev.table,
              pkColumns: tableSpec.pkColumns,
              tenantColumn: tableSpec.tenantColumn,
              newRow: ev.kind === 'delete' ? null : ev.new,
              oldRow: ev.kind === 'insert' ? null : ev.old,
              projection: matched,
              target,
              commitLsn: batch.commitLsn,
              endLsn: batch.endLsn,
              sourceGenerationId: genId,
              startOrdinal: ordinal,
              isSnapshot: false,
            });
            for (const item of projected) {
              changes.push(Object.freeze({
                space: matched.space,
                eventId: `${genId}:${batch.commitLsn}:${item.changeOrdinal}`,
                payload: item,
              }));
              ordinal = item.changeOrdinal + 1;
            }
          }

          if (changes.length === 0) {
            pendingByXid.delete(batch.xid);
            return;
          }
          const commit: CdcCommit = Object.freeze({
            checkpoint: `${genId}:${batch.endLsn}`,
            changes: Object.freeze(changes),
          });
          await handlers.deliver(commit);
          pendingByXid.delete(batch.xid);
        },
      });

      const stop = (): Promise<void> => {
        if (!stopPromise) {
          stopPromise = (async () => {
            spec.signal?.removeEventListener('abort', onSpecAbort);
            pendingByXid.clear();
            try {
              await handle.stop();
            } finally {
              await dropIncompleteSlot();
            }
          })();
        } else if (snapshotIncomplete) {
          return stopPromise.finally(async () => {
            await dropIncompleteSlot();
          });
        }
        return stopPromise;
      };

      const onSpecAbort = (): void => {
        if (readyResolved) void stop();
      };
      spec.signal?.addEventListener('abort', onSpecAbort, { once: true });

      try {
        await handle.ready;
        readyResolved = true;
      } catch (error) {
        spec.signal?.removeEventListener('abort', onSpecAbort);
        try {
          await handle.stop();
        } finally {
          await dropIncompleteSlot();
        }
        const resolved = fatalError ?? mapPostgresError(error, { target, space: matched.space });
        notifyFatalOnce(resolved);
        throw resolved;
      }

      return {
        stop,
        [Symbol.asyncDispose](): Promise<void> {
          return stop();
        },
      };
    },
  };
  return port;
}
