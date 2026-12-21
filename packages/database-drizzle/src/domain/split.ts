import { normalizeSql } from './digest.ts';

const breakpoint = '--> statement-breakpoint';
const continuation = /[a-zA-Z0-9_$\u0080-\uFFFF]/;
const tag = /\$(?:[a-zA-Z_\u0080-\uFFFF][a-zA-Z0-9_\u0080-\uFFFF]*)?\$/y;

function quoted(sql: string, start: number, escapes: boolean): number {
  const delimiter = sql[start];
  for (let i = start + 1; i < sql.length; i++) {
    if (escapes && sql[i] === '\\') i++;
    else if (sql[i] === delimiter) {
      if (sql[i + 1] === delimiter) i++;
      else return i + 1;
    }
  }
  throw new SyntaxError('Unterminated quoted SQL.');
}

function comment(sql: string, start: number): number {
  let depth = 1;
  for (let i = start + 2; i < sql.length; i++) {
    if (sql.startsWith('/*', i)) {
      depth++;
      i++;
    } else if (sql.startsWith('*/', i)) {
      if (--depth === 0) return i + 2;
      i++;
    }
  }
  throw new SyntaxError('Unterminated block comment.');
}

function lineEnd(sql: string, start: number): number {
  let i = start + 2;
  while (i < sql.length && sql[i] !== '\r' && sql[i] !== '\n') i++;
  return Math.min(i + 1, sql.length);
}

/** Keep transaction boundaries and extension installation in the migration adapter.
 * This checks direct statements in trusted bundles, not arbitrary procedural SQL.
 */
export function adapterCommand(sql: string): boolean {
  const tokens: string[] = [];
  for (let i = 0; i < sql.length && tokens.length < 2;) {
    if (sql.startsWith('--', i)) i = lineEnd(sql, i);
    else if (sql.startsWith('/*', i)) i = comment(sql, i);
    else if (/\s/.test(sql[i])) i++;
    else {
      const start = i;
      while (i < sql.length && continuation.test(sql[i])) i++;
      if (start === i) break;
      tokens.push(sql.slice(start, i).toUpperCase());
    }
  }
  const [verb, noun] = tokens;
  return ['BEGIN', 'END', 'COMMIT', 'ROLLBACK', 'ABORT', 'SAVEPOINT', 'RELEASE'].includes(verb) ||
    (['START', 'PREPARE'].includes(verb) && noun === 'TRANSACTION') ||
    (['CREATE', 'ALTER', 'DROP'].includes(verb) && noun === 'EXTENSION');
}

/**
 * Split a PostgreSQL migration before execution, retaining comments with their statements.
 * Assumes standard_conforming_strings is enabled. A Drizzle breakpoint ends its line.
 * @param source Bundled SQL text.
 * @returns Complete statements without their terminating top-level semicolons.
 * @example
 * ```ts
 * import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
 * const statements = splitPostgresSql("select 'a;b'; select 2;");
 * ```
 */
export function splitPostgresSql(source: string): readonly string[] {
  const sql = normalizeSql(source);
  const result: string[] = [];
  let start = 0, i = 0, code = false;
  const flush = (end: number, next: number) => {
    if (code) result.push(sql.slice(start, end).trim());
    start = next;
    code = false;
  };
  while (i < sql.length) {
    const c = sql[i];
    if (c === ';') {
      flush(i, i + 1);
      i++;
    } else if (sql.startsWith('--', i)) {
      const next = lineEnd(sql, i);
      if (sql.startsWith(breakpoint, i) && sql.slice(i, next).trimEnd() === breakpoint) {
        flush(i, next);
      }
      i = next;
    } else if (sql.startsWith('/*', i)) {
      i = comment(sql, i);
    } else if (/\s/.test(c)) {
      i++;
    } else {
      code = true;
      const boundary = i === 0 || !continuation.test(sql[i - 1]);
      if (c === '"' || c === "'") {
        i = quoted(sql, i, false);
      } else if (boundary && (c === 'e' || c === 'E') && sql[i + 1] === "'") {
        i = quoted(sql, i + 1, true);
      } else if (boundary && c === '$') {
        tag.lastIndex = i;
        const delimiter = tag.exec(sql)?.[0];
        if (!delimiter) {
          i++;
          continue;
        }
        const end = sql.indexOf(delimiter, i + delimiter.length);
        if (end < 0) throw new SyntaxError('Unterminated dollar-quoted SQL.');
        i = end + delimiter.length;
      } else i++;
    }
  }
  flush(sql.length, sql.length);
  return Object.freeze(result);
}
