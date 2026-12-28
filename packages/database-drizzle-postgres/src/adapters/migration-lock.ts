import { DbError } from '@netscript/database/contracts';
import type { PostgresClientPort } from '../ports/pool.ts';

const SHORTEST_PAUSE_MS = 50;
const LONGEST_PAUSE_MS = 500;

/** By chance, so that no runner asks more often than another, however long it has waited. */
const nextPause = () => SHORTEST_PAUSE_MS + Math.random() * (LONGEST_PAUSE_MS - SHORTEST_PAUSE_MS);

async function pause(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', reject, { once: true });
  try {
    await promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', reject);
  }
}

/** The setting that ends a statement of this session when it waits for a lock, if there is one. */
interface WaitLimit {
  readonly name?: 'lock_timeout' | 'statement_timeout';
  readonly ms: number;
}

async function waitLimit(client: PostgresClientPort, signal?: AbortSignal): Promise<WaitLimit> {
  const { rows } = await client.query<WaitLimit>(
    `SELECT name, setting::pg_catalog.float8 AS ms
       FROM pg_catalog.pg_settings
      WHERE name IN ('lock_timeout', 'statement_timeout') AND setting <> '0'
      ORDER BY ms, name LIMIT 1`,
    [],
    { signal },
  );
  return rows[0] ?? { ms: Infinity };
}

function lockTimeout(target: string, { name, ms }: WaitLimit): DbError {
  const nextAction = `Apply again when that runner is done, or raise \`${name}\` in the ` +
    `connection string of the migrations.`;
  return Object.assign(new DbError('db.connection.timeout', { target }), {
    message: `Another runner holds the migration lock of the target ${target}. This one stopped ` +
      `after ${ms} ms, the \`${name}\` of its connection. ${nextAction}`,
    nextAction,
  });
}

/**
 * Take the session advisory lock of a target and ask again while another runner holds it.
 *
 * `pg_advisory_lock()` would keep one statement and its snapshot open for the whole wait.
 * `CREATE INDEX CONCURRENTLY` in the other runner waits for old snapshots to end, so both
 * would wait for each other. Between two short questions this session holds nothing.
 */
export async function acquireMigrationLock(
  client: PostgresClientPort,
  keys: readonly [number, number],
  target: string,
  signal?: AbortSignal,
): Promise<void> {
  const start = performance.now();
  let limit: WaitLimit | undefined;
  try {
    while (true) {
      const { rows } = await client.query<{ readonly locked: boolean }>(
        'SELECT pg_catalog.pg_try_advisory_lock($1::int4, $2::int4) AS locked',
        keys,
        { signal },
      );
      if (rows[0]?.locked) return;
      limit ??= await waitLimit(client, signal);
      const left = limit.ms - (performance.now() - start);
      if (left <= 0) throw lockTimeout(target, limit);
      await pause(Math.min(nextPause(), left), signal);
    }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Migration cancelled.', 'AbortError');
    throw error;
  }
}
