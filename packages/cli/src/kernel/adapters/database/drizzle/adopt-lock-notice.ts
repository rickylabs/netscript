/**
 * @module kernel/adapters/database/drizzle/adopt-lock-notice
 *
 * Says how long the tables of a plugin stay locked, from what PostgreSQL did with them when the plan
 * ran on empty copies: a copied table that PostgreSQL writes again gets a new file.
 */

import type { CatalogQuery } from '../adoption/catalog/schema-catalog.ts';
import { quoteIdentifier } from '../adoption/drizzle/schema-code.ts';
import { maskSql, skipSpace } from './source-text.ts';

/** State of one part of a table. */
interface TablePart {
  readonly table: string;
  /** Identity of the table, which stays when its name changes. */
  readonly owner: string;
  readonly kind: 'table' | 'index' | 'foreign key' | 'check' | 'not null';
  /** File of a table or an index, or whether a column can be empty. */
  readonly state: string;
}

/** Parts of the tables of a schema by their identity in PostgreSQL. */
export type TableParts = ReadonlyMap<string, TablePart>;

/** Tables with work that takes longer the more rows they have. */
export interface TableWork {
  /** Tables that PostgreSQL writes again, together with their indexes. */
  readonly written: readonly string[];
  /** Other tables that get a new index. */
  readonly indexed: readonly string[];
  /** Tables whose rows are compared with another table. */
  readonly compared: readonly string[];
  /** Other tables whose rows are checked. */
  readonly checked: readonly string[];
  /** Tables whose rows a statement changes. */
  readonly changed: readonly string[];
}

const ROW_CHANGE =
  /(?<![\w$"])(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO)\s+(?:ONLY\s+)?(?:(?:"[^"]+"|\w+)\s*\.\s*)?"?([^"\s(]+)/gi;
/** Statements that can change rows somewhere after their first word. */
const NESTED = /^(?:WITH|DO)\b/i;

/** Names after the words that change rows. They can be other words than tables. */
function readChangedNames(statement: string): readonly string[] {
  const text = statement.slice(skipSpace(maskSql(statement), 0));
  return [...text.matchAll(ROW_CHANGE)].filter(({ index }) => index === 0 || NESTED.test(text))
    .map(([, name]) => name!);
}

/** Read the parts of the tables in a schema. */
export async function readTableParts(query: CatalogQuery, schema: string): Promise<TableParts> {
  const rows = await query(`
    WITH tables AS (
      SELECT c.oid, c.relname, c.relfilenode FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = '${schema}' AND c.relkind = 'r'
    )
    SELECT relname AS "table", oid::text AS owner, 'table' AS kind, oid::text AS id,
           relfilenode::text AS state
    FROM tables
    UNION ALL
    SELECT t.relname, t.oid::text, 'index', c.oid::text, c.relfilenode::text
    FROM tables t JOIN pg_catalog.pg_index i ON i.indrelid = t.oid
    JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    UNION ALL
    SELECT t.relname, t.oid::text, CASE k.contype WHEN 'f' THEN 'foreign key' ELSE 'check' END,
           k.oid::text, ''
    FROM tables t JOIN pg_catalog.pg_constraint k ON k.conrelid = t.oid
    WHERE k.contype IN ('c', 'f')
    UNION ALL
    SELECT t.relname, t.oid::text, 'not null', t.oid || '.' || a.attnum, a.attnotnull::text
    FROM tables t JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid
    WHERE a.attnum > 0 AND NOT a.attisdropped`);
  return new Map(rows.map(({ table, owner, kind, id, state }) => [`${kind} ${id}`, {
    table: String(table),
    owner: String(owner),
    kind: kind as TablePart['kind'],
    state: String(state),
  }]));
}

/**
 * Find the work of statements that ran between two readings of the same schema.
 *
 * Tables that the statements create do not count, because they have no rows.
 */
export function findTableWork(
  before: TableParts,
  after: TableParts,
  statements: readonly string[],
): TableWork {
  const owners = new Set([...before.values()].map(({ owner }) => owner));
  const existing = [...after.values()].filter(({ owner }) => owners.has(owner));
  const tablesWith = (kind: TablePart['kind']): ReadonlySet<string> =>
    new Set(
      [...after].filter(([id, part]) => {
        if (part.kind !== kind || !owners.has(part.owner)) return false;
        const state = before.get(id)?.state;
        // A new column that cannot be empty has a value in each row already.
        return kind === 'not null'
          ? state === 'false' && part.state === 'true'
          : state !== part.state;
      }).map(([, { table }]) => table),
    );
  const written = tablesWith('table');
  const others = (...found: readonly ReadonlySet<string>[]): readonly string[] =>
    [...new Set(found.flatMap((tables) => [...tables]))].filter((table) => !written.has(table))
      .sort();
  return {
    written: [...written].sort(),
    indexed: others(tablesWith('index')),
    compared: [...tablesWith('foreign key')].sort(),
    checked: others(tablesWith('check'), tablesWith('not null')),
    changed: [
      ...new Set(
        statements.flatMap(readChangedNames).filter((name) =>
          existing.some(({ table }) => table === name)
        ),
      ),
    ].sort(),
  };
}

const TITLES: Readonly<Record<keyof TableWork, string>> = {
  written: 'writes whole tables and their indexes again, for a new column or column type',
  indexed: 'builds indexes',
  compared: 'checks all rows for a foreign key',
  checked: 'checks all rows for another constraint',
  changed: 'changes rows',
};

/** Write what the locks mean for the application, and which work makes them last. */
export function describeLocks(spaces: Iterable<readonly [space: string, TableWork]>): string {
  const work = [...spaces].flatMap(([space, found]) =>
    (Object.keys(TITLES) as (keyof TableWork)[]).filter((kind) => found[kind].length > 0)
      .map((kind) => `${space} ${TITLES[kind]}: ${found[kind].map(quoteIdentifier).join(', ')}`)
  );
  return [
    'Each transaction locks the tables that it changes until it ends, and queries on them wait. ' +
    `Run the command when the app is stopped or quiet.${
      work.length > 0 ? ' This work takes longer with more rows:' : ''
    }`,
    ...work,
  ].join('\n  ');
}
