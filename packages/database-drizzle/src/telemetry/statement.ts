import type { SpaceDialect } from '../domain/space.ts';
import { quotedNames, type Relations, type Token } from './names.ts';

/** Longest text that a span carries, in characters. */
const LIMIT = 4096;
const CUT = ' …';

/**
 * How one dialect writes a statement. Each pattern is tried at the same place, in this order, and a
 * character that fits none of them makes the whole statement unknown.
 */
interface Grammar {
  /** Text between tokens. Becomes one space. */
  readonly gap: RegExp;
  /** Block comments contain block comments. A regular expression cannot count them. */
  readonly nested?: boolean;
  /** Values, always written as `?`. */
  readonly value: RegExp;
  /** Placeholders and quoted names, copied as they are. */
  readonly name: RegExp;
  /** Double-quoted text, which can be a name or a string. Its place in the statement decides. */
  readonly either?: RegExp;
  /** Keywords and plain names. */
  readonly word: RegExp;
  /** One punctuation character that starts no comment. */
  readonly mark: RegExp;
  /** Commands that can start a statement. */
  readonly commands: ReadonlySet<string>;
  /** Commands that can follow a statement without a semicolon. */
  readonly refused?: ReadonlySet<string>;
}

const SPACE = String.raw`[ \t\n\r\f\v]+`;
// Engines disagree about a carriage return on its own, so it leaves the comment without an end.
const LINE = String.raw`[^\r\n]*(?:\r?\n|$)`;
const BLOCK = String.raw`\/\*(?:(?!\/\*|\*\/)[\s\S])*\*\/`;
// A number that touches a letter, a quote or another dot belongs to a token that we do not know.
const NUMBER = String
  .raw`(?:0[xX][0-9a-fA-F]+(?:_[0-9a-fA-F]+)*|0[oO][0-7]+(?:_[0-7]+)*|0[bB][01]+(?:_[01]+)*|(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+)?)(?![\w$.'"\x60]|[^\x00-\x7f])`;
// Server settings decide whether a backslash hides the quote after it. Such a string is unknown.
const escaped = (quote: string) =>
  `${quote}[^${quote}\\\\]*(?:(?:${quote}${quote}|\\\\[^${quote}])[^${quote}\\\\]*)*${quote}(?!${quote})`;
const doubled = (quote: string) =>
  `${quote}[^${quote}]*(?:${quote}${quote}[^${quote}]*)*${quote}(?!${quote})`;
const quoted = (open: string, close = open) =>
  `${open}[^${close}\\x00-\\x1f]*(?:${close}${close}[^${close}\\x00-\\x1f]*)*${close}(?!${close})`;
const NO_COMMENT = String.raw`(?!--|\/\*)`;

const pattern = (...sources: readonly string[]) => new RegExp(sources.join('|'), 'y');
const words = (list: string) => new Set(list.split(' '));

const QUERIES = 'SELECT WITH INSERT UPDATE DELETE CREATE';
const SQLITE: Grammar = {
  gap: pattern(SPACE, `--${LINE}`, BLOCK),
  value: pattern(`[xX]?${doubled("'")}`, NUMBER),
  name: pattern(
    String.raw`\?\d*(?!\w)`,
    // `$name::part(any text)` is one placeholder.
    String.raw`[:@$][\w$]+(?![\w$(]|::)`,
    quoted('`'),
    String.raw`\[[^\]\x00-\x1f]+\]`,
  ),
  either: pattern(doubled('"')),
  word: pattern(String.raw`[A-Za-z_][\w$]*`),
  mark: pattern(String.raw`${NO_COMMENT}[-+*/%=<>!~&|(),.;]`),
  commands: words(`${QUERIES} VALUES REPLACE`),
};

