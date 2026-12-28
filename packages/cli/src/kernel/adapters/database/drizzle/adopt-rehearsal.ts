/**
 * @module kernel/adapters/database/drizzle/adopt-rehearsal
 *
 * Runs the statements of a plan for one plugin space on empty tables, so that a statement that
 * PostgreSQL refuses is found before the first change.
 */

import { alignCatalog } from '../adoption/catalog/catalog-alignment.ts';
import { copyCatalog } from '../adoption/catalog/catalog-copy.ts';
import type { CatalogTable, SchemaCatalog } from '../adoption/catalog/schema-catalog.ts';
import { type CatalogInspector, ShadowStatementError } from '../adoption/catalog/shadow-schema.ts';
import { quoteIdentifier } from '../adoption/drizzle/schema-code.ts';
import { type AdoptSpaceStatements, checkTexts } from './adopt-sql-builder.ts';
import { findTableWork, readTableParts, type TableWork } from './adopt-lock-notice.ts';
import type { PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

/** Write the name of another schema for the one of the space. */
export function useSchema({ spaceId }: PluginAdoptSpaceSpec, sql: string, schema: string): string {
  return sql.replaceAll(new RegExp(`(?<![\\w$])${spaceId}(?![\\w$])`, 'g'), schema);
}

/** What a run with empty tables shows. */
export interface Rehearsal {
  /** Why the plan does not work. */
  readonly refused?: string;
  /** What the plan does with the rows of the tables. */
  readonly work?: TableWork;
}

/** Run the whole plan once with empty tables, and compare the result with a new installation. */
export async function rehearse(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
  catalogs: {
    readonly live: SchemaCatalog;
    readonly wanted: SchemaCatalog;
    readonly final: SchemaCatalog;
  },
  first: AdoptSpaceStatements,
  later: readonly (readonly string[])[],
): Promise<Rehearsal> {
  const { live, wanted, final } = catalogs;
  const stays = new Set(
    [...first.kept, ...first.dropped].map(({ table, definition }) => `${table} ${definition}`),
  );
  const tables = new Map([...live.tables].map(([name, table]): [string, CatalogTable] => {
    const isUsed = (part: string): boolean => !stays.has(`${name} ${part}`);
    return [name, {
      ...table,
      constraints: new Map(
        [...table.constraints].filter(([constraint]) =>
          isUsed(`constraint ${quoteIdentifier(constraint)}`)
        ),
      ),
      indexes: new Map(
        [...table.indexes].filter(([index]) => isUsed(`index ${quoteIdentifier(index)}`)),
      ),
      columns: new Map(
        [...table.columns].filter(([column]) =>
          wanted.tables.get(name)?.columns.has(column) ||
          final.tables.get(name)?.columns.has(column) ||
          spec.legacyOnlyColumns[name]?.[column] !== undefined
        ),
      ),
    }];
  }));
  const texts = checkTexts(spec);
  const targets = [...wanted.tables.values()].flatMap(({ constraints }) => [...constraints]);
  const textOf = (definition: string): string => {
    const name = targets.find(([, target]) => target.definition === definition)?.[0];
    return (name === undefined ? undefined : texts.get(name)) ?? definition;
  };
  try {
    const shadow = await inspector.shadow();
    await shadow.run(copyCatalog({ ...live, tables }, textOf));
    const before = await readTableParts(inspector.query, shadow.name);
    for (const statements of [first.statements, ...later]) {
      await shadow.run(statements.map((statement) => useSchema(spec, statement, shadow.name)));
    }
    const work = findTableWork(
      before,
      await readTableParts(inspector.query, shadow.name),
      [...first.statements, ...later.flat()],
    );
    const result = await shadow.read();
    for (const [name, { columns }] of final.tables) {
      const found = result.tables.get(name);
      const missing = [...columns.keys()].find((column) => !found?.columns.has(column));
      if (!found || missing !== undefined) {
        return {
          refused: `The planned statements do not create ${
            found ? `the column "${missing}" of ` : ''
          }the table "${name}".`,
        };
      }
      for (const [column, wantedColumn] of columns) {
        if (found.columns.get(column)!.type === wantedColumn.type) continue;
        return {
          refused: `The planned statements give the column "${name}"."${column}" another type.`,
        };
      }
    }
    const [open] = alignCatalog(result, final, { emptyTables: true }).statements;
    return open === undefined
      ? { work }
      : { refused: `The planned statements are not complete. This one is missing: ${open}` };
  } catch (error) {
    if (error instanceof ShadowStatementError) return { refused: error.message };
    throw error;
  }
}
