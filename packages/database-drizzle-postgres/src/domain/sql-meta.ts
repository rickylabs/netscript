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

/** Extract the primary target table/collection identifier from a SQL statement. */
export function extractCollection(sqlText: string, fallback: string): string {
  const match = sqlText.match(
    /\b(?:FROM|INTO|UPDATE)\s+(?:"?[a-z_][a-z0-9_]*"?\.)?"?([a-z_][a-z0-9_]*)"?/i,
  );
  return match?.[1] ?? fallback;
}

/** Report whether a SQL statement carries a `WHERE` clause. */
export function hasWhereClause(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText);
}
