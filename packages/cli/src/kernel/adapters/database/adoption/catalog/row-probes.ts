/**
 * @module kernel/adapters/database/adoption/catalog/row-probes
 *
 * Writes queries that count the rows for which PostgreSQL would refuse a new constraint, so that
 * the rows are checked before the first change.
 */

import { quoteIdentifier } from '../drizzle/schema-code.ts';
import type { CatalogTable, SchemaCatalog } from './schema-catalog.ts';

/** Query that counts the rows without a place in the new table. */
export interface RowProbe {
  readonly table: string;
  /** Name of the constraint or index, or `NOT NULL "column"`. */
  readonly constraint: string;
  /** Statement with one number in the column `cnt`. */
  readonly sql: string;
}

const UNIQUE_INDEX =
  /^CREATE UNIQUE INDEX .*? USING \w+ \(([^()]+)\)( NULLS NOT DISTINCT)?(?: WHERE (.+))?$/;
const UNIQUE = /^(?:PRIMARY KEY|UNIQUE( NULLS NOT DISTINCT)?) \((.+)\)$/;
const FOREIGN_KEY = /^FOREIGN KEY \((.+?)\) REFERENCES (.+?)\((.+?)\)/;

function countRows(source: string, condition: string): string {
  return `SELECT count(*)::int AS cnt FROM ${source} AS "row" WHERE ${condition}`;
}

/** Count the groups of rows that have the same key. */
function countDuplicates(
  source: string,
  columns: string,
  options: { readonly nullsEqual: boolean; readonly condition?: string },
): string {
  const keys = columns.split(', ');
  const conditions = [
    ...(options.nullsEqual ? [] : keys.map((key) => `${key} IS NOT NULL`)),
    ...(options.condition === undefined ? [] : [options.condition]),
  ];
  return `SELECT count(*)::int AS cnt FROM (SELECT 1 FROM ${source} AS "row"${
    conditions.length === 0 ? '' : ` WHERE ${conditions.join(' AND ')}`
  } GROUP BY ${columns} HAVING count(*) > 1) AS "duplicate"`;
}

function countOrphans(
  source: string,
  definition: string,
  rowsOf: (table: string) => string | undefined,
): string | undefined {
  const [, own, parent, keys] = FOREIGN_KEY.exec(definition) ?? [];
  if (own === undefined || parent === undefined || keys === undefined) return undefined;
  const parentRows = rowsOf(parent.replace(/^"(.*)"$/, '$1'));
  const columns = own.split(', ');
  const wanted = keys.split(', ');
  const same = columns.map((column, index) => `"parent".${wanted[index]} = "row".${column}`);
  return countRows(
    source,
    [
      ...columns.map((column) => `"row".${column} IS NOT NULL`),
      // Without rows of the other table, no key can be right.
      ...(parentRows === undefined
        ? []
        : [`NOT EXISTS (SELECT 1 FROM ${parentRows} AS "parent" WHERE ${same.join(' AND ')})`]),
    ].join(' AND '),
  );
}

/**
 * Write one probe for each rule that the wanted tables have and the live ones do not.
 *
 * @param live Tables with rows.
 * @param wanted Tables with the wanted definitions.
 * @param rowsOf Rows of a table as the wanted table has them, as a query in parentheses.
 */
export function buildRowProbes(
  live: SchemaCatalog,
  wanted: SchemaCatalog,
  rowsOf: (table: string) => string | undefined,
): readonly RowProbe[] {
  const probes: RowProbe[] = [];
  const probeTable = (table: string, from: CatalogTable, to: CatalogTable): void => {
    const source = rowsOf(table);
    if (source === undefined) return;
    const add = (constraint: string, sql: string | undefined): void => {
      if (sql !== undefined) probes.push({ table, constraint, sql });
    };
    for (const [name, { notNull }] of to.columns) {
      if (!notNull || from.columns.get(name)?.notNull) continue;
      add(`NOT NULL "${name}"`, countRows(source, `${quoteIdentifier(name)} IS NULL`));
    }
    const present = new Set([...from.constraints.values()].map(({ definition }) => definition));
    for (const [name, { kind, definition }] of to.constraints) {
      if (present.has(definition)) continue;
      if (kind === 'c') {
        const condition = definition.replace(/^CHECK /, '').replace(
          / (?:NO INHERIT|NOT VALID)$/,
          '',
        );
        add(name, countRows(source, `NOT ${condition}`));
      } else if (kind === 'f') add(name, countOrphans(source, definition, rowsOf));
      else {
        const [, nullsEqual, columns] = UNIQUE.exec(definition) ?? [];
        if (columns === undefined) continue;
        add(name, countDuplicates(source, columns, { nullsEqual: nullsEqual !== undefined }));
      }
    }
    for (const [name, definition] of to.indexes) {
      const [, columns, nullsEqual, condition] = UNIQUE_INDEX.exec(definition) ?? [];
      if (columns === undefined || from.indexes.get(name) === definition) continue;
      add(
        name,
        countDuplicates(source, columns, {
          nullsEqual: nullsEqual !== undefined,
          ...(condition === undefined ? {} : { condition }),
        }),
      );
    }
  };
  for (const [name, to] of wanted.tables) {
    const from = live.tables.get(name);
    if (from) probeTable(name, from, to);
  }
  return probes;
}
