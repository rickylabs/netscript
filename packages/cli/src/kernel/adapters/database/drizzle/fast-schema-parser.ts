/**
 * @module kernel/adapters/database/drizzle/fast-schema-parser
 *
 * Zero-dependency structural parsers for Drizzle `schema.ts`, `space.ts`,
 * `migrations.generated.ts`, and space DAG cycle detection. Used by the
 * `< 200 ms` offline `db check` fast path.
 */

import type { DbEngine } from '../../../domain/db-engine.ts';

const ENCODER = new TextEncoder();

/** Single parsed migration entry from `migrations.generated.ts`. */
export interface ParsedMigrationEntry {
  readonly id: string;
  readonly sql: string;
  readonly digest: string;
}

/** Detailed parse result including malformed entry count (never silently dropped). */
export interface ParsedMigrationsModuleResult {
  readonly entries: readonly ParsedMigrationEntry[];
  readonly malformedCount: number;
}

/** Finding shape emitted by dependency graph validation. */
export interface DependencyGraphFinding {
  readonly code: 'dependency_cycle' | 'unknown_dependency';
  readonly space: string;
  readonly message: string;
}

const PG_CORE_COLUMN_BUILDERS = [
  'serial',
  'bigserial',
  'smallserial',
  'int',
  'tinyint',
  'mediumint',
  'integer',
  'bigint',
  'smallint',
  'varchar',
  'nvarchar',
  'nchar',
  'text',
  'char',
  'boolean',
  'datetime',
  'datetime2',
  'timestamp',
  'timestamptz',
  'time',
  'date',
  'interval',
  'numeric',
  'decimal',
  'real',
  'float',
  'doublePrecision',
  'uuid',
  'jsonb',
  'json',
  'bytea',
  'blob',
  'varbinary',
  'inet',
  'cidr',
  'macaddr',
  'macaddr8',
  'point',
  'line',
  'geometry',
  'vector',
  'halfvec',
  'sparsevec',
  'bit',
] as const;

/** Normalize SQL newlines identically to `@netscript/database-drizzle/migrations`. */
export function normalizeFastSql(sql: string): string {
  return sql.replaceAll('\r\n', '\n');
}

/** Make PostgreSQL `CREATE SCHEMA "<ns>";` idempotent for NetScript migration runner commits. */
export function normalizeGeneratedMigrationSql(engine: DbEngine, sqlText: string): string {
  if (engine !== 'postgres') return sqlText;
  return sqlText.replace(
    /^(\s*)CREATE\s+SCHEMA\s+(?!IF\s+NOT\s+EXISTS\b)("?[a-zA-Z_][a-zA-Z0-9_]*"?\s*;)/gim,
    '$1CREATE SCHEMA IF NOT EXISTS $2',
  );
}

/** Compute SHA-256 hex digest matching `migrationDigest` with zero third-party deps. */
export async function fastMigrationDigest(sql: string): Promise<string> {
  const bytes = ENCODER.encode(normalizeFastSql(sql));
  const buffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(
    new Uint8Array(buffer),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}

/** Extract the first capture group from a regex match. */
export function extractQuotedString(
  source: string,
  pattern: RegExp,
): string | undefined {
  return pattern.exec(source)?.[1];
}

/** Parse `dependsOn: [...]` space identifiers from `space.ts`. */
export function parseDependsOn(source: string): string[] {
  const match = /dependsOn\s*:\s*\[([^\]]*)\]/s.exec(source);
  if (!match) return [];
  const deps: string[] = [];
  for (const m of match[1].matchAll(/['"`]([A-Za-z0-9_]+)['"`]/g)) {
    deps.push(m[1]);
  }
  return deps;
}

function unescapeJsString(raw: string, quote: string): string {
  if (quote === '"') {
    try {
      return JSON.parse(`"${raw}"`);
    } catch {
      return raw;
    }
  }
  return raw
    .replaceAll('\\n', '\n')
    .replaceAll('\\r', '\r')
    .replaceAll('\\t', '\t')
    .replaceAll(`\\${quote}`, quote)
    .replaceAll('\\\\', '\\');
}

/** Advance past a JS string literal starting at `index` (returns index of closing quote). */
function scanJsStringEnd(source: string, start: number): number {
  const quote = source[start];
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === quote) return i;
  }
  return source.length - 1;
}

