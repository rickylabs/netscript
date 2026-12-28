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
import { parseMigrationsModule } from './fast-schema-parser.ts';
import { findPluginAdoptSpace } from './plugin-adopt-catalog.ts';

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
}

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

/** Normalize PostgreSQL DDL / `format_type()` type names for drift comparison. */
export function normalizePgTypeName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s+\(/g, '(')
    .replace(/^(?:pg_catalog|public)\./, '')
    .replace(/^"([^"]+)"$/, '$1');
  if (cleaned === 'serial' || cleaned === 'int' || cleaned === 'int4') {
    return 'integer';
  }
  if (cleaned === 'bigserial' || cleaned === 'int8') return 'bigint';
  if (cleaned === 'smallserial' || cleaned === 'int2') return 'smallint';
  if (cleaned === 'bool') return 'boolean';
  if (cleaned === 'float4') return 'real';
  if (cleaned === 'float8') return 'double precision';
  if (cleaned === 'timestamptz') return 'timestamp with time zone';
  if (cleaned === 'timestamp') return 'timestamp without time zone';
  const tstzPrec = /^timestamptz\((\d+)\)$/.exec(cleaned);
  if (tstzPrec) return `timestamp(${tstzPrec[1]}) with time zone`;
  const tsNoTzPrec = /^timestamp\((\d+)\)(?:\s+without time zone)?$/.exec(cleaned);
  if (tsNoTzPrec) return `timestamp(${tsNoTzPrec[1]}) without time zone`;
  if (cleaned === 'timetz') return 'time with time zone';
  if (cleaned === 'time') return 'time without time zone';
  const tzPrec = /^timetz\((\d+)\)$/.exec(cleaned);
  if (tzPrec) return `time(${tzPrec[1]}) with time zone`;
  const tNoTzPrec = /^time\((\d+)\)(?:\s+without time zone)?$/.exec(cleaned);
  if (tNoTzPrec) return `time(${tNoTzPrec[1]}) without time zone`;
  const vc = /^varchar\((\d+)\)$/.exec(cleaned);
  if (vc) return `character varying(${vc[1]})`;
  const ch = /^char\((\d+)\)$/.exec(cleaned);
  if (ch) return `character(${ch[1]})`;
  const dec = /^decimal\((\d+)\s*,\s*(\d+)\)$/.exec(cleaned);
  if (dec) return `numeric(${dec[1]},${dec[2]})`;
  const num = /^numeric\((\d+)\s*,\s*(\d+)\)$/.exec(cleaned);
  if (num) return `numeric(${num[1]},${num[2]})`;
  if (cleaned === 'text[]' || cleaned === '_text') return 'text[]';
  return cleaned;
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

function extractBalancedParens(text: string, openIndex: number): string | undefined {
  if (text[openIndex] !== '(') return undefined;
  let depth = 0;
  let inSingle = false;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && text[i - 1] !== '\\') {
      inSingle = !inSingle;
      continue;
    }
    if (inSingle) continue;
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return undefined;
}

function splitTopLevelComma(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && text[i - 1] !== '\\') inSingle = !inSingle;
    else if (!inSingle) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(text.slice(start, i));
        start = i + 1;
      }
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Build a concrete `matchesCatalog` callback for any Drizzle migration store. */
export function buildMatchesCatalogCallback(
  expectedBySpace: ReadonlyMap<string, ExpectedSpaceCatalog>,
  dialect: DbEngine = 'postgres',
): (
  namespace: string,
  catalogRows: readonly Record<string, unknown>[],
) => boolean {
  return (
    namespace: string,
    catalogRows: readonly Record<string, unknown>[],
  ): boolean => {
    const strippedNs = namespace.endsWith('__') ? namespace.slice(0, -2) : namespace;
    const expected = expectedBySpace.get(namespace) ?? expectedBySpace.get(strippedNs);
    if (!expected) return true;

    const liveTables = new Map<
      string,
      Map<string, { typeNorm: string; notNull: boolean }>
    >();
    for (const row of catalogRows) {
      if (!isTableKind(row.kind)) continue;
      const rel = row.rel == null ? undefined : String(row.rel);
      const col = row.col == null ? undefined : String(row.col);
      if (!rel || isInternalTableName(rel)) continue;
      let cols = liveTables.get(rel);
      if (!cols) {
        cols = new Map();
        liveTables.set(rel, cols);
      }
      if (col) {
        cols.set(col, {
          typeNorm: normalizeTypeNameForDialect(String(row.typ ?? ''), dialect),
          notNull: Boolean(row.not_null),
        });
      }
    }

    if (liveTables.size !== expected.size) return false;
    for (const [tableName, expectedCols] of expected.entries()) {
      const liveCols = liveTables.get(tableName);
      if (!liveCols || liveCols.size !== expectedCols.size) return false;
      for (const [colName, expectedCol] of expectedCols.entries()) {
        const liveCol = liveCols.get(colName);
        if (!liveCol) return false;
        if (
          liveCol.typeNorm !== expectedCol.typeNorm ||
          liveCol.notNull !== expectedCol.notNull
        ) {
          return false;
        }
      }
    }
    return true;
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
    const spaceSource = (await readTextIfExists(join(dir, 'space.ts'))) ??
      (await readTextIfExists(join(dir, 'space.generated.ts')));
    const migrationsSource = await readTextIfExists(
      join(dir, 'migrations.generated.ts'),
    );
    const snapshotRaw = await readTextIfExists(join(dir, 'snapshot.json'));

    const id = (spaceSource
      ? /defineDbSpace\s*\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]/.exec(
        spaceSource,
      )?.[1]
      : undefined) ?? dirName;
    const dependsOn: string[] = [];
    const depsMatch = spaceSource ? /dependsOn\s*:\s*\[([^\]]*)\]/s.exec(spaceSource) : null;
    if (depsMatch) {
      for (const m of depsMatch[1].matchAll(/['"`]([A-Za-z0-9_]+)['"`]/g)) {
        dependsOn.push(m[1]);
      }
    }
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
      space: {
        id,
        namespace: prefixed ? `${id}__` : id,
        dialect: engine,
        ...(engine === 'postgres' && id === 'public' ? { adoptPublic: true } : {}),
        dependsOn,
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
