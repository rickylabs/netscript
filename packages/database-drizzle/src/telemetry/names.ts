/** Tables and views of a project, in lower case, each with its columns. */
export type Relations = ReadonlyMap<string, ReadonlySet<string>>;

/** One token of a statement. */
export interface Token {
  /** What the grammar reads. `either` is a double-quoted word. */
  readonly kind: 'value' | 'name' | 'either' | 'word' | 'mark';
  /** The token as it is written, or in upper case for a word. */
  readonly source: string;
}

const NONE: ReadonlySet<string> = new Set();
/** Clauses in which the columns of the tables after `FROM` are known. */
const EXPRESSIONS = new Set(
  ['SELECT', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'SET', 'CONFLICT', 'RETURNING'],
);
/** Words between two `SELECT`s. */
const COMPOUND = new Set(['UNION', 'EXCEPT', 'INTERSECT']);
/** Words that end the list after `SELECT`. */
const AFTER_LIST = new Set(
  ['FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', ...COMPOUND],
);
/** Clauses in which an alias can follow. */
const ALIASES = new Set(['SELECT', 'FROM', 'UPDATE', 'INTO', 'RETURNING']);

/** What one `SELECT`, `UPDATE`, `DELETE`, `ON CONFLICT` or `RETURNING` can see. */
class Scope {
  readonly #waiting: Array<{ index: number; name: string; sorts: boolean; output: boolean }> = [];
  #columns = NONE;
  #tables = 0;

  /** @param outputs Names of the list after `SELECT`. */
  constructor(readonly outputs = new Set<string>()) {}

  /** Add a table. With a second one, Drizzle writes the table before each column. */
  add(columns: ReadonlySet<string>): this {
    this.#columns = this.#tables++ ? NONE : columns;
    return this;
  }

