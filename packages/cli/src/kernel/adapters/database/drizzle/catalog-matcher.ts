/**
 * @module kernel/adapters/database/drizzle/catalog-matcher
 *
 * Expected-catalog builders and live `matchesCatalog(namespace, catalogRows)`
 * comparator for `@netscript/database-drizzle-postgres/migrations`.
 */

import { basename, join, resolve } from '@std/path';
import {
  migrationDigest,
  type MigrationSpace,
  splitSqlForDialect,
} from '@netscript/database-drizzle/migrations';
import type { DbEngine } from '../../../domain/db-engine.ts';
import type { CatalogDifference } from '../../../application/database/adopt-schema-plan.ts';
import { DB_CLI_EXIT_CODES, DbCliExitError } from '../../../domain/errors/db-cli-exit-codes.ts';
import { parseMigrationsModule, parseSpaceFile } from './fast-schema-parser.ts';
import { findPluginAdoptSpace } from './plugin-adopt-catalog.ts';
import { maskSql, splitBrackets } from './source-text.ts';

/** Expected table -> column -> `{ typeNorm, notNull }` catalog model. */
export type ExpectedSpaceCatalog = ReadonlyMap<
  string,
  ReadonlyMap<string, { readonly typeNorm: string; readonly notNull: boolean }>
>;

/** Loaded workspace space metadata ready for `MigrationPort` and catalog matching. */
export interface LoadedWorkspaceSpace {
  readonly space: MigrationSpace;
  readonly dir: string;
  readonly expectedCatalog?: ExpectedSpaceCatalog;
  /** Tables in the namespace that belong to other software. */
  readonly unmanagedTables: readonly string[];
}

/** Journal of Prisma. It stays in `public` of an adopted database. */
const PRISMA_JOURNAL = '_prisma_migrations';

const INTERNAL_TABLES = new Set(['__ns_migrations', '__ns_seeds']);

function isInternalTableName(rel: string): boolean {
  return INTERNAL_TABLES.has(rel) ||
    rel.endsWith('__ns_migrations') ||
    rel.endsWith('__ns_seeds');
}

function isTableKind(kind: unknown): boolean {
  if (kind == null) return true;
  const k = String(kind).trim().toLowerCase();
  return k === 'r' || k === 'p' || k === 'base table' || k === 'user_table' || k === 'table';
}

/** Names that PostgreSQL reports in another way than they are written. */
const PG_TYPE_ALIASES: Readonly<Record<string, string>> = {
  serial: 'integer',
  int: 'integer',
  int4: 'integer',
  bigserial: 'bigint',
  int8: 'bigint',
  smallserial: 'smallint',
  int2: 'smallint',
  bool: 'boolean',
  float4: 'real',
  float8: 'double precision',
  varchar: 'character varying',
  char: 'character',
  decimal: 'numeric',
  varbit: 'bit varying',
  timestamptz: 'timestamp with time zone',
  timetz: 'time with time zone',
};

/** Normalize PostgreSQL DDL / `format_type()` type names for drift comparison. */
export function normalizePgTypeName(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/ ?\(/g, '(');
  // PostgreSQL does not keep the number of dimensions or their sizes.
  const array = /^(.*?)\s*(?:\[\d*\])+$/.exec(cleaned) ??
    (cleaned.startsWith('_') ? [cleaned, cleaned.slice(1)] : null);
  if (array) return `${normalizePgTypeName(array[1])}[]`;
  const [, name, size, zone] = /^([^(]*)(?:\(([^)]*)\))?(.*)$/.exec(cleaned)!;
  const plain = name
    .replace(/^(?:"?pg_catalog"?|"?public"?)\./, '')
    .replace(/^"(.+)"$/, '$1');
  const full = `${PG_TYPE_ALIASES[plain] ?? plain}${zone}`;
  const limits = size?.replaceAll(' ', '');
  const time = /^(timestamp|time)(?: (with|without) time zone)?$/.exec(full);
  if (time) {
    return `${time[1]}${limits ? `(${limits})` : ''} ${time[2] ?? 'without'} time zone`;
  }
  if (full === 'numeric' && limits && !limits.includes(',')) return `numeric(${limits},0)`;
  if ((full === 'character' || full === 'bit') && !limits) return `${full}(1)`;
  return limits ? `${full}(${limits})` : full;
}

