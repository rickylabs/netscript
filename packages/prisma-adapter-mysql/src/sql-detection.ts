/**
 * SQL statement classification for routing result-returning queries vs DML executions.
 */

const RESULT_RETURNING_KEYWORDS = new Set([
  'SELECT',
  'SHOW',
  'DESCRIBE',
  'DESC',
  'EXPLAIN',
  'TABLE',
  'VALUES',
]);

const CTE_RESULT_KEYWORDS = new Set([
  'SELECT',
  'TABLE',
  'VALUES',
]);

function isWordChar(code: number): boolean {
  return (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 || // $
    code >= 0x80; // Non-ASCII Unicode identifier characters (e.g. CTE names like `café`)
}

function isMysqlLineCommentStart(sql: string, index: number): boolean {
  if (sql[index] !== '-' || sql[index + 1] !== '-') {
    return false;
  }
  if (index + 2 >= sql.length) {
    return true;
  }
  const nextCode = sql.charCodeAt(index + 2);
  // MySQL treats `--` as a line comment only when followed by whitespace, a control character,
  // or end-of-input; expressions such as `1--1` are arithmetic subtraction of a negated operand.
  return nextCode <= 0x20 || nextCode === 0x7f;
}

function skipWhitespaceAndComments(sql: string, start: number): number {
  let i = start;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      i += 1;
      continue;
    }

    // Block comment /* ... */ or MySQL executable comment /*!40101 ... */
    if (ch === '/' && sql[i + 1] === '*') {
      if (sql[i + 2] === '!') {
        // Unwrap MySQL executable comments so leading `/*!40101 SELECT ... */` is classified as SQL.
        i += 3;
        while (i < len && sql.charCodeAt(i) >= 48 && sql.charCodeAt(i) <= 57) {
          i += 1;
        }
        continue;
      }
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) {
        return len;
      }
      i = end + 2;
      continue;
    }

    // Closing delimiter of an unwrapped MySQL executable comment `/*! ... */`
    if (ch === '*' && sql[i + 1] === '/') {
      i += 2;
      continue;
    }

    // Line comment -- ... (MySQL requires whitespace, control char, or EOF after --)
    if (isMysqlLineCommentStart(sql, i)) {
      const end = sql.indexOf('\n', i + 2);
      if (end === -1) {
        return len;
      }
      i = end + 1;
      continue;
    }

    // MySQL # line comment
    if (ch === '#') {
      const end = sql.indexOf('\n', i + 1);
      if (end === -1) {
        return len;
      }
      i = end + 1;
      continue;
    }

    break;
  }

  return i;
}

function skipQuoted(sql: string, start: number, quote: string): number {
  let i = start + 1;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    if (ch === '\\' && quote !== '`') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      if (sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return len;
}

function skipBalancedParens(sql: string, start: number): number {
  if (sql[start] !== '(') {
    return -1;
  }
  let depth = 0;
  let i = start;
  const len = sql.length;

  while (i < len) {
    i = skipWhitespaceAndComments(sql, i);
    if (i >= len) {
      return -1;
    }
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(sql, i, ch);
      continue;
    }
    if (ch === '(') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return i;
      }
      continue;
    }
    i += 1;
  }

  return -1;
}

function readWord(sql: string, start: number): { word: string; next: number } {
  let i = start;
  const len = sql.length;
  while (i < len && isWordChar(sql.charCodeAt(i))) {
    i += 1;
  }
  return {
    word: sql.slice(start, i).toUpperCase(),
    next: i,
  };
}

function skipIdentifier(sql: string, start: number): number {
  const ch = sql[start];
  if (ch === '`' || ch === '"') {
    return skipQuoted(sql, start, ch);
  }
  const { next } = readWord(sql, start);
  return next > start ? next : -1;
}

function isResultReturningCte(sql: string, afterWith: number): boolean {
  let pos = skipWhitespaceAndComments(sql, afterWith);
  const maybeRecursive = readWord(sql, pos);
  if (maybeRecursive.word === 'RECURSIVE') {
    pos = skipWhitespaceAndComments(sql, maybeRecursive.next);
  }

  while (pos < sql.length) {
    // CTE name
    const afterName = skipIdentifier(sql, pos);
    if (afterName === -1) {
      return false;
    }
    pos = skipWhitespaceAndComments(sql, afterName);

    // Optional column list: cte_name (col1, col2)
    if (sql[pos] === '(') {
      const afterCols = skipBalancedParens(sql, pos);
      if (afterCols === -1) {
        return false;
      }
      pos = skipWhitespaceAndComments(sql, afterCols);
    }

    // Required AS keyword
    const asToken = readWord(sql, pos);
    if (asToken.word !== 'AS') {
      return false;
    }
    pos = skipWhitespaceAndComments(sql, asToken.next);

    // Optional [NOT] MATERIALIZED hint
    const hint1 = readWord(sql, pos);
    if (hint1.word === 'NOT') {
      const nextPos = skipWhitespaceAndComments(sql, hint1.next);
      const hint2 = readWord(sql, nextPos);
      if (hint2.word === 'MATERIALIZED') {
        pos = skipWhitespaceAndComments(sql, hint2.next);
      }
    } else if (hint1.word === 'MATERIALIZED') {
      pos = skipWhitespaceAndComments(sql, hint1.next);
    }

    // CTE subquery body (...)
    const afterBody = skipBalancedParens(sql, pos);
    if (afterBody === -1) {
      return false;
    }
    pos = skipWhitespaceAndComments(sql, afterBody);

    // Another CTE separated by comma
    if (sql[pos] === ',') {
      pos = skipWhitespaceAndComments(sql, pos + 1);
      continue;
    }
    break;
  }

  // Unwrap optional leading parentheses around main CTE query: WITH c AS (...) (SELECT ...)
  while (sql[pos] === '(') {
    pos = skipWhitespaceAndComments(sql, pos + 1);
  }

  const mainKeyword = readWord(sql, pos).word;
  return CTE_RESULT_KEYWORDS.has(mainKeyword);
}

/**
 * Determine whether a MySQL SQL statement returns a result set (rows + column metadata)
 * rather than an execution header (`affectedRows` / `insertId`).
 *
 * Recognizes `SELECT`, `SHOW`, `DESCRIBE`/`DESC`, `EXPLAIN`, `TABLE`, `VALUES`,
 * parenthesized query expressions `(SELECT ...)`, and `WITH [RECURSIVE] ... SELECT` CTEs,
 * while routing DML CTEs (`WITH ... UPDATE` / `WITH ... DELETE`) to execution.
 */
export function isResultReturningSql(sql: string): boolean {
  let pos = skipWhitespaceAndComments(sql, 0);
  if (pos >= sql.length) {
    return false;
  }

  // Unwrap leading parentheses for parenthesized SELECT / UNION expressions.
  while (sql[pos] === '(') {
    pos = skipWhitespaceAndComments(sql, pos + 1);
  }

  const { word, next } = readWord(sql, pos);
  if (RESULT_RETURNING_KEYWORDS.has(word)) {
    return true;
  }

  if (word === 'WITH') {
    return isResultReturningCte(sql, next);
  }

  return false;
}
