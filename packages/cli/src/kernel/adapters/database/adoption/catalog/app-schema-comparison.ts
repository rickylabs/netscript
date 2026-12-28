/**
 * @module kernel/adapters/database/adoption/catalog/app-schema-comparison
 *
 * Compares the migration that `db adopt` generates with the tables of the live database. What the
 * database lacks stops the command. What only the database has is taken over or named.
 */

import type { CatalogDifference } from '../../../../application/database/adopt-schema-plan.ts';
import { quoteIdentifier } from '../drizzle/schema-code.ts';
import { alignCatalog } from './catalog-alignment.ts';
import type { CatalogColumn, CatalogTable, SchemaCatalog } from './schema-catalog.ts';
import type { CatalogInspector } from './shadow-schema.ts';

/** Result of the comparison. */
export interface AppSchemaComparison {
  readonly database: 'matches' | 'empty' | 'differs';
  /** Tables, columns and definitions that the database lacks or has in another type. */
  readonly conflicts: readonly CatalogDifference[];
  /** Definitions that the first migration takes from the database. */
  readonly fromDatabase: readonly CatalogDifference[];
  /** Tables, columns and other objects that only the database has. */
  readonly onlyInDatabase: readonly CatalogDifference[];
  /** Statements that add the definitions from the database to the generated migration. */
  readonly statements: readonly string[];
}

/** Tables that belong to a migration tool. */
const TOOL_TABLES = new Set(['_prisma_migrations', '__ns_migrations', '__ns_seeds']);
/** Statements for a generated column also drop its indexes, which the next round adds. */
const MAX_ROUNDS = 3;

type Report = (difference: Omit<CatalogDifference, 'space'>) => void;

interface Reports {
  readonly conflict: Report;
  readonly fromDatabase: Report;
  readonly onlyInDatabase: Report;
}

function describeColumn({ type, notNull }: CatalogColumn): string {
  return notNull ? `${type} NOT NULL` : type;
}

function compareColumns(
  table: string,
  expected: CatalogTable,
  live: CatalogTable,
  report: Reports,
): void {
  for (const [name, column] of expected.columns) {
    const part = `column ${quoteIdentifier(name)}`;
    const actual = live.columns.get(name);
    if (!actual) {
      report.conflict({ table, part, expected: describeColumn(column) });
      continue;
    }
    if (describeColumn(actual) !== describeColumn(column)) {
      report.conflict({
        table,
        part,
        expected: describeColumn(column),
        actual: describeColumn(actual),
      });
      continue;
    }
    const wanted = column.generated ?? column.default;
    const found = actual.generated ?? actual.default;
    if (wanted === found) continue;
    const difference = {
      table,
      part: `default of ${part}`,
      ...(wanted === undefined ? {} : { expected: wanted }),
      ...(found === undefined ? {} : { actual: found }),
    };
    (found === undefined ? report.conflict : report.fromDatabase)(difference);
  }
  for (const [name, column] of live.columns) {
    if (!expected.columns.has(name)) {
      report.onlyInDatabase({
        table,
        part: `column ${quoteIdentifier(name)}`,
        actual: describeColumn(column),
      });
    }
  }
}

function compareDefinitions(
  table: string,
  what: 'constraint' | 'index',
  expected: ReadonlyMap<string, string>,
  live: ReadonlyMap<string, string>,
  report: Reports,
): void {
  for (const name of new Set([...expected.keys(), ...live.keys()])) {
    const wanted = expected.get(name);
    const found = live.get(name);
    if (wanted === found) continue;
    // The database has the same constraint with another name, which is reported below.
    const renamed = found === undefined &&
      [...live].some(([other, definition]) => definition === wanted && !expected.has(other));
    if (renamed) continue;
    (found === undefined ? report.conflict : report.fromDatabase)({
      table,
      part: `${what} ${quoteIdentifier(name)}`,
      ...(wanted === undefined ? {} : { expected: wanted }),
      ...(found === undefined ? {} : { actual: found }),
    });
  }
}

function constraintTexts({ constraints }: CatalogTable): ReadonlyMap<string, string> {
  return new Map([...constraints].map(([name, { definition }]) => [name, definition]));
}

function compareEnums(expected: SchemaCatalog, live: SchemaCatalog, report: Reports): void {
  for (const [name, labels] of expected.enums) {
    const actual = live.enums.get(name);
    if (actual?.join('\n') === labels.join('\n')) continue;
    report.conflict({
      part: `enum ${quoteIdentifier(name)}`,
      expected: labels.join(', '),
      ...(actual ? { actual: actual.join(', ') } : {}),
    });
  }
}

