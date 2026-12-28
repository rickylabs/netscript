import { DbError } from '@netscript/database/contracts';
import type { PostgresClientPort } from '../ports/pool.ts';

const FIRST_PAUSE_MS = 50;
const LONGEST_PAUSE_MS = 500;

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', reject, { once: true });
  return promise.finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', reject);
  });
}

/** How long this session lets one statement wait for a lock. */
async function waitLimit(client: PostgresClientPort, signal?: AbortSignal): Promise<number> {
  const { rows } = await client.query<{ readonly ms: number | null }>(
    `SELECT pg_catalog.min(setting::pg_catalog.float8) AS ms
       FROM pg_catalog.pg_settings
      WHERE name IN ('lock_timeout', 'statement_timeout') AND setting <> '0'`,
    [],
    { signal },
  );
  return rows[0]?.ms ?? Infinity;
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
  let limit: number | undefined;
  try {
    for (let ms = FIRST_PAUSE_MS;; ms = Math.min(ms * 2, LONGEST_PAUSE_MS)) {
      const { rows } = await client.query<{ readonly locked: boolean }>(
        'SELECT pg_catalog.pg_try_advisory_lock($1::int4, $2::int4) AS locked',
        keys,
        { signal },
      );
      if (rows[0]?.locked) return;
      limit ??= await waitLimit(client, signal);
      const left = limit - (performance.now() - start);
      if (left <= 0) throw new DbError('db.connection.timeout', { target });
      await pause(Math.min(ms, left), signal);
    }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Migration cancelled.', 'AbortError');
    throw error;
  }
}
