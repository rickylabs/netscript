/**
 * @module kernel/adapters/database/adoption/catalog/catalog-alignment
 *
 * Writes the statements that give a table the indexes, constraints, defaults and nullability of
 * another definition of the same table.
 */

import { quoteIdentifier } from '../drizzle/schema-code.ts';
import type { CatalogConstraint, CatalogTable, SchemaCatalog } from './schema-catalog.ts';

/** Which definitions to drop when the target does not have them. */
export interface AlignmentOptions {
  /** Names of indexes without a counterpart that are dropped. All others stay. */
  readonly obsoleteIndexes?: ReadonlySet<string>;
}

/** Statements to align tables, and the definitions that stay without a counterpart. */
export interface Alignment {
  readonly statements: readonly string[];
  /** Definitions that only the current table has and that stay, such as `index "a_b_idx"`. */
  readonly kept: readonly { readonly table: string; readonly definition: string }[];
}

interface TableAlignment {
  readonly dropForeignKeys: string[];
  readonly dropConstraints: string[];
  readonly dropIndexes: string[];
  readonly columns: string[];
  readonly addConstraints: string[];
  readonly addIndexes: string[];
  readonly addForeignKeys: string[];
}

function sameConstraint(
  left: CatalogConstraint | undefined,
  right: CatalogConstraint | undefined,
): boolean {
  return left?.kind === right?.kind && left?.definition === right?.definition;
}

function alignColumns(current: CatalogTable, target: CatalogTable, out: string[]): void {
  for (const [name, column] of target.columns) {
    const from = current.columns.get(name);
    if (!from) continue;
    if (from.generated !== column.generated) {
      // PostgreSQL cannot turn a column into a generated one, or back.
      const definition = [
        column.type,
        ...(column.generated ? [column.generated] : []),
        ...(column.default === undefined ? [] : [`DEFAULT ${column.default}`]),
        ...(column.notNull ? ['NOT NULL'] : []),
      ].join(' ');
      out.push(
        `DROP COLUMN ${quoteIdentifier(name)}, ADD COLUMN ${quoteIdentifier(name)} ${definition}`,
      );
      continue;
    }
    const clause = `ALTER COLUMN ${quoteIdentifier(name)}`;
    if (from.default !== column.default) {
      out.push(
        column.default === undefined
          ? `${clause} DROP DEFAULT`
          : `${clause} SET DEFAULT ${column.default}`,
      );
    }
    if (from.notNull !== column.notNull) {
      out.push(`${clause} ${column.notNull ? 'SET' : 'DROP'} NOT NULL`);
    }
  }
}

function alignConstraints(
  current: CatalogTable,
  target: CatalogTable,
  replaceForeignKeys: boolean,
  out: TableAlignment,
  keep: (definition: string) => void,
): void {
  const primaryKey = [...target.constraints].find(([, { kind }]) => kind === 'p')?.[0];
  for (const [name, constraint] of current.constraints) {
    const wanted = target.constraints.get(name);
    if (constraint.kind === 'f') {
      if (!wanted) keep(`constraint ${quoteIdentifier(name)}`);
      else if (replaceForeignKeys || !sameConstraint(constraint, wanted)) {
        out.dropForeignKeys.push(name);
      }
    } else if (!sameConstraint(constraint, wanted)) {
      // A table has one primary key, so another name also replaces it.
      if (wanted || (constraint.kind === 'p' && primaryKey !== undefined)) {
        out.dropConstraints.push(name);
      } else keep(`constraint ${quoteIdentifier(name)}`);
    }
  }
  for (const [name, constraint] of target.constraints) {
    const from = current.constraints.get(name);
    const stays = sameConstraint(from, constraint) &&
      !(constraint.kind === 'f' && replaceForeignKeys);
    if (stays) continue;
    (constraint.kind === 'f' ? out.addForeignKeys : out.addConstraints).push(
      `ADD CONSTRAINT ${quoteIdentifier(name)} ${constraint.definition}`,
    );
  }
}

function alignIndexes(
  current: CatalogTable,
  target: CatalogTable,
  obsolete: ReadonlySet<string>,
  out: TableAlignment,
  keep: (definition: string) => void,
): void {
  for (const [name, definition] of current.indexes) {
    if (target.indexes.get(name) === definition) continue;
    // A unique constraint brings an index with its own name.
    if (target.indexes.has(name) || target.constraints.has(name) || obsolete.has(name)) {
      out.dropIndexes.push(name);
    } else keep(`index ${quoteIdentifier(name)}`);
  }
  for (const [name, definition] of target.indexes) {
    if (current.indexes.get(name) !== definition) out.addIndexes.push(definition);
  }
}

function replacesKey(current: CatalogTable, target: CatalogTable): boolean {
  return [...current.constraints].some(([name, constraint]) =>
    (constraint.kind === 'p' || constraint.kind === 'u') &&
    !sameConstraint(constraint, target.constraints.get(name))
  );
}

/**
 * Write the statements that align the tables that both sides have.
 *
 * The names in the statements have no schema, so that the search path decides where they apply.
 *
 * @param current Tables to change.
 * @param target Tables with the wanted definitions.
 * @param options Definitions to drop without a counterpart.
 */
export function alignCatalog(
  current: SchemaCatalog,
  target: SchemaCatalog,
  options: AlignmentOptions = {},
): Alignment {
  const kept: { table: string; definition: string }[] = [];
  const pairs = [...target.tables].flatMap(([name, wanted]) => {
    const from = current.tables.get(name);
    return from ? [{ name, from, wanted }] : [];
  });
  // A key that a foreign key uses can only change without that foreign key.
  const replaceForeignKeys = pairs.some(({ from, wanted }) => replacesKey(from, wanted));
  const tables = pairs.map(({ name, from, wanted }) => {
    const out: TableAlignment = {
      dropForeignKeys: [],
      dropConstraints: [],
      dropIndexes: [],
      columns: [],
      addConstraints: [],
      addIndexes: [],
      addForeignKeys: [],
    };
    const keep = (definition: string): void => {
      kept.push({ table: name, definition });
    };
    alignConstraints(from, wanted, replaceForeignKeys, out, keep);
    alignIndexes(from, wanted, options.obsoleteIndexes ?? new Set(), out, keep);
    alignColumns(from, wanted, out.columns);
    return { alter: `ALTER TABLE ${quoteIdentifier(name)}`, out };
  });
  const drop = (name: string): string => `DROP CONSTRAINT ${quoteIdentifier(name)}`;
  const each = (
    write: (out: TableAlignment, alter: string) => readonly string[],
  ): readonly string[] => tables.flatMap(({ alter, out }) => write(out, alter));
  return {
    statements: [
      ...each((out, alter) => out.dropForeignKeys.map((name) => `${alter} ${drop(name)}`)),
      ...each((out, alter) => out.dropConstraints.map((name) => `${alter} ${drop(name)}`)),
      ...each((out) => out.dropIndexes.map((name) => `DROP INDEX ${quoteIdentifier(name)}`)),
      ...each((out, alter) => out.columns.map((clause) => `${alter} ${clause}`)),
      ...each((out, alter) => out.addConstraints.map((clause) => `${alter} ${clause}`)),
      ...each((out) => out.addIndexes),
      ...each((out, alter) => out.addForeignKeys.map((clause) => `${alter} ${clause}`)),
    ],
    kept,
  };
}