const GRAMMARS: Readonly<Record<SpaceDialect, Grammar>> = {
  postgres: {
    gap: pattern(SPACE, `--${LINE}`),
    nested: true,
    value: pattern(
      String.raw`[eE]'[^'\\]*(?:(?:''|\\[\s\S])[^'\\]*)*'(?!')`,
      `[bBxXnN]?${escaped("'")}`,
      String.raw`\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$`,
      NUMBER,
    ),
    name: pattern(String.raw`\$\d+(?![\w$])`, quoted('"')),
    word: pattern(String.raw`(?![eE]')[A-Za-z_][\w$]*`),
    mark: pattern(String.raw`${NO_COMMENT}[-+*/%=<>!~&|(),.;:@#?^\[\]]`),
    commands: words(`${QUERIES} MERGE VALUES CALL ALTER`),
  },
  mysql: {
    // The server runs the text of `/*! … */`.
    gap: pattern(SPACE, `--(?=[\\x00-\\x20]|$)${LINE}`, `#${LINE}`, `(?!\\/\\*M?!)${BLOCK}`),
    value: pattern(`[bBxXnN]?${escaped("'")}`, escaped('"'), NUMBER),
    name: pattern(String.raw`\?`, quoted('`')),
    word: pattern(String.raw`[A-Za-z_][\w$]*`),
    mark: pattern(String.raw`${NO_COMMENT}[-+*/%=<>!~&|(),.;:@^]`),
    commands: words(`${QUERIES} VALUES REPLACE CALL`),
  },
  mssql: {
    gap: pattern(SPACE, `--${LINE}`),
    nested: true,
    value: pattern(`[nN]?${doubled("'")}`, doubled('"'), String.raw`\$?${NUMBER}`),
    name: pattern(
      String.raw`@{1,2}[\w@$#]+`,
      String.raw`\$(?:action|identity|rowguid|partition)\b`,
      quoted(String.raw`\[`, String.raw`\]`),
    ),
    word: pattern(String.raw`#{0,2}[A-Za-z_][\w@$#]*`),
    mark: pattern(String.raw`${NO_COMMENT}[-+*/%=<>!~&|(),.;:^]`),
    commands: words(`${QUERIES} MERGE`),
    refused: words(
      'ALTER BACKUP BEGIN BULK CHECKPOINT CLOSE COMMIT CREATE DBCC DEALLOCATE DECLARE DENY DROP ' +
        'EXEC EXECUTE GOTO GRANT KILL OPEN PRINT RAISERROR RECONFIGURE RESTORE RETURN REVERT ' +
        'REVOKE ROLLBACK SAVE SETUSER SHUTDOWN TRUNCATE USE',
    ),
  },
  sqlite: SQLITE,
  turso: SQLITE,
};

const MODIFIERS = words('OR REPLACE TEMP TEMPORARY RECURSIVE MATERIALIZED');
const DEFINITIONS = words('VIEW POLICY');
/** Word before the options of a view, for each command. */
const OPTIONS: Readonly<Record<string, string>> = { CREATE: 'WITH', ALTER: 'SET' };
/** Commands that a `SET` belongs to, and commands after which it starts another statement. */
const WITH_SET = words('UPDATE INSERT REPLACE ALTER');
const WITHOUT_SET = words('SELECT VALUES DELETE CREATE CALL');
const NONE: Relations = new Map();
const KINDS = ['value', 'name', 'either', 'word', 'mark'] as const;
type Kind = Token['kind'];

/** Return a block comment with the comments inside it, or `undefined` when it does not end. */
function blockComment(text: string, start: number): string | undefined {
  const edge = /\/\*|\*\//g;
  edge.lastIndex = start;
  let depth = 0;
  for (let match = edge.exec(text); match; match = edge.exec(text)) {
    depth += match[0] === '/*' ? 1 : -1;
    if (depth === 0) return text.slice(start, edge.lastIndex);
  }
  return undefined;
}

/** Words that decide how the next token reads. */
class Reader {
  /** Command of the current statement. Empty between statements. */
  #command = '';
  /** `CREATE` or `ALTER` still waits for its object. */
  #defining = false;
  /** Open parentheses in the options of a view. */
  #options = 0;
  /** Whether the command can have a `SET` here. */
  #settable = false;
  /** Words since `SET`. A second one means a setting with a bare word as its value. */
  #setting = 0;
  #previous = '';

  constructor(readonly grammar: Grammar) {}