/** Keep the tables of the schema, without the foreign keys that point to other tables. */
function selectAppTables(
  live: SchemaCatalog,
  expected: SchemaCatalog,
  report: Reports,
): SchemaCatalog {
  const tables = new Map<string, CatalogTable>();
  for (const [name, table] of live.tables) {
    if (!expected.tables.has(name)) continue;
    const constraints = new Map(table.constraints);
    for (const [constraint, { definition, references }] of table.constraints) {
      if (references === undefined || expected.tables.has(references)) continue;
      constraints.delete(constraint);
      report.onlyInDatabase({
        table: name,
        part: `constraint ${quoteIdentifier(constraint)}`,
        actual: definition,
      });
    }
    tables.set(name, { ...table, constraints });
  }
  return { ...live, tables };
}

/**
 * Use the text of the live database for the checks and indexes that the statements created from it.
 *
 * PostgreSQL can write a condition in another way after it reads its own text, such as
 * `IN (...)` on a `varchar` column. The condition itself stays the same.
 */
function keepTakenOver(
  schema: SchemaCatalog,
  live: SchemaCatalog,
  statements: readonly string[],
): SchemaCatalog {
  const run = new Set(statements);
  const tables = new Map<string, CatalogTable>();
  for (const [name, table] of schema.tables) {
    const actual = live.tables.get(name);
    const constraints = new Map(table.constraints);
    const indexes = new Map(table.indexes);
    for (const [constraint, found] of actual?.constraints ?? []) {
      const statement = `ALTER TABLE ${quoteIdentifier(name)} ADD CONSTRAINT ${
        quoteIdentifier(constraint)
      } ${found.definition}`;
      if (constraints.has(constraint) && run.has(statement)) constraints.set(constraint, found);
    }
    for (const [index, definition] of actual?.indexes ?? []) {
      if (indexes.has(index) && run.has(definition)) indexes.set(index, definition);
    }
    tables.set(name, { ...table, constraints, indexes });
  }
  return { ...schema, tables };
}

/**
 * Compare the generated migration with the schema `public` of the live database.
 *
 * @param inspector Inspection of the live database.
 * @param options Statements of the generated migration and names of its tables, and a test for the
 *   tables that a plugin owns.
 */
export async function compareAppSchema(
  inspector: CatalogInspector,
  options: {
    readonly statements: readonly string[];
    readonly tables: readonly string[];
    readonly isPluginTable: (table: string) => boolean;
  },
): Promise<AppSchemaComparison> {
  const conflicts: CatalogDifference[] = [];
  const fromDatabase: CatalogDifference[] = [];
  const onlyInDatabase: CatalogDifference[] = [];
  const reportTo = (list: CatalogDifference[]): Report => (difference) => {
    list.push({ space: 'public', ...difference });
  };
  const report: Reports = {
    conflict: reportTo(conflicts),
    fromDatabase: reportTo(fromDatabase),
    onlyInDatabase: reportTo(onlyInDatabase),
  };
  const known = new Set(options.tables);
  const catalog = await inspector.read('public');
  for (const name of catalog.tables.keys()) {
    if (!known.has(name) && !TOOL_TABLES.has(name) && !options.isPluginTable(name)) {
      report.onlyInDatabase({ table: name, actual: 'table' });
    }
  }
  for (const part of catalog.objects) report.onlyInDatabase({ part });
  if (!options.tables.some((name) => catalog.tables.has(name))) {
    return { database: 'empty', conflicts, fromDatabase, onlyInDatabase, statements: [] };
  }

  const shadow = await inspector.shadow();
  await shadow.run(options.statements);
  let expected = await shadow.read();
  const live = selectAppTables(catalog, expected, report);
  compareEnums(expected, live, report);
  for (const [name, table] of expected.tables) {
    const actual = live.tables.get(name);
    if (!actual) {
      report.conflict({ table: name, expected: 'table' });
      continue;
    }
    compareColumns(name, table, actual, report);
    compareDefinitions(name, 'constraint', constraintTexts(table), constraintTexts(actual), report);
    compareDefinitions(name, 'index', table.indexes, actual.indexes, report);
    for (const part of actual.attachments) report.onlyInDatabase({ table: name, part });
  }
  if (conflicts.length > 0) {
    return { database: 'differs', conflicts, fromDatabase, onlyInDatabase, statements: [] };
  }

  const statements: string[] = [];
  let next = alignCatalog(expected, live).statements;
  for (let round = 0; round < MAX_ROUNDS && next.length > 0; round++) {
    await shadow.run(next);
    statements.push(...next);
    expected = keepTakenOver(await shadow.read(), live, statements);
    next = alignCatalog(expected, live).statements;
  }
  if (next.length > 0) {
    // The definitions do not come out the same, so the migration cannot take them over.
    return {
      database: 'differs',
      conflicts: fromDatabase,
      fromDatabase: [],
      onlyInDatabase,
      statements: [],
    };
  }
  return { database: 'matches', conflicts, fromDatabase, onlyInDatabase, statements };
}
