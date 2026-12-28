/**
 * @module kernel/adapters/database/drizzle/adopt-row-changes
 *
 * Finds the tables whose rows a SQL statement changes.
 */

import { maskSql } from './source-text.ts';

/** Table that a statement names after a word that changes rows. */
export interface ChangedTable {
  readonly schema?: string;
  readonly table: string;
}

const ROW_CHANGE = /(?<![\w$])(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO)\s+(?:ONLY\s+)?/gi;
const NAME = /(?:(?:"([^"]+)"|([\w$]+))\s*\.\s*)?(?:"([^"]+)"|([\w$]+))/y;

/** Code that a statement runs: the body of a `DO` block, or the statement itself. */
function readCode(statement: string): { readonly code: string; readonly isBlock: boolean } {
  const masked = maskSql(statement);
  if (!/^\s*DO\b/i.test(masked)) return { code: statement, isBlock: false };
  const open = /^[^$]*(\$\w*\$)/.exec(masked);
  return {
    code: open
      ? statement.slice(open[0].length, statement.lastIndexOf(open[1]!))
      // The body stands in single quotes. Without them, a text in the body counts as code.
      : statement.replaceAll("'", ' '),
    isBlock: true,
  };
}

/**
 * Read the names after the words that change rows, also inside `WITH` and `DO`.
 *
 * A name can be another word than a table, such as `CASCADE` in `ON UPDATE CASCADE`.
 */
export function readRowChanges(statement: string): readonly ChangedTable[] {
  const { code } = readCode(statement);
  return [...maskSql(code).matchAll(ROW_CHANGE)].flatMap((match) => {
    // The mask keeps every position, and hides the quoted names.
    NAME.lastIndex = match.index + match[0].length;
    const [, quotedSchema, plainSchema, quotedTable, plainTable] = NAME.exec(code) ?? [];
    const [schema, table] = [quotedSchema ?? plainSchema, quotedTable ?? plainTable];
    return table === undefined ? [] : [{ ...(schema === undefined ? {} : { schema }), table }];
  });
}

/** Whether a statement can change rows of the tables. The SQL after `EXECUTE` is not known. */
export function canChangeRows(
  statement: string,
  tables: { has(name: string): boolean },
): boolean {
  const { code, isBlock } = readCode(statement);
  return (isBlock && /\bEXECUTE\b/i.test(maskSql(code))) ||
    readRowChanges(statement).some(({ table }) => tables.has(table));
}
