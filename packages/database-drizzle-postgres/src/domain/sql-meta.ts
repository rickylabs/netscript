import type { DbQueryContext } from '@netscript/database-drizzle/hooks';

/** Classify the top-level SQL command for hooks and telemetry attribution. */
export function classifySqlOperation(sqlText: string): DbQueryContext['operation'] {
  const head = sqlText.trimStart().slice(0, 16).toUpperCase();
  if (head.startsWith('SELECT') || head.startsWith('WITH')) return 'SELECT';
  if (head.startsWith('INSERT')) return 'INSERT';
  if (head.startsWith('UPDATE')) return 'UPDATE';
  if (head.startsWith('DELETE')) return 'DELETE';
  return 'OTHER';
}

const PLAIN_TARGET =
  /\b(?:FROM|INTO|UPDATE)\s+(?:"?[a-z_][a-z0-9_]*"?\.)?"?([a-z_][a-z0-9_]*)"?/i;
const QUOTED = `"(?:[^"]|"")+"`;
const ADOPTED_TARGET = new RegExp(
  `\\b(?:FROM|INTO|UPDATE)\\s+(?:(?:${QUOTED}|[a-z_]\\w*)\\s*\\.\\s*)?(${QUOTED}|[a-z_]\\w*)`,
  'i',
);

/**
 * Extract the primary target table/collection identifier from a SQL statement.
 *
 * The tables of an adopted space can have any quoted name, such as `"Order Item"`.
 */
export function extractCollection(sqlText: string, fallback: string, adopted = false): string {
  const name = (adopted ? ADOPTED_TARGET : PLAIN_TARGET).exec(sqlText)?.[1];
  if (name === undefined) return fallback;
  return name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name;
}

/** Report whether a SQL statement carries a `WHERE` clause. */
export function hasWhereClause(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText);
}

/** Describe one statement for hooks and telemetry without its text or its parameters. */
export function queryContext(
  guard: { readonly target: string; readonly space: string; readonly adopted?: boolean },
  sqlText: string,
): DbQueryContext {
  const { target, space, adopted } = guard;
  return {
    target,
    space,
    ...(adopted && { adopted }),
    operation: classifySqlOperation(sqlText),
    collection: extractCollection(sqlText, space, adopted),
    hasWhere: hasWhereClause(sqlText),
  };
}
