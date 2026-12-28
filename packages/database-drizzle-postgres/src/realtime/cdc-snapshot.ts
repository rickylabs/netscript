import { DbError } from '@netscript/database/contracts';
import type { CdcDeliveryHandlers } from '@netscript/database/ports/operations';
import { createPool } from 'drizzle-orm/postgres';
import { replication } from 'drizzle-orm/postgres/client/replication';
import { mapPostgresError } from '../domain/errors.ts';
import { quoteIdent, quoteLiteral, quotePhysicalName } from '../domain/identifiers.ts';
import { projectRowChange } from './projection.ts';
import { validateSnapshotId } from './standard-schema.ts';
import type { CdcStreamProjection } from './types.ts';

function readPgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && typeof current === 'object' && current !== null; depth++) {
    try {
      const code = Reflect.get(current, 'code');
      if (typeof code === 'string') return code;
      current = Reflect.get(current, 'cause');
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Best-effort drop of a durable logical replication slot created for an initial
 * snapshot backfill that failed or stopped before completing. Retries briefly on
 * `55006` (`object_in_use`) while PostgreSQL tears down the prior walsender and
 * returns `true` only when the slot is confirmed dropped or already absent (`42704`).
 */
export async function dropIncompleteBackfillSlot(url: string, slotName: string): Promise<boolean> {
  let replConn: Awaited<ReturnType<typeof replication>> | undefined;
  try {
    replConn = await replication({ url });
    const deadline = Date.now() + 3_000;
    while (true) {
      try {
        await replConn.dropSlot(slotName);
        return true;
      } catch (error) {
        const code = readPgErrorCode(error);
        if (code === '42704') return true;
        if (code === '55006' && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          continue;
        }
        return false;
      }
    }
  } catch {
    return false;
  } finally {
    replConn?.end();
  }
}

/**
 * Stream an exported-snapshot `REPEATABLE READ` initial backfill with
 * `SET LOCAL row_security = off`, failing closed with `db.rls.snapshot_filtered`
 * if row-level security would affect any projected table.
 */
export async function runExportedSnapshotBackfill(
  params: Readonly<{
    readonly url: string;
    readonly target: string;
    readonly snapshot: string;
    readonly streamStartLsn: string;
    readonly sourceGenerationId: string;
    readonly projection: CdcStreamProjection;
    readonly handlers: CdcDeliveryHandlers;
    readonly signal: AbortSignal;
  }>,
): Promise<void> {
  const {
    url,
    target,
    snapshot,
    streamStartLsn,
    sourceGenerationId,
    projection,
    handlers,
    signal,
  } = params;
  const validSnapshot = validateSnapshotId(snapshot, target);
  const pool = createPool({ url, max: 1 });
  let conn: Awaited<ReturnType<typeof pool.acquire>> | undefined;
  let tainted = false;
  let committed = false;
  const changes: {
    readonly space: string;
    readonly eventId: string;
    readonly payload: unknown;
  }[] = [];

  try {
    if (signal.aborted) {
      throw new DbError('db.connection.timeout', { target, space: projection.space });
    }
    conn = await pool.acquire();
    if (signal.aborted) {
      tainted = true;
      throw new DbError('db.connection.timeout', { target, space: projection.space });
    }
    await conn.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query(`SET TRANSACTION SNAPSHOT ${quoteLiteral(validSnapshot)}`);
    await conn.query('SET LOCAL row_security = off');

    let ordinal = 0;

    for (const entry of projection.tables) {
      if (signal.aborted) {
        throw new DbError('db.connection.timeout', { target, space: projection.space });
      }
      const selectCols = Array.from(
        new Set([
          ...projection.fields,
          ...entry.pkColumns,
          ...(entry.tenantColumn ? [entry.tenantColumn] : []),
        ]),
      );
      const colList = selectCols.map((c) => quotePhysicalName(c, 'column')).join(', ');
      const orderBy = entry.pkColumns.map((c) => quotePhysicalName(c, 'pk column')).join(', ');
      const entity = `${projection.schema}.${entry.table}`;
      let result: { readonly rows: readonly Record<string, unknown>[] };
      try {
        result = await conn.query(
          `SELECT ${colList} FROM ${quoteIdent(projection.schema, 'schema')}.${
            quotePhysicalName(entry.table, 'table')
          } ORDER BY ${orderBy}`,
          [],
          { mode: 'object' },
        );
      } catch (error) {
        const mapped = mapPostgresError(error, {
          target,
          space: projection.space,
          entity,
          rlsContext: true,
        });
        if (mapped.code === 'db.rls.denied') {
          throw new DbError('db.rls.snapshot_filtered', {
            target,
            space: projection.space,
            entity,
          });
        }
        throw mapped;
      }
      for (const row of result.rows) {
        const projected = projectRowChange({
          kind: 'insert',
          table: entry.table,
          pkColumns: entry.pkColumns,
          tenantColumn: entry.tenantColumn,
          newRow: row,
          oldRow: null,
          projection,
          target,
          commitLsn: streamStartLsn,
          endLsn: streamStartLsn,
          sourceGenerationId,
          startOrdinal: ordinal,
          isSnapshot: true,
        });
        for (const item of projected) {
          changes.push(Object.freeze({
            space: projection.space,
            eventId: `${sourceGenerationId}:${streamStartLsn}:snapshot:${item.changeOrdinal}`,
            payload: item,
          }));
          ordinal = item.changeOrdinal + 1;
        }
      }
    }

    await conn.query('COMMIT');
    committed = true;
  } catch (error) {
    tainted = true;
    if (conn && !committed) {
      try {
        await conn.query('ROLLBACK');
      } catch {
        // Connection teardown handles rollback failures safely.
      }
    }
    throw mapPostgresError(error, { target, space: projection.space });
  } finally {
    if (conn) {
      if (tainted) {
        await conn.end().catch(() => {});
      }
      pool.release(conn);
    }
    await pool.end().catch(() => {});
  }

  if (signal.aborted) {
    throw new DbError('db.connection.timeout', { target, space: projection.space });
  }
  if (changes.length > 0) {
    await handlers.deliver(Object.freeze({
      checkpoint: `${sourceGenerationId}:${streamStartLsn}`,
      changes: Object.freeze(changes),
    }));
  }
}
