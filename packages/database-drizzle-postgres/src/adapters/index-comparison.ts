import { DbError } from '@netscript/database/contracts';
import type { ConcurrentIndexStatement } from '@netscript/database-drizzle/migrations';
import type { PostgresClientPort } from '../ports/pool.ts';
import { readIndexes } from './index-state.ts';

export type CreateIndex = Extract<ConcurrentIndexStatement, { readonly action: 'create' }>;

/** The same index on a table without `CONCURRENTLY`. */
export const createIndex = (
  { index, unique, definition }: CreateIndex,
  table: string,
): string => `CREATE ${unique ? 'UNIQUE ' : ''}INDEX ${index} ON ${table} ${definition}`;

/** The table of the statement and its copy, quoted for use in SQL. */
const TABLES = `SELECT pg_catalog.format('%I.%I', n.nspname, t.relname) AS original,
         pg_catalog.format('%I.%I', $2::text, t.relname) AS copy
    FROM pg_catalog.pg_class t
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
   WHERE t.oid = pg_catalog.to_regclass($1::text)`;

/**
 * The definition that PostgreSQL would store for the index of a statement.
 *
 * PostgreSQL rewrites expressions, conditions and defaults, so the text of the statement cannot
 * be compared with an index that exists. This builds the index on an empty copy of the table and
 * reads it back. The copy has the same name in a schema of its own, because a condition may name
 * the table. A rollback removes all of it. The table itself gets only the lock of a `SELECT`.
 *
 * @returns The definition, or `undefined` when the copy cannot carry the index.
 */
export async function definitionOnCopy(
  client: PostgresClientPort,
  statement: CreateIndex,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const schema = `ns_copy_${crypto.randomUUID().replaceAll('-', '')}`;
  try {
    await client.query('BEGIN', [], { signal });
    const { rows: [names] } = await client.query<{
      readonly original: string;
      readonly copy: string;
    }>(TABLES, [statement.table, schema], { signal });
    const { original, copy } = names;
    await client.query(`CREATE SCHEMA ${schema}`, [], { signal });
    await client.query(`CREATE TABLE ${copy} (LIKE ${original})`, [], { signal });
    try {
      await client.query(createIndex(statement, copy), [], { signal });
    } catch (error) {
      // Nobody else sees the copy. What fails here is the statement, unless the session ended.
      if (signal?.aborted || client.closed || !(error instanceof DbError)) throw error;
      return undefined;
    }
    const wanted = await readIndexes(client, { ...statement, table: copy }, signal);
    return wanted.index?.definition.replace(` ON ${copy} USING `, () => ` ON ${original} USING `);
  } finally {
    await client.query('ROLLBACK').catch(() => client.destroy());
  }
}
