/**
 * @module kernel/adapters/database/drizzle/fast-schema-parser
 *
 * Zero-dependency structural parsers for Drizzle `schema.ts`, `space.ts`,
 * `migrations.generated.ts`, and space DAG cycle detection. Used by the
 * `< 200 ms` offline `db check` fast path.
 */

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

/** Index of the next character of code from `index` on, after comments. */
function skipComments(source: string, index: number): number {
  let at = index;
  while (source[at] === '/' && (source[at + 1] === '/' || source[at + 1] === '*')) {
    const line = source[at + 1] === '/';
    const end = source.indexOf(line ? '\n' : '*/', at + 2);
    at = end < 0 ? source.length : end + (line ? 1 : 2);
  }
  return at;
}

/** Parse the table names in `unmanagedTables: [...]` of `space.ts`. Only string literals count. */
export function parseUnmanagedTables(source: string): readonly string[] {
  const names: string[] = [];
  let reading = false;
  for (let i = skipComments(source, 0); i < source.length; i = skipComments(source, i + 1)) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = scanJsStringEnd(source, i);
      if (reading) names.push(unescapeJsString(source.slice(i + 1, end), ch));
      i = end;
    } else if (reading) {
      if (ch === ']') return names;
    } else {
      const head = /^\bunmanagedTables\s*:\s*\[/.exec(source.slice(i, i + 80));
      if (head && !/[\w$.]/.test(source[i - 1] ?? '')) {
        reading = true;
        i += head[0].length - 1;
      }
    }
  }
  return names;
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

/** Quoted JavaScript text with its quotes. */
const JS_STRING = `(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`;
const TABLE_START = new RegExp(
  `(?:\\b(?:pgTable|mysqlTable|mssqlTable|sqliteTable)|\\w+\\.table)\\s*\\(\\s*(${JS_STRING})\\s*,\\s*\\{`,
  'g',
);
/** `total: numeric("total_amount"` or `total: numeric(`. */
const COLUMN_PROPERTY = new RegExp(
  `^(${JS_STRING}|[\\w$]+)\\s*:\\s*[\\w$.]+\\s*\\(\\s*(${JS_STRING})?`,
);

function readJsString(quoted: string): string {
  // Only quotes and backslashes are escaped in a database name.
  return quoted.slice(1, -1).replace(/\\(.)/gs, '$1');
}

/** Split an object literal into its properties, without comments. */
function readObjectProperties(source: string, start: number): readonly string[] {
  const properties: string[] = [];
  let current = '';
  let depth = 0;
  let pos = start;
  while (pos < source.length) {
    const ch = source[pos];
    let end = pos + 1;
    if (ch === '"' || ch === "'" || ch === '`') {
      end = scanJsStringEnd(source, pos) + 1;
    } else if (ch === '/' && (source[pos + 1] === '/' || source[pos + 1] === '*')) {
      const close = source[pos + 1] === '/' ? '\n' : '*/';
      const found = source.indexOf(close, pos + 2);
      pos = found < 0 ? source.length : found + close.length;
      continue;
    } else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && depth-- === 0) break;
    else if (ch === ',' && depth === 0) {
      properties.push(current.trim());
      current = '';
      pos = end;
      continue;
    }
    current += source.slice(pos, end);
    pos = end;
  }
  properties.push(current.trim());
  return properties;
}

/** Extract the table and column names in the database from a Drizzle `schema.ts`. */
export function parseDrizzleSchemaTables(
  source: string,
): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>();
  for (const match of source.matchAll(TABLE_START)) {
    const columns = new Set<string>();
    for (const property of readObjectProperties(source, match.index + match[0].length)) {
      const column = COLUMN_PROPERTY.exec(property);
      if (!column) continue;
      const [, key, name] = column;
      columns.add(name ? readJsString(name) : /^["']/.test(key) ? readJsString(key) : key);
    }
    tables.set(readJsString(match[1]), columns);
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