  /** Return the text to show, or `undefined` for a statement that the grammar does not cover. */
  read(kind: Kind, token: string): string | undefined {
    if (kind !== 'word') {
      if (this.#defining || (!this.#command && token !== '(')) return undefined;
      if (kind !== 'mark' && this.#setting === 2) return undefined;
      this.#setting = 0;
    }
    const word = kind === 'word' ? token.toUpperCase() : token;
    let text: string | undefined = token;
    if (kind === 'value') text = '?';
    else if (kind === 'mark') this.#mark(token);
    // An option takes a word or a quoted name as its value.
    else if (this.#options && !this.#namesOption()) text = '?';
    else if (kind === 'word') text = this.#word(token, word);
    this.#previous = word;
    return text;
  }

  /** Whether the text can end here. */
  get complete(): boolean {
    return !this.#defining;
  }

  #word(token: string, word: string): string | undefined {
    if (!this.#command) {
      if (!this.grammar.commands.has(word)) return undefined;
      this.#command = word;
      this.#settable = WITH_SET.has(word);
      this.#defining = word === 'CREATE' || word === 'ALTER';
      return token;
    }
    if (this.#defining) {
      this.#defining = !DEFINITIONS.has(word);
      return this.#defining && (this.#command === 'ALTER' || !MODIFIERS.has(word))
        ? undefined
        : token;
    }
    if (this.grammar.refused?.has(word)) return undefined;
    if (word === 'UPDATE' && !WITHOUT_SET.has(this.#command)) this.#settable = true;
    else if (WITHOUT_SET.has(word) && this.#command !== 'UPDATE') this.#settable = false;
    if (word === 'SET') {
      if (!this.#settable) return undefined;
      this.#settable = false;
      this.#setting = 1;
    } else if (this.#setting && ++this.#setting > 2) return undefined;
    return (word === 'TRUE' || word === 'FALSE') && this.#previous !== '.' ? '?' : token;
  }

  #mark(token: string): void {
    if (token === ';') this.#command = '';
    else if (token === ')' && this.#options) this.#options--;
    else if (token === '(' && (this.#options || OPTIONS[this.#command] === this.#previous)) {
      this.#options++;
    }
  }

  #namesOption(): boolean {
    return this.#options === 1 && (this.#previous === '(' || this.#previous === ',');
  }
}

/**
 * Return the text of a statement without its values and comments.
 *
 * Placeholders stay as they are written and each literal becomes `?`. A statement with a part that
 * the dialect's grammar does not cover returns `undefined`.
 *
 * @param statement SQL text as the driver receives it.
 * @param dialect Engine that reads the text.
 * @param relations Known tables and columns. SQLite and Turso can read a double-quoted word as a
 * string, so an unknown one becomes `?`.
 */
export function cleanStatement(
  statement: string,
  dialect: SpaceDialect,
  relations: Relations = NONE,
): string | undefined {
  const grammar = GRAMMARS[dialect];
  const reader = new Reader(grammar);
  const tokens: Array<Token & { readonly text: string; readonly gap: boolean }> = [];
  let gap = false;
  let at = 0;

  function match(token: RegExp | undefined): string | undefined {
    if (!token) return undefined;
    token.lastIndex = at;
    return token.exec(statement)?.[0];
  }

  while (at < statement.length) {
    const comment = grammar.nested && statement.startsWith('/*', at);
    const space = comment ? blockComment(statement, at) : match(grammar.gap);
    if (space) {
      at += space.length;
      gap = true;
      continue;
    }
    let token: string | undefined;
    const kind = KINDS.find((candidate) => token = match(grammar[candidate]));
    if (!kind || !token) return undefined;
    at += token.length;
    const text = reader.read(kind, token);
    if (text === undefined) return undefined;
    tokens.push({ kind, source: kind === 'word' ? token.toUpperCase() : token, text, gap });
    gap = false;
  }
  if (!tokens.length || !reader.complete) return undefined;

  const names = grammar.either && quotedNames(tokens, relations);
  let text = '';
  let end = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.gap && text) text += ' ';
    text += token.kind === 'either' && !names?.has(index) ? '?' : token.text;
    if (text.length > LIMIT) return text.slice(0, end) + CUT;
    if (text.length <= LIMIT - CUT.length) end = text.length;
  }
  return text;
}
