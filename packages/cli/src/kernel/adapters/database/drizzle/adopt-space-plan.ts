/**
 * @module kernel/adapters/database/drizzle/adopt-space-plan
 *
 * Plans one plugin space for `netscript db adopt` and finds everything that can stop the plan, so
 * that nothing is written before all of it can succeed.
 *
 * PostgreSQL itself says what a space has to look like: the migrations of the plugin run in a
 * temporary schema of a transaction that is always rolled back.
 */

import { migrationMode } from '@netscript/database-drizzle/control-plane';
import { migrationDigest, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import type {
  AdoptBlocker,
  AdoptCheckViolation,
  AdoptDuplicateTable,
  AdoptIncompatibleColumn,
  AdoptSpacePlan,
  AdoptUnknownColumn,
} from '../../../application/database/adopt-prisma-database.ts';
import type { CatalogDifference } from '../../../application/database/adopt-schema-plan.ts';
import { readTableDependents } from '../adoption/catalog/catalog-dependencies.ts';
import { buildRowProbes } from '../adoption/catalog/row-probes.ts';
import {
  type CatalogColumn,
  type CatalogTable,
  describeColumnKind,
  OWN_SEQUENCE,
  type SchemaCatalog,
} from '../adoption/catalog/schema-catalog.ts';
import { type CatalogInspector, ShadowStatementError } from '../adoption/catalog/shadow-schema.ts';
import { quoteIdentifier } from '../adoption/drizzle/schema-code.ts';
import type { TableWork } from './adopt-lock-notice.ts';
import { rehearse, useSchema } from './adopt-rehearsal.ts';
import { canChangeRows } from './adopt-row-changes.ts';
import {
  buildSpaceReconciliationStatements,
  LEGACY_VALUES_COLUMN,
  legacyColumnCast,
} from './adopt-sql-builder.ts';
import type { PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

const EMPTY: SchemaCatalog = { tables: new Map(), enums: new Map(), objects: [] };

/** One migration of a space with the statements that adopt it. */
export interface AdoptStep {
  readonly id: string;
  readonly digest: string;
  readonly statements: readonly string[];
}

/** Plan of a space with the work in order. */
export interface PlannedSpace {
  readonly plan: AdoptSpacePlan;
  /** Statements that give an adopted space the definitions that it lacks. */
  readonly repairs: readonly string[];
  readonly steps: readonly AdoptStep[];
  /** What the statements do with the rows of the tables. */
  readonly work?: TableWork;
}

/** What stops the command. */
export interface AdoptFindings {
  readonly unknownColumns: AdoptUnknownColumn[];
  readonly incompatibleColumns: AdoptIncompatibleColumn[];
  readonly checkViolations: AdoptCheckViolation[];
  readonly duplicateTables: AdoptDuplicateTable[];
  readonly blockers: AdoptBlocker[];
}

interface PluginMigration {
  readonly id: string;
  readonly sql: string;
  readonly digest: string;
}

/** Read the schema of a space, or an empty catalog when the database does not have it. */
async function readSpaceSchema(
  inspector: CatalogInspector,
  spaceId: string,
): Promise<SchemaCatalog> {
  const found = await inspector.query(
    `SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = '${spaceId}'`,
  );
  return found.length > 0 ? await inspector.read(spaceId) : EMPTY;
}

/**
 * Read how many migrations of the plugin the space has.
 *
 * @returns The number, or `undefined` when the journal does not fit the migrations.
 */
async function readApplied(
  inspector: CatalogInspector,
  spaceId: string,
  inSpace: SchemaCatalog,
  migrations: readonly PluginMigration[],
  block: (message: string) => void,
): Promise<number | undefined> {
  if (!inSpace.tables.has('__ns_migrations')) return 0;
  const journal = new Map(
    (await inspector.query(`SELECT id, digest FROM ${quoteIdentifier(spaceId)}."__ns_migrations"`))
      .map(({ id, digest }) => [String(id), String(digest)]),
  );
  const known = new Set(migrations.map(({ id }) => id));
  const messages: string[] = [];
  for (const id of journal.keys()) {
    if (!known.has(id)) {
      messages.push(
        `The space has the migration "${id}", which this version of the CLI does not know. ` +
          'Use the version of the CLI that belongs to the plugins of this database.',
      );
    }
  }
  let applied = 0;
  for (const [index, { id, digest }] of migrations.entries()) {
    const recorded = journal.get(id);
    if (recorded === undefined) continue;
    if (recorded !== digest) {
      messages.push(
        `The space has another version of the migration "${id}". ` +
          'Use the version of the CLI that belongs to the plugins of this database.',
      );
    } else if (index !== applied) {
      messages.push(`The space has the migration "${id}", but not all migrations before it.`);
    }
    applied = index + 1;
  }
  for (const message of messages) block(message);
  return messages.length > 0 ? undefined : applied;
}

/**
 * Run the migrations of a plugin in an empty schema, and read it after each of them.
 *
 * @returns Nothing when PostgreSQL refuses a statement.
 */
async function readSpaceStates(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
  block: (message: string, table?: string) => void,
): Promise<readonly SchemaCatalog[]> {
  try {
    const shadow = await inspector.shadow();
    const states: SchemaCatalog[] = [];
    for (const { sql } of spec.migrations) {
      await shadow.run(splitPostgresSql(useSchema(spec, sql, shadow.name)));
      states.push(await shadow.read());
    }
    for (const { table, part, object } of await shadow.outsideReferences()) {
      block(`The ${part} needs the ${object}, which the plugin does not create.`, table);
    }
    return states;
  } catch (error) {
    if (!(error instanceof ShadowStatementError)) throw error;
    block(error.message);
    return [];
  }
}

function describeColumn(column: CatalogColumn): string {
  return [
    describeColumnKind(column),
    ...(column.default === undefined ? [] : [`DEFAULT ${column.default}`]),
    ...(column.notNull ? ['NOT NULL'] : []),
  ].join(' ');
}

/** Report the columns whose values the space cannot keep. */
function checkColumns(
  spec: PluginAdoptSpaceSpec,
  live: SchemaCatalog,
  wanted: SchemaCatalog,
  final: SchemaCatalog,
  starts: boolean,
  findings: AdoptFindings,
): boolean {
  const before = findings.unknownColumns.length + findings.incompatibleColumns.length;
  for (const [table, { columns }] of live.tables) {
    for (const [column, found] of columns) {
      const at = { space: spec.spaceId, table, column };
      const expected = wanted.tables.get(table)?.columns.get(column);
      const actualType = describeColumnKind(found);
      if (!expected) {
        // A later migration brings this column, and can only keep an equal one.
        const later = final.tables.get(table)?.columns.get(column);
        if (later) {
          const [actual, target] = [describeColumn(found), describeColumn(later)];
          if (actual !== target) {
            findings.incompatibleColumns.push({ ...at, actualType: actual, expectedType: target });
          }
          continue;
        }
        // An adopted space keeps the columns that a person added.
        if (!starts) continue;
        const legacy = spec.legacyOnlyColumns[table]?.[column];
        // The values go into a new column. An existing one can have other values.
        if (legacy === undefined || columns.has(LEGACY_VALUES_COLUMN)) {
          findings.unknownColumns.push(at);
        } else if (actualType !== legacy) {
          findings.incompatibleColumns.push({ ...at, actualType, expectedType: legacy });
        }
        continue;
      }
      const expectedType = describeColumnKind(expected);
      if (actualType !== expectedType && !legacyColumnCast(column, actualType, expectedType)) {
        findings.incompatibleColumns.push({ ...at, actualType, expectedType });
      } else if (expected.default === OWN_SEQUENCE && found.default !== OWN_SEQUENCE) {
        findings.incompatibleColumns.push({
          ...at,
          actualType: describeColumn(found),
          expectedType: describeColumn(expected),
        });
      }
    }
  }
  return before === findings.unknownColumns.length + findings.incompatibleColumns.length;
}

/** Report what an adopted space lacks and a statement for its tables cannot add. */
function checkParts(
  live: SchemaCatalog,
  wanted: SchemaCatalog,
  block: (message: string, table?: string) => void,
): void {
  const missing = (part: string, table?: string): void =>
    block(`The space recorded its migrations, but its ${part} is missing.`, table);
  for (const [name, { attachments }] of wanted.tables) {
    const found = live.tables.get(name);
    if (!found) missing('table', name);
    else {
      for (const part of attachments) if (!found.attachments.includes(part)) missing(part, name);
    }
  }
  for (const part of wanted.objects) if (!live.objects.includes(part)) missing(part);
  for (const [name, labels] of wanted.enums) {
    if (live.enums.get(name)?.join('\n') !== labels.join('\n')) missing(`enum "${name}"`);
  }
}

/** List the definitions of the plugin that a table of an adopted space does not have. */
function describeDifferences(
  space: string,
  live: SchemaCatalog,
  wanted: SchemaCatalog,
): readonly CatalogDifference[] {
  const differences: CatalogDifference[] = [];
  const texts = ({ columns, constraints, indexes }: CatalogTable): ReadonlyMap<string, string> =>
    new Map([
      ...[...columns].map(([name, column]) =>
        [`column "${name}"`, describeColumn(column)] as const
      ),
      ...[...constraints].map(([name, { definition }]) =>
        [`constraint "${name}"`, definition] as const
      ),
      ...[...indexes].map(([name, definition]) => [`index "${name}"`, definition] as const),
    ]);
  for (const [table, target] of wanted.tables) {
    const found = live.tables.get(table);
    if (!found) continue;
    const actual = texts(found);
    for (const [part, expected] of texts(target)) {
      const text = actual.get(part);
      if (text === expected) continue;
      differences.push({
        space,
        table,
        part,
        expected,
        ...(text === undefined ? {} : { actual: text }),
      });
    }
  }
  return differences;
}

/** Report what has the name of an index of the plugin, because a schema has each name once. */
async function checkIndexNames(
  inspector: CatalogInspector,
  spaceId: string,
  tables: SchemaCatalog['tables'],
  final: SchemaCatalog,
  block: (message: string, table?: string) => void,
): Promise<void> {
  const namesOf = ({ constraints, indexes }: CatalogTable): readonly string[] => [
    ...indexes.keys(),
    ...[...constraints].filter(([, { kind }]) => 'pux'.includes(kind)).map(([name]) => name),
  ];
  const owners = new Map(
    [...final.tables].flatMap(([table, parts]) => namesOf(parts).map((name) => [name, table])),
  );
  const check = (name: string, table?: string): void => {
    const owner = owners.get(name) ?? table;
    if (owner === table) return;
    block(
      `The plugin needs the name "${name}" for an index of the table "${owner}", but ${
        table === undefined ? 'something else' : `an index of the table "${table}"`
      } has this name. Rename it, and run this command again.`,
      table,
    );
  };
  for (const [table, parts] of tables) namesOf(parts).forEach((name) => check(name, table));
  // Tables, views, sequences and composite types share their names with the indexes.
  const others = await inspector.query(`
    SELECT c.relname AS name
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = '${spaceId}' AND c.relkind NOT IN ('i', 'I')
     ORDER BY 1`);
  for (const { name } of others) check(String(name));
}

/** List the columns that only a later migration adds, with the value that each row gets. */
function findNewColumns(
  table: string,
  live: SchemaCatalog,
  wanted: SchemaCatalog,
  final: SchemaCatalog,
): readonly { readonly column: string; readonly value?: string }[] {
  return [...final.tables.get(table)?.columns ?? []].filter(([column]) =>
    !wanted.tables.get(table)?.columns.has(column) && !live.tables.get(table)?.columns.has(column)
  ).map(([column, { type, generated, default: value }]) =>
    generated !== undefined || value === OWN_SEQUENCE
      ? { column }
      : { column, value: `CAST(${value ?? 'NULL'} AS ${type})` }
  );
}

/** Add the rules of the later migrations for the columns whose values are known. */
function mergeRules(
  live: SchemaCatalog,
  wanted: SchemaCatalog,
  final: SchemaCatalog,
): SchemaCatalog {
  const tables = new Map<string, CatalogTable>();
  for (const [name, table] of wanted.tables) {
    const later = final.tables.get(name);
    const unknown = findNewColumns(name, live, wanted, final)
      .filter(({ value }) => value === undefined);
    const usable = (definition: string): boolean =>
      !unknown.some(({ column }) => new RegExp(`(?<![\\w$])${column}(?![\\w$])`).test(definition));
    tables.set(name, {
      ...table,
      columns: new Map([...table.columns].map(([column, definition]) => [column, {
        ...definition,
        notNull: definition.notNull || later?.columns.get(column)?.notNull === true,
      }])),
      constraints: new Map([
        ...[...later?.constraints ?? []].filter(([, { definition }]) => usable(definition)),
        ...table.constraints,
      ]),
      indexes: new Map([
        ...[...later?.indexes ?? []].filter(([, definition]) => usable(definition)),
        ...table.indexes,
      ]),
    });
  }
  return { ...wanted, tables };
}

/**
 * Plan the adoption of one plugin space.
 *
 * @param inspector Inspection of the live database.
 * @param spec Tables and migrations of the plugin.
 * @param inPublic Schema `public` of the live database.
 * @param findings Receives every reason not to run the plan.
 */
export async function planSpace(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
  inPublic: SchemaCatalog,
  findings: AdoptFindings,
): Promise<PlannedSpace> {
  const { spaceId } = spec;
  const block = (message: string, table?: string): void => {
    findings.blockers.push({ space: spaceId, ...(table === undefined ? {} : { table }), message });
  };
  const migrations = await Promise.all(
    spec.migrations.map(async ({ id, sql }) => ({ id, sql, digest: await migrationDigest(sql) })),
  );
  const inSpace = await readSpaceSchema(inspector, spaceId);
  const tablesInPublic = spec.legacyTables.filter((table) => inPublic.tables.has(table));
  const tablesInTargetSchema = spec.tables.filter((table) => inSpace.tables.has(table));
  const base = {
    spaceId,
    tablesInPublic,
    tablesInTargetSchema,
    canonicalDigest: migrations[0]!.digest,
  };
  const idle = (status: AdoptSpacePlan['status']): PlannedSpace => ({
    plan: {
      ...base,
      status,
      w5OnlyTablesToCreate: status === 'not_present' ? [...spec.w5OnlyTables] : [],
      plannedSql: [],
    },
    repairs: [],
    steps: [],
  });
  const applied = await readApplied(inspector, spaceId, inSpace, migrations, block);
  if (applied === undefined) return idle('already_adopted');
  const starts = applied === 0;
  if (starts && tablesInPublic.length === 0 && tablesInTargetSchema.length === 0) {
    return idle('not_present');
  }
  const begun = starts ? 'ready' : 'already_adopted';
  const twice = tablesInPublic.filter((table) => !starts || inSpace.tables.has(table));
  if (twice.length > 0) {
    findings.duplicateTables.push(...twice.map((table) => ({ space: spaceId, table })));
    return idle(begun);
  }
  const unsafe = migrations.find(({ sql }) =>
    migrationMode('postgres', sql).kind !== 'transaction'
  );
  if (unsafe) {
    block(
      `The migration "${unsafe.id}" must run outside a transaction, so this command cannot check ` +
        'or run it.',
    );
    return idle(begun);
  }

  const states = await readSpaceStates(inspector, spec, block);
  if (states.length === 0) return idle(begun);
  const wanted = states[Math.max(applied, 1) - 1]!;
  const final = states.at(-1)!;
  // The migrations say which tables a space has, also the ones that only a later one creates.
  const tables = new Map([...inSpace.tables].filter(([table]) => final.tables.has(table)));
  if (starts) {
    for (const table of tablesInPublic) tables.set(table, inPublic.tables.get(table)!);
  }
  const live: SchemaCatalog = { ...inSpace, tables };
  const pending = migrations.slice(applied);
  const allTables = new Map([...inSpace.tables, ...tables]);
  await checkIndexNames(inspector, spaceId, allTables, final, block);
  if (!starts) checkParts(live, wanted, block);
  if (!checkColumns(spec, live, wanted, final, starts, findings)) return idle(begun);

  const first = buildSpaceReconciliationStatements(spec, {
    ...(starts ? { tablesInPublic } : {}),
    live,
    wanted,
  });
  const later = pending.slice(starts ? 1 : 0).map(({ sql }) => splitPostgresSql(sql));
  const work = [...first.moves, ...first.statements, ...later.flat()];
  // A definition of a later migration is not an addition of the application.
  const kept = first.kept.filter(({ table, definition }) => {
    const target = final.tables.get(table);
    const names = [...(target?.indexes.keys() ?? []), ...(target?.constraints.keys() ?? [])];
    return !names.some((name) => definition.endsWith(` ${quoteIdentifier(name)}`));
  });
  const extraColumns = starts
    ? []
    : [...tables].flatMap(([table, { columns }]) =>
      [...columns].filter(([column]) =>
        !wanted.tables.get(table)?.columns.has(column) &&
        !final.tables.get(table)?.columns.has(column)
      )
        .map(([column, definition]) => ({
          table,
          definition: `column ${quoteIdentifier(column)}`,
          text: describeColumn(definition),
        }))
    );
  const keptDefinitions = [...extraColumns, ...kept];
  const keeps = keptDefinitions.length > 0 ? { keptDefinitions } : {};
  if (work.length === 0) {
    const { plan, ...rest } = idle('already_adopted');
    return { plan: { ...plan, ...keeps }, ...rest };
  }

  const schemaOf = (table: string): string =>
    starts && tablesInPublic.includes(table) ? 'public' : spaceId;
  const rules = later.flat().some((statement) => canChangeRows(statement, final.tables))
    ? wanted
    : mergeRules(live, wanted, final);
  const probes = buildRowProbes(live, rules, (table) => {
    const rows = first.rowsOf(table, schemaOf(table));
    const values = findNewColumns(table, live, wanted, final).flatMap(({ column, value }) =>
      value === undefined ? [] : [`${value} AS ${quoteIdentifier(column)}`]
    );
    return rows === undefined || values.length === 0
      ? rows
      : `(SELECT *, ${values.join(', ')} FROM ${rows} AS "present")`;
  });
  for (const { table, constraint, sql } of probes) {
    const [row] = await inspector.query(sql);
    const offendingRows = Number(row?.cnt ?? 0);
    if (offendingRows > 0) {
      findings.checkViolations.push({ space: spaceId, table, constraint, offendingRows });
    }
  }
  const staying = new Set(kept.map(({ table, definition }) => `${table} ${definition}`));
  for (const change of first.changes) {
    const { table } = change;
    const dependents = await readTableDependents(inspector.query, {
      ...change,
      schema: schemaOf(table),
    });
    for (const { object, foreignKey } of dependents) {
      if (
        foreignKey && tables.has(foreignKey.table) &&
        foreignKey.schema === schemaOf(foreignKey.table) &&
        !staying.has(`${foreignKey.table} constraint ${quoteIdentifier(foreignKey.name)}`)
      ) continue;
      block(
        `The ${object} uses a part of this table that changes. ` +
          'Drop it, run this command, and create it again.',
        table,
      );
    }
  }
  const { refused, work: tableWork } = await rehearse(
    inspector,
    spec,
    { live, wanted, final },
    first,
    later,
  );
  if (refused !== undefined) block(refused);

  const steps = pending.map(({ id, digest }, index) => ({
    id,
    digest,
    statements: starts && index === 0
      ? [...first.moves, ...first.statements]
      : later[starts ? index - 1 : index]!,
  }));
  return {
    plan: {
      ...base,
      status: 'ready',
      w5OnlyTablesToCreate: starts
        ? spec.w5OnlyTables.filter((table) => !inSpace.tables.has(table))
        : [],
      plannedSql: work,
      pendingMigrationIds: steps.map(({ id }) => id),
      ...(starts ? {} : { differences: describeDifferences(spaceId, live, wanted) }),
      ...keeps,
      ...(first.dropped.length > 0 ? { droppedDefinitions: first.dropped } : {}),
    },
    repairs: starts ? [] : first.statements,
    steps,
    ...(tableWork && { work: tableWork }),
  };
}