/** Normalize DDL and live catalog type names consistently for any supported Drizzle dialect. */
export function normalizeTypeNameForDialect(raw: string, dialect: DbEngine): string {
  if (dialect === 'postgres') return normalizePgTypeName(raw);
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s+\(/g, '(');
  if (dialect === 'mysql') {
    if (cleaned === 'serial') return 'bigint unsigned';
    if (cleaned === 'integer' || cleaned === 'int' || /^int\(\d+\)$/.test(cleaned)) return 'int';
    if (cleaned === 'bigint' || /^bigint\(\d+\)$/.test(cleaned)) return 'bigint';
    if (cleaned === 'smallint' || /^smallint\(\d+\)$/.test(cleaned)) return 'smallint';
    if (cleaned === 'boolean' || cleaned === 'bool' || cleaned === 'tinyint(1)') {
      return 'tinyint(1)';
    }
    const dec = /^(?:decimal|numeric)\((\d+)\s*,\s*(\d+)\)$/.exec(cleaned);
    if (dec) return `decimal(${dec[1]},${dec[2]})`;
    return cleaned;
  }
  if (dialect === 'mssql') {
    if (cleaned === 'integer' || cleaned === 'int') return 'int';
    if (cleaned === 'boolean' || cleaned === 'bit') return 'bit';
    if (cleaned === 'datetime2') return 'datetime2(7)';
    const dec = /^(?:decimal|numeric)\((\d+)\s*,\s*(\d+)\)$/.exec(cleaned);
    if (dec) return `decimal(${dec[1]},${dec[2]})`;
    return cleaned.replace(/\(\s*max\s*\)/, '(max)');
  }
  // SQLite / Turso dynamic affinities
  if (cleaned.includes('int')) return 'integer';
  if (cleaned.includes('char') || cleaned.includes('clob') || cleaned.includes('text')) {
    return 'text';
  }
  if (cleaned.includes('blob')) return 'blob';
  if (cleaned.includes('real') || cleaned.includes('floa') || cleaned.includes('doub')) {
    return 'real';
  }
  return cleaned || 'text';
}

/** Parse expected tables & columns from a space's `snapshot.json`. */
export function parseExpectedCatalogFromSnapshot(
  snapshotRaw: string,
  dialect: DbEngine = 'postgres',
): ExpectedSpaceCatalog {
  const parsed = JSON.parse(snapshotRaw) as {
    tables?: Record<
      string,
      { columns?: Record<string, { type?: string; notNull?: boolean }> }
    >;
  };
  const tables = new Map<
    string,
    Map<string, { readonly typeNorm: string; readonly notNull: boolean }>
  >();
  for (const [tableName, spec] of Object.entries(parsed.tables ?? {})) {
    const cols = new Map<
      string,
      { readonly typeNorm: string; readonly notNull: boolean }
    >();
    for (const [colName, colSpec] of Object.entries(spec.columns ?? {})) {
      cols.set(colName, {
        typeNorm: normalizeTypeNameForDialect(colSpec.type ?? 'text', dialect),
        notNull: Boolean(colSpec.notNull),
      });
    }
    tables.set(tableName, cols);
  }
  return tables;
}

/** Join the text of all migrations. The last statement of a file may end without a semicolon. */
export function joinMigrations(migrations: readonly { readonly sql: string }[]): string {
  return migrations.map(({ sql }) => sql).join('\n;\n');
}

