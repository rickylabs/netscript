/**
 * @module kernel/adapters/database/drizzle/fast-schema-parser
 *
 * Zero-dependency structural parsers for Drizzle `schema.ts`, `space.ts`,
 * `migrations.generated.ts`, and space DAG cycle detection. Used by the
 * `< 200 ms` offline `db check` fast path.
 */

import type { DbEngine } from '../../../domain/db-engine.ts';
import {
  maskSql,
  maskTypeScript,
  readObject,
  readText,
  skipSpace,
  splitBrackets,
  type TextRange,
} from './source-text.ts';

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

/** What the file of a space says about the space. */
export interface ParsedSpaceFile {
  /** Absent when the file does not write the ID as text. */
  readonly id?: string;
  readonly dependsOn: readonly string[];
  readonly unmanagedTables: readonly string[];
  /** Why a setting cannot be read. The setting is empty then. */
  readonly problems: readonly string[];
}

const SPACE_CALL = /(?<![\w$.])defineDbSpace\s*\(/g;
const SPACE_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Read `['a', 'b']`, or return undefined when a part of it is not text. */
function readTextList(
  source: string,
  mask: string,
  { start, end }: TextRange,
): readonly string[] | undefined {
  const open = skipSpace(mask, start);
  if (mask[open] !== '[') return undefined;
  const { parts, close } = splitBrackets(mask, open);
  if (!/^\]\s*(?:as\s+const\s*)?$/.test(mask.slice(close, end))) return undefined;
  const texts: string[] = [];
  for (const part of parts) {
    const found = readText(source, mask, part.start);
    if (!found || mask.slice(found.end, part.end).trim() !== '') return undefined;
    texts.push(found.text);
  }
  return texts;
}

/**
 * Read the settings of a space from `space.ts`.
 *
 * The file does not run, so a setting that is not written as text is a problem and not a guess.
 */
export function parseSpaceFile(source: string): ParsedSpaceFile {
  const mask = maskTypeScript(source);
  const calls = [...mask.matchAll(SPACE_CALL)];
  const none = { dependsOn: [], unmanagedTables: [] };
  if (calls.length !== 1) {
    const found = calls.length === 0 ? 'no call' : 'more than one call';
    return { ...none, problems: [`The file has ${found} of \`defineDbSpace\`. It needs one.`] };
  }
  const [call] = calls;
  const problems: string[] = [];
  const [first, second] = splitBrackets(mask, call.index + call[0].length - 1).parts;
  const name = first && readText(source, mask, first.start);
  const id = name && mask.slice(name.end, first.end).trim() === '' && SPACE_ID.test(name.text)
    ? name.text
    : undefined;
  if (id === undefined) {
    problems.push(
      "The ID of the space is not written as text. Write it as text, such as `defineDbSpace('app', …)`.",
    );
  }
  const withId = id === undefined ? {} : { id };
  if (!second) return { ...withId, ...none, problems };
  const open = skipSpace(mask, second.start);
  if (mask[open] !== '{') {
    problems.push('The options of `defineDbSpace` are not written in the call.');
    return { ...withId, ...none, problems };
  }
  const { properties, hidden } = readObject(source, mask, open);
  const readList = (option: 'dependsOn' | 'unmanagedTables'): readonly string[] => {
    const range = properties.get(option) ?? hidden[0];
    if (!range) return [];
    const list = readTextList(source, mask, range);
    if (list) return list;
    const text = source.slice(range.start, range.end).trim().replace(/\s+/g, ' ');
    const shown = text.length > 60 ? `${text.slice(0, 60)}…` : text;
    problems.push(
      `The names in \`${option}\` are not written as text: \`${shown}\`. ` +
        `Write them in the options of the space, such as \`${option}: ['name']\`.`,
    );
    return [];
  };
  return {
    ...withId,
    dependsOn: readList('dependsOn'),
    unmanagedTables: readList('unmanagedTables'),
    problems,
  };
}

/** Read the string after the first match of a pattern in code. The pattern ends before it. */
export function findText(source: string, pattern: RegExp): string | undefined {
  const mask = maskTypeScript(source);
  for (const match of mask.matchAll(pattern)) {
    const found = readText(source, mask, match.index + match[0].length);
    if (found) return found.text;
  }
  return undefined;
}

