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

/** Parse `{ id, sql, digest }` literal records from `migrations.generated.ts`. */
export function parseMigrationsModule(source: string): ParsedMigrationEntry[] {
  const entries: ParsedMigrationEntry[] = [];
  const objectPattern = /\{([^{}]*?id\s*:[^{}]*?digest\s*:[^{}]*?)\}/gs;
  const fieldPattern = (name: string) =>
    new RegExp(
      `\\b${name}\\s*:\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)'|\`((?:[^\`\\\\]|\\\\.)*)\`)`,
      's',
    );
  const idRe = fieldPattern('id');
  const sqlRe = fieldPattern('sql');
  const digestRe = fieldPattern('digest');

  for (const match of source.matchAll(objectPattern)) {
    const body = match[1];
    const idM = idRe.exec(body);
    const sqlM = sqlRe.exec(body);
    const digM = digestRe.exec(body);
    if (!idM || !sqlM || !digM) continue;
    const decode = (m: RegExpExecArray) =>
      m[1] !== undefined
        ? unescapeJsString(m[1], '"')
        : m[2] !== undefined
        ? unescapeJsString(m[2], "'")
        : unescapeJsString(m[3] ?? '', '`');
    entries.push({ id: decode(idM), sql: decode(sqlM), digest: decode(digM) });
  }
  return entries;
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
  const builtIns =
    'serial|bigserial|smallserial|integer|bigint|smallint|varchar|text|char|boolean|timestamp|timestamptz|date|numeric|decimal|real|doublePrecision|uuid|jsonb|json|bytea';
  const builderPattern = enumBuilders.length > 0
    ? `${builtIns}|${enumBuilders.join('|')}`
    : builtIns;
  const colRe = new RegExp(
    `\\b(?:${builderPattern})\\s*\\(\\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]`,
    'g',
  );

  const tables = new Map<string, Set<string>>();
  const tableStartRe =
    /(?:\bpgTable|\w+\.table)\s*\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]\s*,\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = tableStartRe.exec(source)) !== null) {
    const tableName = match[1];
    const bodyStart = match.index + match[0].length;
    let depth = 1;
    let pos = bodyStart;
    while (pos < source.length && depth > 0) {
      if (source[pos] === '{') depth++;
      else if (source[pos] === '}') depth--;
      pos++;
    }
    const body = source.slice(bodyStart, Math.max(bodyStart, pos - 1));
    const cols = new Set<string>();
    for (const colMatch of body.matchAll(colRe)) {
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