/** Extract top-level `{ ... }` object literals inside the exported array, string- and comment-aware. */
function extractTopLevelArrayObjects(source: string): string[] {
  const assignIdx = source.search(/\bexport\s+const\s+\w+[^=]*=\s*\[/);
  const searchFrom = assignIdx >= 0 ? source.indexOf('=', assignIdx) : 0;
  const bracketIdx = source.indexOf('[', searchFrom);
  if (bracketIdx < 0) return [];

  const objects: string[] = [];
  let bracketDepth = 0;
  let braceDepth = 0;
  let objStart = -1;

  for (let i = bracketIdx; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2);
      i = nl < 0 ? source.length : nl;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i = scanJsStringEnd(source, i);
      continue;
    }
    if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      bracketDepth--;
      if (bracketDepth === 0) break;
    } else if (ch === '{') {
      if (bracketDepth === 1 && braceDepth === 0) objStart = i + 1;
      braceDepth++;
    } else if (ch === '}') {
      braceDepth--;
      if (bracketDepth === 1 && braceDepth === 0 && objStart >= 0) {
        objects.push(source.slice(objStart, i));
        objStart = -1;
      }
    }
  }
  return objects;
}

/** Read string property `<name>: "..." | '...' | `...`` from an object literal body. */
function readObjectStringField(
  body: string,
  fieldName: string,
): string | undefined {
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    const next = body[i + 1];
    if (ch === '/' && next === '/') {
      const nl = body.indexOf('\n', i + 2);
      i = nl < 0 ? body.length : nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = body.indexOf('*/', i + 2);
      i = end < 0 ? body.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = scanJsStringEnd(body, i);
      const key = unescapeJsString(body.slice(i + 1, end), ch);
      let j = end + 1;
      while (j < body.length && /\s/.test(body[j])) j++;
      if (key === fieldName && body[j] === ':') {
        return readStringLiteralAt(body, j + 1);
      }
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < body.length && /[A-Za-z0-9_$]/.test(body[end])) end++;
      const ident = body.slice(i, end);
      let j = end;
      while (j < body.length && /\s/.test(body[j])) j++;
      if (ident === fieldName && body[j] === ':') {
        return readStringLiteralAt(body, j + 1);
      }
      i = end;
      continue;
    }
    i++;
  }
  return undefined;
}

function readStringLiteralAt(body: string, start: number): string | undefined {
  let i = start;
  while (i < body.length && /\s/.test(body[i])) i++;
  const quote = body[i];
  if (quote !== '"' && quote !== "'" && quote !== '`') return undefined;
  const end = scanJsStringEnd(body, i);
  return unescapeJsString(body.slice(i + 1, end), quote);
}

/** Parse `{ id, sql, digest }` entries with full brace/string safety and malformed-entry count. */
export function parseMigrationsModuleDetailed(
  source: string,
): ParsedMigrationsModuleResult {
  const rawObjects = extractTopLevelArrayObjects(source);
  const entries: ParsedMigrationEntry[] = [];
  let malformedCount = 0;

  for (const body of rawObjects) {
    const id = readObjectStringField(body, 'id');
    const sql = readObjectStringField(body, 'sql');
    const digest = readObjectStringField(body, 'digest');
    if (id !== undefined && sql !== undefined && digest !== undefined) {
      entries.push({ id, sql, digest });
    } else {
      malformedCount++;
    }
  }
  return { entries, malformedCount };
}

/** Parse `{ id, sql, digest }` literal records from `migrations.generated.ts`. */
export function parseMigrationsModule(source: string): ParsedMigrationEntry[] {
  return [...parseMigrationsModuleDetailed(source).entries];
}

