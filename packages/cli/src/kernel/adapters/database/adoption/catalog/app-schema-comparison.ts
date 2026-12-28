/**
 * @module kernel/adapters/database/adoption/catalog/app-schema-comparison
 *
 * Compares the migration that `db adopt` generates with the tables of the live database. What the
 * database lacks stops the command. What only the database has is taken over or named.
 */

import type { CatalogDifference } from '../../../../application/database/adopt-schema-plan.ts';
import { quoteIdentifier } from '../drizzle/schema-code.ts';
import { alignCatalog } from './catalog-alignment.ts';
import type { OutsideReference } from './catalog-dependencies.ts';
import {
  type CatalogColumn,
  type CatalogTable,
  OWN_SEQUENCE,
  type SchemaCatalog,
} from './schema-catalog.ts';
import type { CatalogInspector, ShadowSchema } from './shadow-schema.ts';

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
  /** What the migration needs from the database and does not create. */
  readonly outside: readonly OutsideReference[];
}

const PRISMA_JOURNAL = '_prisma_migrations';
/** Tables that belong to a migration tool. */
const TOOL_TABLES = new Set([PRISMA_JOURNAL, '__ns_migrations', '__ns_seeds']);
/** The tables of the comparison are in a shadow schema, so they have no rows. */
const EMPTY_TABLES = { emptyTables: true } as const;
/** Statements for a generated column also drop its indexes, which the next round adds. */
const MAX_ROUNDS = 3;

type Report = (difference: Omit<CatalogDifference, 'space'>) => void;

interface Reports {
  readonly conflict: Report;
  readonly fromDatabase: Report;
  readonly onlyInDatabase: Report;
}

type Differences = Pick<AppSchemaComparison, 'conflicts' | 'fromDatabase' | 'onlyInDatabase'>;

/** Collect the differences that `compare` reports. */
function collect(compare: (report: Reports) => void): Differences {
  const conflicts: CatalogDifference[] = [];
  const fromDatabase: CatalogDifference[] = [];
  const onlyInDatabase: CatalogDifference[] = [];
  const reportTo = (list: CatalogDifference[]): Report => (difference) => {
    list.push({ space: 'public', ...difference });
  };
  compare({
    conflict: reportTo(conflicts),
    fromDatabase: reportTo(fromDatabase),
    onlyInDatabase: reportTo(onlyInDatabase),
  });
  return { conflicts, fromDatabase, onlyInDatabase };
}

/** Whether a value comes from a sequence that belongs to the column. */
function countsUp(value: string | undefined): boolean {
  return value === OWN_SEQUENCE || value?.endsWith(' AS IDENTITY') === true;
}

/** Default or generation clause of a column. */
function valueOf(column: CatalogColumn | undefined): string | undefined {
  return column?.generated ?? column?.default;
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
    if (actual.collation !== column.collation) {
      report.fromDatabase({
        table,
        part: `collation of ${part}`,
        ...(column.collation === undefined ? {} : { expected: column.collation }),
        ...(actual.collation === undefined ? {} : { actual: actual.collation }),
      });
    }
    const wanted = valueOf(column);
    const found = valueOf(actual);
    if (wanted === found) continue;
    const difference = {
      table,
      part: `default of ${part}`,
      ...(wanted === undefined ? {} : { expected: wanted }),
      ...(found === undefined ? {} : { actual: found }),
    };
    // The code of a table cannot say that a column counts up in another way than its schema.
    (found === undefined || countsUp(wanted) || countsUp(found)
      ? report.conflict
      : report.fromDatabase)(difference);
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
  for (const name of live.enums.keys()) {
    if (!expected.enums.has(name)) report.onlyInDatabase({ part: `enum ${quoteIdentifier(name)}` });
  }
}

/** Report the enums, and what the database attaches to the tables. */
function compareObjects(expected: SchemaCatalog, live: SchemaCatalog, report: Reports): void {
  compareEnums(expected, live, report);
  for (const [name, { attachments, constraints }] of live.tables) {
    if (!expected.tables.has(name)) continue;
    for (const part of attachments) report.onlyInDatabase({ table: name, part });
    for (const [constraint, { definition, references }] of constraints) {
      if (references === undefined || expected.tables.has(references)) continue;
      report.onlyInDatabase({
        table: name,
        part: `constraint ${quoteIdentifier(constraint)}`,
        actual: definition,
      });
    }
  }
}

function compareTables(expected: SchemaCatalog, live: SchemaCatalog, report: Reports): void {
  for (const [name, table] of expected.tables) {
    const actual = live.tables.get(name);
    if (!actual) {
      report.conflict({ table: name, expected: 'table' });
      continue;
    }
    compareColumns(name, table, actual, report);
    compareDefinitions(
      name,
      'constraint',
      constraintTexts(table),
      constraintTexts(actual),
      report,
    );
    compareDefinitions(name, 'index', table.indexes, actual.indexes, report);
  }
}

/** Keep the tables of the schema, without the foreign keys that point to other tables. */
function selectAppTables(live: SchemaCatalog, expected: SchemaCatalog): SchemaCatalog {
  const tables = new Map<string, CatalogTable>();
  for (const [name, table] of live.tables) {
    if (!expected.tables.has(name)) continue;
    const constraints = new Map(table.constraints);
    for (const [constraint, { references }] of table.constraints) {
      if (references !== undefined && !expected.tables.has(references)) {
        constraints.delete(constraint);
      }
    }
    tables.set(name, { ...table, constraints });
  }
  return { ...live, tables };
}

/**
 * Use the text of the live database for each definition of `schema` that `same` accepts.
 *
 * PostgreSQL can write a condition in another way after it reads its own text, such as
 * `IN (...)` on a `varchar` column, so equal definitions can have different texts.
 */
