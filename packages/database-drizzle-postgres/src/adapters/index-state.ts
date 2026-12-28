import type { ConcurrentIndexStatement } from '@netscript/database-drizzle/migrations';
import type { PostgresClientPort } from '../ports/pool.ts';

/** One index as the catalog describes it. */
export interface IndexState {
  /** Schema and name, quoted for use in SQL. */
  readonly name: string;
  /** Whether queries use the index and writes keep it up to date. */
  readonly complete: boolean;
  /** Whether it belongs to the table of the statement. */
  readonly sameTable: boolean;
  /** Whether it is unique. */
  readonly unique: boolean;
  /** The statement that PostgreSQL writes for it, with its tablespace and its constraint. */
  readonly definition: string;
}

/** What the catalog says about the objects of one statement. */
export interface IndexReport {
  /** The index that the statement names. */
  readonly index?: IndexState;
  /** Incomplete indexes that a rebuild leaves behind. */
  readonly leftovers: readonly IndexState[];
}

const COLUMNS = `pg_catalog.format('%I.%I', n.nspname, i.relname) AS name,
         x.indisvalid AND x.indisready AND x.indislive AS complete,
         x.indisunique AS "unique",
         pg_catalog.pg_get_indexdef(i.oid) || pg_catalog.concat(
           (SELECT pg_catalog.format(' (tablespace %I)', s.spcname)
              FROM pg_catalog.pg_tablespace s WHERE s.oid = i.reltablespace),
           (SELECT pg_catalog.format(' (constraint %s)', pg_catalog.pg_get_constraintdef(c.oid))
              FROM pg_catalog.pg_constraint c
             WHERE c.conindid = i.oid AND c.contype IN ('p', 'u', 'x'))
         ) AS definition`;

/** A new index goes into the schema of its table. */
const CREATED = `SELECT ${COLUMNS}, x.indrelid = t.oid AS "sameTable"
    FROM pg_catalog.pg_class t
    JOIN pg_catalog.pg_class i ON i.relnamespace = t.relnamespace
     AND i.relname = (pg_catalog.parse_ident($2::text)::pg_catalog.name[])[1]
    JOIN pg_catalog.pg_namespace n ON n.oid = i.relnamespace
    JOIN pg_catalog.pg_index x ON x.indexrelid = i.oid
   WHERE t.oid = pg_catalog.to_regclass($1::text)`;

const NAMED = `SELECT ${COLUMNS}, true AS "sameTable"
    FROM pg_catalog.pg_class i
    JOIN pg_catalog.pg_namespace n ON n.oid = i.relnamespace
    JOIN pg_catalog.pg_index x ON x.indexrelid = i.oid
   WHERE i.oid = pg_catalog.to_regclass($1::text)`;

/** The object itself and all of its partitions. */
const TREE = `(SELECT pg_catalog.to_regclass($1::text)::pg_catalog.oid AS oid
           UNION
          SELECT relid::pg_catalog.oid
            FROM pg_catalog.pg_partition_tree(pg_catalog.to_regclass($1::text)))`;

/** Names that PostgreSQL gives to the new and the old index of a concurrent rebuild. */
const INDEX_LEFTOVERS = `SELECT ${COLUMNS}, true AS "sameTable"
    FROM ${TREE} part
    JOIN pg_catalog.pg_index named ON named.indexrelid = part.oid
    JOIN pg_catalog.pg_index x ON x.indrelid = named.indrelid AND NOT x.indisvalid
    JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid AND i.relname ~ '_cc(new|old)[0-9]*$'
    JOIN pg_catalog.pg_namespace n ON n.oid = i.relnamespace
   ORDER BY 1`;

/** `REINDEX TABLE CONCURRENTLY` skips an invalid index with nothing but a warning. */
const TABLE_LEFTOVERS = `SELECT ${COLUMNS}, true AS "sameTable"
    FROM ${TREE} part
    JOIN pg_catalog.pg_class t ON t.oid = part.oid
    JOIN pg_catalog.pg_index x ON x.indrelid IN (t.oid, t.reltoastrelid) AND NOT x.indisvalid
    JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid AND i.relkind = 'i'
    JOIN pg_catalog.pg_namespace n ON n.oid = i.relnamespace
   ORDER BY 1`;

/** Read the state of the indexes that a statement is about. */
export async function readIndexes(
  client: PostgresClientPort,
  statement: ConcurrentIndexStatement,
  signal?: AbortSignal,
): Promise<IndexReport> {
  const read = async (sql: string, ...params: readonly string[]) =>
    (await client.query<IndexState>(sql, params, { signal })).rows;
  switch (statement.action) {
    case 'create': {
      const [index] = await read(CREATED, statement.table, statement.index);
      return { index, leftovers: [] };
    }
    case 'drop': {
      const [index] = await read(NAMED, statement.index);
      return { index, leftovers: [] };
    }
    case 'reindex': {
      if (statement.object === 'table') {
        return { leftovers: await read(TABLE_LEFTOVERS, statement.name) };
      }
      const [index] = await read(NAMED, statement.name);
      return { index, leftovers: await read(INDEX_LEFTOVERS, statement.name) };
    }
  }
}