/** Parse expected tables & columns from canonical `CREATE TABLE` and `ALTER TABLE ... ADD COLUMN` SQL DDL. */
export function parseExpectedCatalogFromDdl(
  ddlSql: string,
  dialect: DbEngine = 'postgres',
): ExpectedSpaceCatalog {
  const tables = new Map<
    string,
    Map<string, { readonly typeNorm: string; readonly notNull: boolean }>
  >();
  for (const stmt of splitSqlForDialect(dialect, ddlSql)) {
    const trimmedStmt = stmt.trim().replace(
      /^IF\s+OBJECT_ID\s*\([^)]*\)\s+IS\s+NULL\s+/i,
      '',
    );
    const createHead =
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:["`[]?[a-zA-Z_][a-zA-Z0-9_]*["`\]]?\.)?["`[]?([a-zA-Z_][a-zA-Z0-9_]*)["`\]]?\s*\(/i
        .exec(trimmedStmt);
    const createBody = createHead
      ? extractBalancedParens(trimmedStmt, createHead[0].length - 1)
      : undefined;
    if (createHead && createBody !== undefined) {
      const cols = new Map<
        string,
        { readonly typeNorm: string; readonly notNull: boolean }
      >();
      const pkCols = new Set<string>();
      for (const part of splitTopLevelComma(createBody)) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const pkConstraint =
          /^(?:CONSTRAINT\s+["`[]?[^"`\]\s]+["`\]]?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(
            trimmed,
          );
        if (pkConstraint) {
          for (const rawCol of pkConstraint[1].split(',')) {
            const col = rawCol.trim().replace(/^["`[]|["`\]]$/g, '');
            if (col) pkCols.add(col);
          }
          continue;
        }
        if (
          /^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK|INDEX|KEY)\b/i.test(
            trimmed,
          )
        ) {
          continue;
        }
        const colMatch =
          /^["`[]?([a-zA-Z_][a-zA-Z0-9_]*)["`\]]?\s+([a-zA-Z_][a-zA-Z0-9_\s(),[\]]*?)(?:\s+(?:PRIMARY\s+KEY|NOT\s+NULL|NULL|DEFAULT|UNIQUE|REFERENCES|CHECK|CONSTRAINT|COLLATE|AUTO_INCREMENT|AUTOINCREMENT|IDENTITY)\b|$)/i
            .exec(trimmed);
        if (!colMatch) continue;
        cols.set(colMatch[1], {
          typeNorm: normalizeTypeNameForDialect(colMatch[2].trim(), dialect),
          notNull: /\bNOT\s+NULL\b/i.test(trimmed) ||
            /\bPRIMARY\s+KEY\b/i.test(trimmed),
        });
      }
      for (const pkCol of pkCols) {
        const existing = cols.get(pkCol);
        if (existing && !existing.notNull) {
          cols.set(pkCol, { typeNorm: existing.typeNorm, notNull: true });
        }
      }
      tables.set(createHead[1], cols);
      continue;
    }

    const alterMatch =
      /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:["`[]?[a-zA-Z_][a-zA-Z0-9_]*["`\]]?\.)?["`[]?([a-zA-Z_][a-zA-Z0-9_]*)["`\]]?\s+([\s\S]+)$/i
        .exec(trimmedStmt);
    if (!alterMatch) continue;
    const cols = tables.get(alterMatch[1]);
    if (!cols) continue;
    for (const action of splitTopLevelComma(alterMatch[2])) {
      const addMatch =
        /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([a-zA-Z_][a-zA-Z0-9_]*)["`\]]?\s+([a-zA-Z_][a-zA-Z0-9_\s(),[\]]*?)(?:\s+(?:PRIMARY\s+KEY|NOT\s+NULL|NULL|DEFAULT|UNIQUE|REFERENCES|CHECK|CONSTRAINT|COLLATE|AUTO_INCREMENT|AUTOINCREMENT|IDENTITY)\b|$)/i
          .exec(action.trim());
      if (!addMatch) continue;
      cols.set(addMatch[1], {
        typeNorm: normalizeTypeNameForDialect(addMatch[2].trim(), dialect),
        notNull: /\bNOT\s+NULL\b/i.test(action) ||
          /\bPRIMARY\s+KEY\b/i.test(action),
      });
    }
  }
  return tables;
}

/** Text between the bracket at `openIndex` and the one that closes it. */
export function extractBalancedParens(text: string, openIndex: number): string | undefined {
  if (text[openIndex] !== '(') return undefined;
  const { close } = splitBrackets(maskSql(text), openIndex);
  return close < text.length ? text.slice(openIndex + 1, close) : undefined;
}

/** Split a list at its commas, but not inside brackets, strings and quoted names. */
function splitTopLevelComma(text: string): readonly string[] {
  return splitBrackets(maskSql(`(${text}\n)`), 0).parts.map(({ start, end }) =>
    text.slice(start - 1, end - 1)
  );
}

type CatalogColumns = ReadonlyMap<string, { readonly typeNorm: string; readonly notNull: boolean }>;

function readLiveCatalog(
  catalogRows: readonly Record<string, unknown>[],
  dialect: DbEngine,
): ReadonlyMap<string, CatalogColumns> {
  const tables = new Map<string, Map<string, { typeNorm: string; notNull: boolean }>>();
  for (const row of catalogRows) {
    if (!isTableKind(row.kind)) continue;
    const rel = row.rel == null ? undefined : String(row.rel);
    if (!rel || isInternalTableName(rel)) continue;
    const cols = tables.get(rel) ?? new Map();
    tables.set(rel, cols);
    if (row.col == null) continue;
    cols.set(String(row.col), {
      typeNorm: normalizeTypeNameForDialect(String(row.typ ?? ''), dialect),
      notNull: Boolean(row.not_null),
    });
  }
  return tables;
}

/**
 * Compare the live catalog rows of one space with its expected tables and columns.
 *
 * @param unmanagedTables Tables that are in the namespace and do not count as a difference.
 */
export function diffSpaceCatalog(
  space: string,
  expected: ExpectedSpaceCatalog,
  catalogRows: readonly Record<string, unknown>[],
  dialect: DbEngine = 'postgres',
  unmanagedTables: readonly string[] = [],
): readonly CatalogDifference[] {
  const live = readLiveCatalog(catalogRows, dialect);
  const differences: CatalogDifference[] = [];
  const describe = (
    column: { readonly typeNorm: string; readonly notNull: boolean } | undefined,
  ): string | undefined => column && `${column.typeNorm}${column.notNull ? ' NOT NULL' : ''}`;
  for (const table of new Set([...expected.keys(), ...live.keys()])) {
    const wanted = expected.get(table);
    const found = live.get(table);
    if (!wanted && unmanagedTables.includes(table)) continue;
    if (!wanted || !found) {
      differences.push({
        space,
        table,
        ...(wanted ? { expected: 'table' } : { actual: 'table' }),
      });
      continue;
    }
    for (const name of new Set([...wanted.keys(), ...found.keys()])) {
      const left = describe(wanted.get(name));
      const right = describe(found.get(name));
      if (left === right) continue;
      differences.push({
        space,
        table,
        part: `column "${name}"`,
        ...(left === undefined ? {} : { expected: left }),
        ...(right === undefined ? {} : { actual: right }),
      });
    }
  }
  return differences;
}

/**
 * Build a concrete `matchesCatalog` callback for any Drizzle migration store.
 *
 * @param expectedBySpace Expected tables by space ID and by namespace.
 * @param dialect Database engine.
 * @param options Tables that do not count by space ID, and a receiver for what differs in a space.
 */
export function buildMatchesCatalogCallback(
  expectedBySpace: ReadonlyMap<string, ExpectedSpaceCatalog>,
  dialect: DbEngine = 'postgres',
  options: {
    readonly unmanagedTables?: ReadonlyMap<string, readonly string[]>;
    readonly onDifferences?: (space: string, differences: readonly CatalogDifference[]) => void;
  } = {},
): (
  namespace: string,
  catalogRows: readonly Record<string, unknown>[],
) => boolean {
  return (namespace, catalogRows) => {
    const space = namespace.endsWith('__') ? namespace.slice(0, -2) : namespace;
    const expected = expectedBySpace.get(namespace) ?? expectedBySpace.get(space);
    if (!expected) return true;
    const unmanagedTables = options.unmanagedTables?.get(space);
    const differences = diffSpaceCatalog(space, expected, catalogRows, dialect, unmanagedTables);
    if (differences.length > 0) options.onDifferences?.(space, differences);
    return differences.length === 0;
  };
}

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

function inferEngineFromWorkspaceDir(workspaceDir: string, explicit?: DbEngine): DbEngine {
  if (explicit) return explicit;
  const dir = basename(resolve(workspaceDir)).toLowerCase();
  if (dir === 'mysql' || dir === 'mssql' || dir === 'sqlite' || dir === 'turso') return dir;
  return 'postgres';
}

/** Discover and load all workspace spaces under `database/<engine>/spaces/`. */
export async function loadWorkspaceSpaces(
  workspaceDir: string,
  options: {
    readonly engine?: DbEngine;
    readonly includePluginSpaces?: readonly string[];
  } = {},
): Promise<readonly LoadedWorkspaceSpace[]> {
  const engine = inferEngineFromWorkspaceDir(workspaceDir, options.engine);
  const prefixed = engine === 'mysql' || engine === 'sqlite' || engine === 'turso';
  const spacesRoot = join(resolve(workspaceDir), 'spaces');
  const loaded: LoadedWorkspaceSpace[] = [];
  const seen = new Set<string>();

  const dirs: string[] = [];
  try {
    for await (const entry of Deno.readDir(spacesRoot)) {
      if (entry.isDirectory) dirs.push(entry.name);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  dirs.sort();

  for (const dirName of dirs) {
    const dir = join(spacesRoot, dirName);
    const ownSpace = await readTextIfExists(join(dir, 'space.ts'));
    const spacePath = join(dir, ownSpace === undefined ? 'space.generated.ts' : 'space.ts');
    const spaceSource = ownSpace ?? await readTextIfExists(spacePath);
    const settings = spaceSource === undefined ? undefined : parseSpaceFile(spaceSource);
    if (settings && settings.problems.length > 0) {
      throw new DbCliExitError(
        DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR,
        settings.problems.map((problem) => `${spacePath}: ${problem}`).join('\n'),
      );
    }
    const migrationsSource = await readTextIfExists(
      join(dir, 'migrations.generated.ts'),
    );
    const snapshotRaw = await readTextIfExists(join(dir, 'snapshot.json'));

    const id = settings?.id ?? dirName;
    const adoptPublic = engine === 'postgres' && id === 'public';
    const migrations = migrationsSource ? parseMigrationsModule(migrationsSource) : [];
    const expectedCatalog = snapshotRaw
      ? parseExpectedCatalogFromSnapshot(snapshotRaw, engine)
      : migrations.length > 0
      ? parseExpectedCatalogFromDdl(
        joinMigrations(migrations),
        engine,
      )
      : undefined;

    loaded.push({
      dir,
      expectedCatalog,
      unmanagedTables: adoptPublic ? [PRISMA_JOURNAL, ...settings?.unmanagedTables ?? []] : [],
      space: {
        id,
        namespace: prefixed ? `${id}__` : id,
        dialect: engine,
        ...(adoptPublic ? { adoptPublic } : {}),
        dependsOn: settings?.dependsOn ?? [],
        extensions: [],
        migrations,
      },
    });
    seen.add(id);
  }

  for (const pluginSpaceId of options.includePluginSpaces ?? []) {
    if (seen.has(pluginSpaceId)) continue;
    const spec = findPluginAdoptSpace(pluginSpaceId);
    if (!spec) continue;
    const migrations = await Promise.all(
      spec.migrations.map(async (m) => ({
        id: m.id,
        sql: m.sql,
        digest: await migrationDigest(m.sql),
      })),
    );
    loaded.push({
      dir: workspaceDir,
      unmanagedTables: [],
      expectedCatalog: parseExpectedCatalogFromDdl(
        joinMigrations(spec.migrations),
      ),
      space: {
        id: spec.spaceId,
        namespace: spec.spaceId,
        dialect: 'postgres',
        dependsOn: [],
        extensions: [],
        migrations,
      },
    });
    seen.add(pluginSpaceId);
  }

  return loaded;
}