  /** Set the columns of the query in parentheses after `FROM`. */
  derive(columns: ReadonlySet<string>): void {
    if (this.#tables === 1) this.#columns = columns;
  }

  /** Decide about a word later, because `FROM` comes after the list. */
  wait(index: number, name: string, sorts: boolean): void {
    this.#waiting.push({ index, name, sorts, output: false });
  }

  /** Use the word at this place as a name of the list too, if it is a column. */
  output(index: number): void {
    const last = this.#waiting.at(-1);
    if (last?.index === index) last.output = true;
  }

  /** Add the places of the words that are columns. */
  settle(shown: Set<number>): void {
    for (const { index, name, sorts, output } of this.#waiting) {
      if (!this.#columns.has(name) && !(sorts && this.outputs.has(name))) continue;
      shown.add(index);
      if (output) this.outputs.add(name);
    }
    this.#waiting.length = 0;
  }
}

/** The part of a statement between two parentheses, or the whole statement. */
interface Level {
  scope: Scope;
  /** Whether the scope starts in this level. */
  own: boolean;
  clause: string;
  /** First token of the current item after `SELECT`. */
  item: number;
  /** Names of the first `SELECT`. */
  outputs?: Set<string>;
  /** Whether `UNION`, `EXCEPT` or `INTERSECT` joins several `SELECT`s. */
  compound: boolean;
  /** Query after `FROM`. */
  readonly derived: boolean;
  /** Name of the query after `WITH`. */
  readonly query?: string;
  /** Queries after a `WITH` in this level. */
  readonly queries: string[];
}

function unquoted(text: string): string {
  const [quote] = text;
  return /["'`[]/.test(quote) ? text.slice(1, -1).replaceAll(quote + quote, quote) : text;
}

/**
 * Find the double-quoted words that are names.
 *
 * SQLite reads a double-quoted word as a string when no name fits at its place. A word counts as a
 * name here only when its place allows nothing else, or when it is a column of the one table that
 * its query reads.
 *
 * @param tokens Statement without gaps.
 * @param relations Known tables and their columns.
 * @returns Index of each token that is a name.
 */
export function quotedNames(
  tokens: readonly Token[],
  relations: Relations,
): ReadonlySet<number> {
  const shown = new Set<number>();
  const at = (index: number) => tokens[index]?.source ?? '';
  /** Whether `AS (` or `AS [NOT] MATERIALIZED (` follows. `MATERIALIZED` alone can be a name. */
  function startsQuery(index: number): boolean {
    let next = index + 2;
    if (at(next) === 'NOT' && at(next + 1) === 'MATERIALIZED') next++;
    if (at(next) === 'MATERIALIZED') next++;
    return at(index + 1) === 'AS' && at(next) === '(';
  }
  /** Whether a query after `WITH` has its name here, with or without a list of columns. */
  const isQuery = (index: number) => at(index + 1) === '(' || startsQuery(index);
  const queries = new Map<string, ReadonlySet<string>>();
  // A query after `WITH` hides a table with the same name, also before its own place.
  const single = new Set<string>();
  for (let i = 1; i < tokens.length; i++) {
    if (!/^(?:WITH|RECURSIVE|,)$/.test(at(i - 1))) continue;
    if (!isQuery(i)) continue;
    const name = unquoted(at(i)).toLowerCase();
    if (queries.has(name) || relations.has(name)) single.delete(name);
    else single.add(name);
    queries.set(name, NONE);
  }

  function columns(index: number, call: boolean): ReadonlySet<string> {
    const { kind } = tokens[index] ?? {};
    if (kind === 'value' || at(index + 1) === '.' || (call && at(index + 1) === '(')) return NONE;
    const name = unquoted(at(index)).toLowerCase();
    return queries.get(name) ?? relations.get(name) ?? NONE;
  }

  const open = (scope: Scope, fields: Partial<Level> = {}): Level => ({
    scope,
    own: true,
    clause: '',
    item: 0,
    compound: false,
    derived: false,
    queries: [],
    ...fields,
  });
  let level = open(new Scope());
  let levels = [level];
  let target = NONE;

  /** Whether the token follows an operand, where only an alias can stand. */
  function isAlias(index: number): boolean {
    if (at(index - 1) === 'AS') return true;
    if (level.clause === 'INTO' || level.clause === 'UPDATE') return false;
    const kind = tokens[index - 1]?.kind;
    return at(index - 1) === ')' || kind === 'value' || kind === 'name' || kind === 'either' ||
      (kind === 'word' && isTable(index - 1));
  }

  function isTable(index: number): boolean {
    const before = at(index - 1);
    if (before === 'INTO' || before === 'UPDATE') return level.clause === before;
    return level.clause === 'FROM' &&
      (before === 'JOIN' || (before === 'FROM' && at(index - 2) !== 'DISTINCT'));
  }

  function endItem(end: number): void {
    const { scope, item } = level;
    const last = end - 1;
    const before = at(last - 1);
    level.item = end + 1;
    if (last === item) scope.output(last);
    else if (last > item && /^(?:either|name)$/.test(tokens[last].kind)) {
      const column = before === '.' && (last === item + 2 || last === item + 4);
      if (column || isAlias(last)) scope.outputs.add(unquoted(at(last)));
    }
  }

  function leave(end: number): void {
    if (level.clause === 'SELECT') endItem(end);
    if (level.own) level.scope.settle(shown);
    for (const name of level.queries) queries.set(name, NONE);
  }

  function start(scope: Scope): void {
    if (level.own) level.scope.settle(shown);
    level.scope = scope;
    level.own = true;
  }

  function word(text: string, index: number): void {
    const before = at(index - 1);
    if (text === 'SELECT') {
      start(new Scope());
      level.clause = text;
      level.item = index + 1;
      level.outputs ??= level.scope.outputs;
    } else if ((text === 'DISTINCT' || text === 'ALL') && before === 'SELECT') {
      level.item = index + 1;
    } else if (
      text === 'WITH' && (before === '(' || level.clause === '' || level.clause === 'INTO') &&
      (at(index + 1) === 'RECURSIVE' || isQuery(index + 1))
    ) {
      level.clause = text;
    } else if (COMPOUND.has(text) && !/^(?:SELECT|VALUES|ALL)$/.test(at(index + 1))) {
      // A name. Turso does not reserve these words.
      return;
    } else if (AFTER_LIST.has(text) && !(text === 'FROM' && before === 'DISTINCT')) {
      if (!level.own) {
        if (!EXPRESSIONS.has(text)) level.clause = '';
        return;
      }
      if (level.clause === 'SELECT') endItem(index);
      level.clause = text;
      if (COMPOUND.has(text)) level.compound = true;
      // Sorts the whole result, which has no columns of its own.
      if (text === 'ORDER' && level.compound) start(new Scope(level.outputs));
      if (text !== 'FROM') return;
      if (before === 'DELETE') target = columns(index + 1, true);
      level.scope.add(columns(index + 1, true));
    } else if (text === 'JOIN') {
      if (level.clause === 'ON') level.clause = 'FROM';
      level.scope.add(NONE);
    } else if (level.clause === 'FROM' && (text === 'ON' || text === 'USING')) {
      level.clause = 'ON';
    } else if (levels.length > 1) {
      if (text === 'VALUES') level.clause = text;
    } else if (text === 'INTO' || (text === 'UPDATE' && before !== 'DO')) {
      level.clause = text;
      target = columns(index + 1, false);
      if (text === 'UPDATE') level.scope.add(target);
    } else if (
      text === 'RETURNING' ||
      // `JOIN … ON conflict` reads a column.
      (text === 'CONFLICT' && before === 'ON' && /^(?:\(|DO)$/.test(at(index + 1)))
    ) {
      start(new Scope().add(target));
      level.clause = text;
    } else if (text === 'SET' || text === 'VALUES') {
      level.clause = text;
    }
  }

  function enter(index: number): void {
    // `name AS (`, `name AS MATERIALIZED (` and `name AS NOT MATERIALIZED (`
    let as = index - 1;
    if (at(as) === 'MATERIALIZED') as--;
    if (at(as) === 'NOT') as--;
    const query = at(as) === 'AS' ? unquoted(at(as - 1)).toLowerCase() : undefined;
    const { scope, clause } = level;
    level = open(scope, {
      own: false,
      clause: isTable(index - 1) && clause === 'INTO'
        ? 'COLUMNS'
        : EXPRESSIONS.has(clause)
        ? 'WHERE'
        : '',
      derived: clause === 'FROM' && at(index - 1) === 'FROM',
      query: query !== undefined && queries.has(query) ? query : undefined,
    });
    levels.push(level);
  }

  function quoted(index: number): void {
    const source = at(index);
    // A name that Drizzle writes has no line breaks.
    if (/\p{Cc}/u.test(source)) return;
    const [before, after] = [at(index - 1), at(index + 1)];
    const { clause } = level;
    if (
      before === '.' || after === '.' ||
      (clause === 'COLUMNS' && /^[(,]$/.test(before) && /^[),]$/.test(after)) ||
      (clause === '' && levels.length === 1 && before === 'VIEW') ||
      (clause === 'WITH' && /^(?:WITH|RECURSIVE|,)$/.test(before) && startsQuery(index)) ||
      (clause === 'SET' && after === '=' && (before === 'SET' || before === ',')) ||
      (ALIASES.has(clause) && (isTable(index) || isAlias(index)))
    ) shown.add(index);
    else if (EXPRESSIONS.has(clause)) {
      level.scope.wait(
        index,
        unquoted(source),
        clause === 'ORDER' || clause === 'GROUP',
      );
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const { kind, source } = tokens[i];
    if (kind === 'word') word(source, i);
    else if (kind === 'either') quoted(i);
    else if (source === ',' && level.clause === 'SELECT') endItem(i);
    else if (source === ',' && (level.clause === 'FROM' || level.clause === 'ON')) {
      level.clause = 'FROM';
      level.scope.add(NONE);
    } else if (source === '(') enter(i);
    else if (source === ')') {
      if (levels.length === 1) return new Set();
      leave(i);
      const { derived, query, outputs = NONE } = level;
      levels.pop();
      level = levels[levels.length - 1];
      if (derived) level.scope.derive(outputs);
      if (query !== undefined) {
        if (single.has(query)) queries.set(query, outputs);
        level.queries.push(query);
      }
    } else if (source === ';') {
      leave(i);
      level = open(new Scope());
      levels = [level];
      target = NONE;
    }
  }
  leave(tokens.length);
  return shown;
}