/** Extract table -> column names structurally from Drizzle `schema.ts`. */
export function parseDrizzleSchemaTables(
  source: string,
): Map<string, Set<string>> {
  const enumBuilders: string[] = [];
  for (
    const m of source.matchAll(
      /(?:export\s+)?const\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(?:pgEnum|\w+\.enum)\s*\(/g,
    )
  ) {
    enumBuilders.push(m[1]);
  }
  const builderList = [...PG_CORE_COLUMN_BUILDERS, ...enumBuilders].join('|');
  const namedColRe = new RegExp(
    `\\b(?:${builderList})\\s*\\(\\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]`,
    'g',
  );
  const inferredColRe = new RegExp(
    `^\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*:\\s*(?:${builderList})\\s*\\(\\s*(?:\\)|\\{)`,
    'gm',
  );

  const tables = new Map<string, Set<string>>();
  const tableStartRe =
    /(?:\b(?:pgTable|mysqlTable|mssqlTable|sqliteTable)|\w+\.table)\s*\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]\s*,\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = tableStartRe.exec(source)) !== null) {
    const tableName = match[1];
    const bodyStart = match.index + match[0].length;
    let depth = 1;
    let pos = bodyStart;
    while (pos < source.length && depth > 0) {
      const ch = source[pos];
      if (ch === '"' || ch === "'" || ch === '`') {
        pos = scanJsStringEnd(source, pos) + 1;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      pos++;
    }
    const body = source.slice(bodyStart, Math.max(bodyStart, pos - 1));
    const cols = new Set<string>();
    for (const colMatch of body.matchAll(namedColRe)) {
      cols.add(colMatch[1]);
    }
    for (const colMatch of body.matchAll(inferredColRe)) {
      cols.add(colMatch[1]);
    }
    tables.set(tableName, cols);
  }
  return tables;
}

/** Discover cross-schema foreign-key or relative schema references. */
export function findReferencedSchemas(
  sqlTexts: readonly string[],
  schemaSource: string,
): Set<string> {
  const refs = new Set<string>();
  for (const sql of sqlTexts) {
    for (
      const m of sql.matchAll(
        /\bREFERENCES\s+"?([a-zA-Z_][a-zA-Z0-9_]*)"?\."?[a-zA-Z_][a-zA-Z0-9_]*"?/gi,
      )
    ) {
      refs.add(m[1]);
    }
  }
  for (
    const m of schemaSource.matchAll(
      /from\s+['"]\.\.\/([a-zA-Z_][a-zA-Z0-9_]*)\/schema\.ts['"]/g,
    )
  ) {
    refs.add(m[1]);
  }
  return refs;
}

/** Detect cycles and missing dependencies in a space `dependsOn` graph. */
export function detectDependencyCycles(
  spaces: readonly {
    readonly id: string;
    readonly dependsOn: readonly string[];
  }[],
): DependencyGraphFinding[] {
  const findings: DependencyGraphFinding[] = [];
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const state = new Map<string, 'visiting' | 'visited'>();

  const visit = (id: string, stack: string[]): void => {
    state.set(id, 'visiting');
    const current = byId.get(id);
    if (current) {
      for (const dep of current.dependsOn) {
        if (!byId.has(dep)) {
          findings.push({
            code: 'unknown_dependency',
            space: id,
            message: `Space "${id}" depends on unknown space "${dep}".`,
          });
          continue;
        }
        const depState = state.get(dep);
        if (depState === 'visiting') {
          const cycle = [...stack.slice(stack.indexOf(dep)), dep].join(' -> ');
          findings.push({
            code: 'dependency_cycle',
            space: id,
            message: `Cyclic space dependency detected: ${cycle}.`,
          });
        } else if (depState === undefined) {
          visit(dep, [...stack, dep]);
        }
      }
    }
    state.set(id, 'visited');
  };

  for (const space of spaces) {
    if (!state.has(space.id)) visit(space.id, [space.id]);
  }
  return findings;
}