/** Schema of the database in which `schema.ts` declares its tables, if it names one. */
export function parseSchemaNamespace(source: string): string | undefined {
  return findText(source, /(?<![\w$.])(?:pgSchema|mssqlSchema)\s*\(/g) ??
    (/(?<![\w$.])pgTable\s*\(/.test(maskTypeScript(source)) ? 'public' : undefined);
}

/** Parse `{ id, sql, digest }` entries, and count the ones that cannot be read. */
export function parseMigrationsModuleDetailed(
  source: string,
): ParsedMigrationsModuleResult {
  const mask = maskTypeScript(source);
  const list = /\bexport\s+const\s+\w+[^=]*=\s*\[/.exec(mask);
  const open = list ? list.index + list[0].length - 1 : mask.indexOf('[');
  const entries: ParsedMigrationEntry[] = [];
  let malformedCount = 0;
  for (const { start } of open < 0 ? [] : splitBrackets(mask, open).parts) {
    const at = skipSpace(mask, start);
    const properties = mask[at] === '{' ? readObject(source, mask, at).properties : new Map();
    const [id, sql, digest] = ['id', 'sql', 'digest'].map((name) => {
      const range = properties.get(name);
      return range && readText(source, mask, range.start)?.text;
    });
    if (id === undefined || sql === undefined || digest === undefined) malformedCount++;
    else entries.push({ id, sql, digest });
  }
  return { entries, malformedCount };
}

/** Parse `{ id, sql, digest }` literal records from `migrations.generated.ts`. */
export function parseMigrationsModule(source: string): ParsedMigrationEntry[] {
  return [...parseMigrationsModuleDetailed(source).entries];
}

const TABLE_CALL = /(?<![\w$.])(?:pgTable|mysqlTable|mssqlTable|sqliteTable|[\w$.]+\.table)\s*\(/g;
/** Call that declares a column, such as `numeric(` or `p.numeric(`. */
const COLUMN_CALL = /^\s*[\w$.]+\s*\(/;

/** Extract the table and column names in the database from a Drizzle `schema.ts`. */
export function parseDrizzleSchemaTables(
  source: string,
): Map<string, Set<string>> {
  const mask = maskTypeScript(source);
  const tables = new Map<string, Set<string>>();
  for (const match of mask.matchAll(TABLE_CALL)) {
    const [first, second] = splitBrackets(mask, match.index + match[0].length - 1).parts;
    const table = first && readText(source, mask, first.start);
    const open = second && skipSpace(mask, second.start);
    if (!table || open === undefined || mask[open] !== '{') continue;
    const columns = new Set<string>();
    for (const [key, { start, end }] of readObject(source, mask, open).properties) {
      const call = COLUMN_CALL.exec(mask.slice(start, end));
      if (call) columns.add(readText(source, mask, start + call[0].length)?.text ?? key);
    }
    tables.set(table.text, columns);
  }
  return tables;
}

/** Name in SQL: `"a ""b"""`, `` `a` ``, `[a]` or `a`. */
const SQL_NAME = '(?:"((?:[^"]|"")+)"|`((?:[^`]|``)+)`|\\[([^\\]]+)\\]|([A-Za-z_][\\w$]*))';
const QUALIFIED_NAME = new RegExp(`\\s*${SQL_NAME}\\s*\\.\\s*${SQL_NAME}`, 'y');

/** Discover cross-schema foreign-key or relative schema references. */
export function findReferencedSchemas(
  sqlTexts: readonly string[],
  schemaSource: string,
): Set<string> {
  const refs = new Set<string>();
  for (const sql of sqlTexts) {
    for (const match of maskSql(sql).matchAll(/\bREFERENCES\b/gi)) {
      QUALIFIED_NAME.lastIndex = match.index + match[0].length;
      const [, double, back, square, plain] = QUALIFIED_NAME.exec(sql) ?? [];
      const schema = double?.replaceAll('""', '"') ?? back?.replaceAll('``', '`') ?? square ??
        plain;
      if (schema !== undefined) refs.add(schema);
    }
  }
  const mask = maskTypeScript(schemaSource);
  for (const match of mask.matchAll(/(?<![\w$.])from\b/g)) {
    const path = readText(schemaSource, mask, match.index + match[0].length)?.text ?? '';
    const space = /^\.\.\/([A-Za-z_][A-Za-z0-9_]*)\/schema\.ts$/.exec(path)?.[1];
    if (space !== undefined) refs.add(space);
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