function useLiveTexts(
  schema: SchemaCatalog,
  live: SchemaCatalog,
  same: (table: string, read: (table: CatalogTable) => string | undefined) => boolean,
): SchemaCatalog {
  const tables = new Map<string, CatalogTable>();
  for (const [name, table] of schema.tables) {
    const actual = live.tables.get(name);
    const columns = new Map(table.columns);
    for (const [column, found] of actual?.columns ?? []) {
      const own = columns.get(column);
      if (!own || !same(name, ({ columns }) => valueOf(columns.get(column)))) continue;
      columns.set(column, { ...own, default: found.default, generated: found.generated });
    }
    const constraints = new Map(table.constraints);
    for (const [constraint, found] of actual?.constraints ?? []) {
      if (!constraints.has(constraint)) continue;
      if (same(name, (from) => from.constraints.get(constraint)?.definition)) {
        constraints.set(constraint, found);
      }
    }
    const indexes = new Map(table.indexes);
    for (const [index, found] of actual?.indexes ?? []) {
      if (!indexes.has(index)) continue;
      if (same(name, ({ indexes }) => indexes.get(index))) indexes.set(index, found);
    }
    tables.set(name, { ...table, columns, constraints, indexes });
  }
  return { ...schema, tables };
}

interface TakeOver {
  readonly statements: readonly string[];
  /** Definitions of the shadow schema after the statements. */
  readonly result: SchemaCatalog;
  readonly complete: boolean;
}

/** Give the tables of a shadow schema the definitions of the live database. */
async function takeOver(
  shadow: ShadowSchema,
  current: SchemaCatalog,
  live: SchemaCatalog,
): Promise<TakeOver> {
  const statements: string[] = [];
  let result = current;
  let next = alignCatalog(current, live, EMPTY_TABLES).statements;
  for (let round = 0; round < MAX_ROUNDS && next.length > 0; round++) {
    await shadow.run(next);
    statements.push(...next);
    result = await shadow.read();
    // Each definition that was different comes from the text of the live database now.
    next = alignCatalog(useLiveTexts(result, live, () => true), live, EMPTY_TABLES).statements;
  }
  return { statements, result, complete: next.length === 0 };
}

async function createShadow(
  inspector: CatalogInspector,
  statements: readonly string[],
): Promise<ShadowSchema> {
  const shadow = await inspector.shadow();
  await shadow.run(statements);
  return shadow;
}

/**
 * Compare the generated migration with the schema `public` of the live database.
 *
 * @param inspector Inspection of the live database.
 * @param options Statements of the generated migration, names of its tables, and a test for the tables
 *   that a plugin owns. With `needsTables`, a database with only other tables is a difference.
 */
export async function compareAppSchema(
  inspector: CatalogInspector,
  options: {
    readonly statements: readonly string[];
    readonly tables: readonly string[];
    readonly isPluginTable: (table: string) => boolean;
    readonly needsTables?: boolean;
  },
): Promise<AppSchemaComparison> {
  const catalog = await inspector.read('public');
  const known = new Set(options.tables);
  const { onlyInDatabase: others } = collect((report) => {
    for (const name of catalog.tables.keys()) {
      if (!known.has(name) && !TOOL_TABLES.has(name) && !options.isPluginTable(name)) {
        report.onlyInDatabase({ table: name, actual: 'table' });
      }
    }
    for (const part of catalog.objects) report.onlyInDatabase({ part });
  });
  const none = { conflicts: [], fromDatabase: [], statements: [], outside: [] };
  const shadow = await createShadow(inspector, options.statements);
  const expected = await shadow.read();
  const isUsed =
    [...catalog.tables.keys()].some((name) =>
      name === PRISMA_JOURNAL || !TOOL_TABLES.has(name) && !options.isPluginTable(name)
    ) || [...expected.enums.keys()].some((name) => catalog.enums.has(name));
  if (
    !options.tables.some((name) => catalog.tables.has(name)) && !(options.needsTables && isUsed)
  ) {
    return {
      ...none,
      database: 'empty',
      onlyInDatabase: others,
      outside: await shadow.outsideReferences(),
    };
  }

  const live = selectAppTables(catalog, expected);
  const compare = (schema: SchemaCatalog): Differences => {
    const found = collect((report) => {
      compareObjects(schema, catalog, report);
      compareTables(schema, live, report);
    });
    return { ...found, onlyInDatabase: [...others, ...found.onlyInDatabase] };
  };
  const differences = compare(expected);
  if (differences.conflicts.length > 0) return { ...none, database: 'differs', ...differences };

  let last = shadow;
  let taken = await takeOver(shadow, expected, live);
  // A definition that comes out the same from the text of the database only differs in its text.
  const { tables } = taken.result;
  const compared = useLiveTexts(expected, live, (table, read) => {
    const before = expected.tables.get(table);
    const after = tables.get(table);
    return before !== undefined && after !== undefined && read(before) === read(after);
  });
  const needed = alignCatalog(compared, live, EMPTY_TABLES).statements;
  if (needed.length !== alignCatalog(expected, live, EMPTY_TABLES).statements.length) {
    last = await createShadow(inspector, options.statements);
    taken = await takeOver(last, compared, live);
  }
  const { fromDatabase, onlyInDatabase } = compare(compared);
  return taken.complete
    ? {
      ...none,
      database: 'matches',
      fromDatabase,
      onlyInDatabase,
      statements: taken.statements,
      outside: await last.outsideReferences(),
    }
    // The migration cannot take these definitions over.
    : { ...none, database: 'differs', conflicts: fromDatabase, onlyInDatabase };
}
