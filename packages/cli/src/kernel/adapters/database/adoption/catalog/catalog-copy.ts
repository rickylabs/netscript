/**
 * @module kernel/adapters/database/adoption/catalog/catalog-copy
 *
 * Writes the statements that create tables of a catalog again without their rows, so that a plan
 * can run once before it touches the real tables.
 */

import { quoteIdentifier } from '../drizzle/schema-code.ts';
import {
  type CatalogColumn,
  type CatalogTable,
  describeColumnKind,
  OWN_SEQUENCE,
  type SchemaCatalog,
} from './schema-catalog.ts';

const SERIAL_TYPES: Readonly<Record<string, string>> = {
  smallint: 'smallserial',
  integer: 'serial',
  bigint: 'bigserial',
};

function describeColumn(name: string, column: CatalogColumn): string {
  const serial = column.default === OWN_SEQUENCE ? SERIAL_TYPES[column.type] : undefined;
  return [
    quoteIdentifier(name),
    serial ?? describeColumnKind(column),
    ...(column.default === undefined || serial ? [] : [`DEFAULT ${column.default}`]),
    ...(column.notNull ? ['NOT NULL'] : []),
  ].join(' ');
}

/**
 * Create the tables of a catalog.
 *
 * @param catalog Tables with names that have no schema.
 * @param textOf Text of a constraint, when PostgreSQL does not read its own text back as the same.
 */
export function copyCatalog(
  catalog: SchemaCatalog,
  textOf: (definition: string) => string,
): readonly string[] {
  const tables = [...catalog.tables];
  const constraints = (
    use: (constraint: { readonly kind: string; readonly references?: string }) => boolean,
  ): readonly string[] =>
    tables.flatMap(([table, { constraints }]: [string, CatalogTable]) =>
      [...constraints].filter(([, constraint]) => use(constraint)).map(([name, { definition }]) =>
        `ALTER TABLE ${quoteIdentifier(table)} ADD CONSTRAINT ${quoteIdentifier(name)} ${
          textOf(definition)
        }`
      )
    );
  return [
    ...tables.map(([name, { columns }]) =>
      `CREATE TABLE ${quoteIdentifier(name)} (${
        [...columns].map(([column, definition]) => describeColumn(column, definition)).join(', ')
      })`
    ),
    ...constraints(({ kind }) => kind !== 'f'),
    ...tables.flatMap(([, { indexes }]) => [...indexes.values()]),
    // A foreign key to another table would lock that table.
    ...constraints(({ kind, references }) =>
      kind === 'f' && references !== undefined && catalog.tables.has(references)
    ),
  ];
}
