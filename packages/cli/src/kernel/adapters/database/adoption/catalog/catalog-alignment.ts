/**
 * @module kernel/adapters/database/adoption/catalog/catalog-alignment
 *
 * Writes the statements that give a table the indexes, constraints, defaults and nullability of
 * another definition of the same table.
 */

import type { AdoptExtraDefinition } from '../../../../application/database/adopt-prisma-database.ts';
import { quoteIdentifier } from '../drizzle/schema-code.ts';
import type { CatalogConstraint, CatalogTable, SchemaCatalog } from './schema-catalog.ts';

/** How to align. */
export interface AlignmentOptions {
  /** Names of indexes without a counterpart that are dropped. All others stay. */
  readonly obsoleteIndexes?: ReadonlySet<string>;
  /**
   * Source text of constraints by name. PostgreSQL can write a check in a form that it does not
   * read back as the same one, such as `IN (...)` on a `varchar` column.
   */
  readonly constraintTexts?: ReadonlyMap<string, string>;
}

/** Statements to align tables, and the definitions that stay without a counterpart. */
export interface Alignment {
  readonly statements: readonly string[];
  /** Definitions that only the current table has and that stay. */
  readonly kept: readonly AdoptExtraDefinition[];
}

interface TableAlignment {
  readonly dropForeignKeys: string[];
  readonly dropConstraints: string[];
  readonly dropIndexes: string[];
  readonly renameConstraints: string[];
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

/** Constraints that only differ by name, from the current name to the wanted one. */
function renamedConstraints(
  current: CatalogTable,
  target: CatalogTable,
): ReadonlyMap<string, string> {
  const renamed = new Map<string, string>();
  const taken = new Set(current.constraints.keys());
  for (const [name, constraint] of current.constraints) {
    if (target.constraints.has(name)) continue;
    for (const [other, wanted] of target.constraints) {
      if (taken.has(other) || !sameConstraint(constraint, wanted)) continue;
      renamed.set(name, other);
      taken.add(other);
      break;
    }
  }
  return renamed;
}

/** Whether a unique constraint can take over the current index with its name. */
function takesIndex(current: CatalogTable, name: string, wanted: CatalogConstraint): boolean {
  const index = current.indexes.get(name);
  return wanted.kind === 'u' && index !== undefined && index.startsWith('CREATE UNIQUE INDEX ') &&
    index.endsWith(` USING btree ${wanted.definition.slice('UNIQUE '.length)}`);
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
  texts: ReadonlyMap<string, string> | undefined,
  out: TableAlignment,
  keep: (definition: string, text: string) => void,
): void {
  const primaryKey = [...target.constraints].find(([, { kind }]) => kind === 'p')?.[0];
  const renamed = renamedConstraints(current, target);
  const present = new Set<string>();
  for (const [name, constraint] of current.constraints) {
    const wantedName = renamed.get(name) ?? name;
    const wanted = target.constraints.get(wantedName);
    const replaced = constraint.kind === 'f' && replaceForeignKeys;
    if (wanted && sameConstraint(constraint, wanted) && !replaced) {
      present.add(wantedName);
      if (name !== wantedName) {
        out.renameConstraints.push(
          `RENAME CONSTRAINT ${quoteIdentifier(name)} TO ${quoteIdentifier(wantedName)}`,
        );
      }
    } else if (wanted || (constraint.kind === 'p' && primaryKey !== undefined)) {
      // A table has one primary key, so another name also replaces it.
      (constraint.kind === 'f' ? out.dropForeignKeys : out.dropConstraints).push(name);
    } else keep(`constraint ${quoteIdentifier(name)}`, constraint.definition);
  }
  for (const [name, constraint] of target.constraints) {
    if (present.has(name)) continue;
    (constraint.kind === 'f' ? out.addForeignKeys : out.addConstraints).push(
      `ADD CONSTRAINT ${quoteIdentifier(name)} ${
        takesIndex(current, name, constraint)
          ? `UNIQUE USING INDEX ${quoteIdentifier(name)}`
          : texts?.get(name) ?? constraint.definition
      }`,
    );
  }
}

function alignIndexes(
  current: CatalogTable,
  target: CatalogTable,
  obsolete: ReadonlySet<string>,
  out: TableAlignment,
  keep: (definition: string, text: string) => void,
): void {
  for (const [name, definition] of current.indexes) {
    if (target.indexes.get(name) === definition) continue;
    const constraint = target.constraints.get(name);
    // A unique constraint brings an index with its own name.
    if (constraint && takesIndex(current, name, constraint)) continue;
    if (target.indexes.has(name) || constraint || obsolete.has(name)) out.dropIndexes.push(name);
    else keep(`index ${quoteIdentifier(name)}`, definition);
  }
  for (const [name, definition] of target.indexes) {
    if (current.indexes.get(name) !== definition) out.addIndexes.push(definition);
  }
}

/** Whether a key changes that a foreign key can use. */
function replacesKey(current: CatalogTable, target: CatalogTable): boolean {
  const renamed = renamedConstraints(current, target);
  const constraints = [...current.constraints].some(([name, constraint]) =>
    (constraint.kind === 'p' || constraint.kind === 'u') &&
    !sameConstraint(constraint, target.constraints.get(renamed.get(name) ?? name))
  );
  return constraints || [...current.indexes].some(([name, definition]) => {
    const constraint = target.constraints.get(name);
    return definition.startsWith('CREATE UNIQUE ') && target.indexes.get(name) !== definition &&
      !(constraint && takesIndex(current, name, constraint));
  });
}

/**
 * Write the statements that align the tables that both sides have.
 *
 * The names in the statements have no schema, so that the search path decides where they apply.
 *
 * @param current Tables to change.
 * @param target Tables with the wanted definitions.
 * @param options Definitions to drop without a counterpart, and source texts.
 */
export function alignCatalog(
  current: SchemaCatalog,
  target: SchemaCatalog,
  options: AlignmentOptions = {},
): Alignment {
  const kept: AdoptExtraDefinition[] = [];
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
      renameConstraints: [],
      columns: [],
      addConstraints: [],
      addIndexes: [],
      addForeignKeys: [],
    };
    const keep = (definition: string, text: string): void => {
      kept.push({ table: name, definition, text });
    };
    alignConstraints(from, wanted, replaceForeignKeys, options.constraintTexts, out, keep);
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
      ...each((out, alter) => out.renameConstraints.map((clause) => `${alter} ${clause}`)),
      ...each((out, alter) => out.columns.map((clause) => `${alter} ${clause}`)),
      ...each((out, alter) => out.addConstraints.map((clause) => `${alter} ${clause}`)),
      ...each((out) => out.addIndexes),
      ...each((out, alter) => out.addForeignKeys.map((clause) => `${alter} ${clause}`)),
    ],
    kept,
  };
}
