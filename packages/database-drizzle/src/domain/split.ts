import { normalizeSql } from './digest.ts';

const breakpoint = '--> statement-breakpoint';
const continuation = /[a-zA-Z0-9_$\u0080-\uFFFF]/;
const tag = /\$(?:[a-zA-Z_\u0080-\uFFFF][a-zA-Z0-9_\u0080-\uFFFF]*)?\$/y;

export function quoted(sql: string, start: number, escapes: boolean): number {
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

export function comment(sql: string, start: number): number {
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

export function lineEnd(sql: string, start: number): number {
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
    (verb === 'SAVE' && (noun === 'TRAN' || noun === 'TRANSACTION')) ||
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

function bracketIdent(sql: string, start: number): number {
  for (let i = start + 1; i < sql.length; i++) {
    if (sql[i] === ']') {
      if (sql[i + 1] === ']') i++;
      else return i + 1;
    }
  }
  throw new SyntaxError('Unterminated bracketed SQL identifier.');
}

function nextWord(sql: string, index: number): { readonly word: string; readonly next: number } {
  let i = index;
  while (i < sql.length && continuation.test(sql[i])) i++;
  return { word: sql.slice(index, i).toUpperCase(), next: i };
}

function isGoBatchLine(sql: string, index: number): number {
  // Matches standalone T-SQL GO separator on its own line (optional count or line comment).
  const prevChar = index === 0 ? '\n' : sql[index - 1];
  if (prevChar !== '\n' && prevChar !== '\r') return -1;
  let i = index;
  while (i < sql.length && (sql[i] === ' ' || sql[i] === '\t')) i++;
  if (!/^go(?=$|[\s;-])/i.test(sql.slice(i))) return -1;
  let j = i + 2;
  while (j < sql.length && (sql[j] === ' ' || sql[j] === '\t')) j++;
  while (j < sql.length && sql[j] >= '0' && sql[j] <= '9') j++;
  while (j < sql.length && (sql[j] === ' ' || sql[j] === '\t')) j++;
  if (j < sql.length && sql.startsWith('--', j)) {
    j = lineEnd(sql, j);
    return j;
  }
  if (j === sql.length) return j;
  if (sql[j] === '\n') return j + 1;
  if (sql[j] === '\r') return sql[j + 1] === '\n' ? j + 2 : j + 1;
  return -1;
}

/**
 * Split bundled SQL statements according to dialect lexing rules.
 *
 * - `'postgres'`: delegates to {@link splitPostgresSql}.
 * - `'mysql'`: preserves backtick identifiers, backslash-escaped strings, `#` and `--` comments,
 *   and compound `BEGIN ... END` / `CASE ... END` blocks.
 * - `'mssql'`: preserves `[...]` bracket identifiers, `N'...'` literals, `GO` batch lines,
 *   `BEGIN ... END` blocks, and T-SQL `DECLARE` variable batches until `GO` or breakpoint.
 * - `'sqlite'` / `'turso'`: preserves compound `CREATE TRIGGER ... BEGIN ... END` blocks.
 *
 * @param dialect Target SQL dialect.
 * @param source Bundled SQL text.
 * @returns Complete statements without terminating top-level semicolons or batch separators.
 * @example
 * ```ts
 * import { splitSqlForDialect } from '@netscript/database-drizzle/migrations';
 * const stmts = splitSqlForDialect('sqlite', 'CREATE TABLE t (id TEXT); SELECT 1;');
 * ```
 */
export function splitSqlForDialect(
  dialect: 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso',
  source: string,
): readonly string[] {
  if (dialect === 'postgres') return splitPostgresSql(source);
  const sql = normalizeSql(source);
  const result: string[] = [];
  let start = 0;
  let i = 0;
  let code = false;
  let inCompoundDef = false;
  let blockDepth = 0;
  let mssqlHasDeclare = false;
  const statementWords: string[] = [];

  const peekNextKeywordToken = (from: number): { readonly word: string; readonly next: number } => {
    let k = from;
    while (k < sql.length && /\s/.test(sql[k])) k++;
    if (k < sql.length && continuation.test(sql[k])) {
      return nextWord(sql, k);
    }
    return { word: '', next: from };
  };

  const flush = (end: number, next: number) => {
    if (code) result.push(sql.slice(start, end).trim());
    start = next;
    code = false;
    inCompoundDef = false;
    blockDepth = 0;
    mssqlHasDeclare = false;
    statementWords.length = 0;
  };

  while (i < sql.length) {
    if (dialect === 'mssql') {
      const goEnd = isGoBatchLine(sql, i);
      if (goEnd >= 0) {
        flush(i, goEnd);
        i = goEnd;
        continue;
      }
    }
    const c = sql[i];
    if (c === ';' && blockDepth === 0 && !mssqlHasDeclare) {
      flush(i, i + 1);
      i++;
    } else if (sql.startsWith('--', i)) {
      const next = lineEnd(sql, i);
      if (
        blockDepth === 0 &&
        sql.startsWith(breakpoint, i) &&
        sql.slice(i, next).trimEnd() === breakpoint
      ) {
        flush(i, next);
      }
      i = next;
    } else if (dialect === 'mysql' && c === '#') {
      let next = i + 1;
      while (next < sql.length && sql[next] !== '\r' && sql[next] !== '\n') next++;
      i = Math.min(next + 1, sql.length);
    } else if (sql.startsWith('/*', i)) {
      i = comment(sql, i);
    } else if (/\s/.test(c)) {
      i++;
    } else {
      code = true;
      if (c === "'") {
        i = quoted(sql, i, dialect === 'mysql');
      } else if (c === '"') {
        i = quoted(sql, i, dialect === 'mysql');
      } else if (c === '`' && dialect !== 'mssql') {
        i = quoted(sql, i, false);
      } else if (
        c === '[' && (dialect === 'mssql' || dialect === 'sqlite' || dialect === 'turso')
      ) {
        i = bracketIdent(sql, i);
      } else if (continuation.test(c)) {
        const { word, next } = nextWord(sql, i);
        let nextPos = next;
        if (statementWords.length < 12) {
          statementWords.push(word);
          if (dialect === 'sqlite' || dialect === 'turso') {
            if (
              statementWords[0] === 'CREATE' &&
              (statementWords[1] === 'TRIGGER' ||
                ((statementWords[1] === 'TEMP' || statementWords[1] === 'TEMPORARY') &&
                  statementWords[2] === 'TRIGGER'))
            ) {
              inCompoundDef = true;
            }
          } else if (dialect === 'mysql') {
            if (
              statementWords[0] === 'CREATE' &&
              (statementWords.includes('TRIGGER') ||
                statementWords.includes('PROCEDURE') ||
                statementWords.includes('FUNCTION') ||
                statementWords.includes('EVENT'))
            ) {
              inCompoundDef = true;
            }
          }
        }
        if (dialect === 'mssql') {
          if (word === 'DECLARE') {
            mssqlHasDeclare = true;
          } else if (word === 'BEGIN') {
            const after = peekNextKeywordToken(next).word;
            if (
              after !== 'TRAN' &&
              after !== 'TRANSACTION' &&
              after !== 'DISTRIBUTED' &&
              after !== 'DIALOG' &&
              after !== 'CONVERSATION'
            ) {
              blockDepth++;
            }
          } else if (word === 'CASE') {
            blockDepth++;
          } else if (word === 'END' && blockDepth > 0) {
            blockDepth--;
          }
        } else if (inCompoundDef) {
          if (word === 'BEGIN' || word === 'CASE') {
            const after = peekNextKeywordToken(next).word;
            if (word === 'CASE' || (after !== 'WORK' && after !== 'TRANSACTION')) {
              blockDepth++;
            }
          } else if (word === 'END' && blockDepth > 0) {
            const after = peekNextKeywordToken(next);
            if (
              dialect === 'mysql' &&
              (after.word === 'IF' ||
                after.word === 'LOOP' ||
                after.word === 'WHILE' ||
                after.word === 'REPEAT')
            ) {
              nextPos = after.next;
            } else {
              blockDepth--;
              if (dialect === 'mysql' && after.word === 'CASE') {
                nextPos = after.next;
              }
            }
          }
        }
        i = nextPos;
      } else {
        i++;
      }
    }
  }
  if (blockDepth > 0) {
    throw new SyntaxError(`Unterminated ${dialect} BEGIN...END block.`);
  }
  flush(sql.length, sql.length);
  return Object.freeze(result);
}
