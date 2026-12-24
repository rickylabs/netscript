import type { Syntax, Token } from './highlight.ts';

const PARTS =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"[^"]*"|\$\d+|:\w+(?<!::\w*)|\d+(?:\.\d+)?|[\p{L}_][\p{L}\d_$]*|\s+|::|[<>!=|&]+|[^]/gu;

const KEYWORDS = new Set(
  ('add all alter always analyze and any as asc begin between by cascade case check column commit ' +
    'concurrently conflict constraint create cross current default delete desc distinct do drop else end ' +
    'except exists explain extension following for foreign from full function generated grant group having ' +
    'identity if ilike in index inner insert intersect interval into is join key lateral left like limit ' +
    'lock locked materialized natural not nothing notify nulls of offset on only or order outer over ' +
    'partition policy preceding primary recursive references returning returns revoke right rollback row ' +
    'rows schema select sequence set share skip table temporary then to transaction trigger truncate ' +
    'unbounded union unique update using vacuum values view when where window with within').split(
      ' ',
    ),
);
const TYPES = new Set(
  ('bigint bigserial bit bool boolean bytea char character cidr date datetime decimal double float inet ' +
    'int integer json jsonb numeric nvarchar precision real serial smallint text time timestamp ' +
    'timestamptz tsvector uniqueidentifier uuid varchar varying vector').split(' '),
);
const LITERALS = new Set(['true', 'false', 'null']);
/** The name after one of these is a table. */
const BEFORE_TABLE = new Set(['from', 'into', 'join', 'references', 'table', 'update', 'truncate']);
/** These can stand between that word and the name, as in `create table if not exists members`. */
const BETWEEN = new Set(['if', 'not', 'exists', 'only', 'lateral']);

/** SQL as the landing page shows it: tables are types, columns are properties. */
export function highlightSql(source: string): Token[][] {
  const parts = source.match(PARTS) ?? [];
  const lines: Token[][] = [[]];
  // What came before the current part, without spaces and comments.
  let last = '';
  let lastRole: Syntax | '' = '';
  // A table comes next, or a table was named and its short name can follow.
  let table: 'next' | 'named' | '' = '';
  let clause = '';
  parts.forEach((part, index) => {
    const role = roleOf(part, index);
    if (part.trim() && role !== 'comment') {
      const word = part.toLowerCase();
      if (role === 'keyword') {
        // `on delete`, `do update` and `for update` name no table.
        const names = BEFORE_TABLE.has(word) && !/^(?:on|do|for)$/.test(last);
        const between = table === 'next' && BETWEEN.has(word);
        if (names || between || (word === 'on' && clause === 'index')) table = 'next';
        else if (word !== 'as') table = '';
        if (names || word === 'index') clause = word;
      } else if (part === '.') table = table && 'next';
      else if (part === ',' && clause === 'from' && table) table = 'next';
      else table = role === 'type' && table === 'next' ? 'named' : '';
      [last, lastRole] = [word, role];
    }
    for (const [i, text] of part.split('\n').entries()) {
      if (i > 0) lines.push([]);
      if (text) add(lines.at(-1)!, text, role);
    }
  });
  return lines;

  function roleOf(part: string, index: number): Syntax | '' {
    if (!part.trim()) return '';
    if (/^(?:--|\/\*)/.test(part)) return 'comment';
    if (part[0] === "'") return 'string';
    if (/^(?:\$?\d|:\w)/.test(part)) return 'number';
    if (!/^["\p{L}_]/u.test(part)) return 'punctuation';
    const word = part.toLowerCase();
    const next = parts.slice(index + 1).find((p) => p.trim()) ?? '';
    if (next === '.' || (last === '.' && table)) return 'type';
    if (last === '.') return 'property';
    if (LITERALS.has(word)) return last === 'not' || last === 'is' ? 'keyword' : 'number';
    if (KEYWORDS.has(word)) return 'keyword';
    if (table) return 'type';
    // `created_at timestamptz` names a type. `select date` names a column.
    const typed = lastRole === 'property' || lastRole === 'type' || last === '::' || last === 'as';
    if (TYPES.has(word) && typed) return 'type';
    return next === '(' && part[0] !== '"' ? 'function' : 'property';
  }
}

/** Spaces join the piece before them, and neighbours with one colour become one piece. */
function add(line: Token[], text: string, role: Syntax | ''): void {
  const last = line.at(-1);
  if (last && (last[1] ?? '') === role) {
    line[line.length - 1] = role ? [last[0] + text, role] : [last[0] + text];
  } else line.push(role ? [text, role] : [text]);
}
