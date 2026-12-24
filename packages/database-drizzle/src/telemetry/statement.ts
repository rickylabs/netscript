import type { SpaceDialect } from '../domain/space.ts';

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
  /** Double-quoted text that the engine reads as a name or, without a match, as a string. */
  readonly either?: RegExp;
  /** Keywords and plain names. */
  readonly word: RegExp;
  /** One punctuation character that starts no comment. */
  readonly mark: RegExp;
  /** Commands that can start a statement. */
  readonly commands: ReadonlySet<string>;
  /** Commands with bare words as arguments, refused at any place. */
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
    quoted('"'),
    quoted('`'),
    String.raw`\[[^\]\x00-\x1f]+\]`,
  ),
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
    // A batch needs no semicolon between its statements.
    refused: words('EXEC EXECUTE'),
  },
  sqlite: SQLITE,
  turso: {
    ...SQLITE,
    name: pattern(
      String.raw`\?\d*(?!\w)`,
      String.raw`[:@$][\w$]+(?![\w$(]|::)`,
      quoted('`'),
      String.raw`\[[^\]\x00-\x1f]+\]`,
    ),
    either: pattern(doubled('"')),
  },
};

const MODIFIERS = words('OR REPLACE TEMP TEMPORARY RECURSIVE MATERIALIZED');
const DEFINITIONS = words('VIEW POLICY');
/** Word before the options of a view, for each command. */
const OPTIONS: Readonly<Record<string, string>> = { CREATE: 'WITH', ALTER: 'SET' };
const NONE: ReadonlySet<string> = new Set();
const KINDS = ['value', 'name', 'either', 'word', 'mark'] as const;
type Kind = typeof KINDS[number];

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
  /** Inside the options of a view, which take bare words as values. */
  #options = false;
  /** Words since `SET`. A second one means a setting with a bare word as its value. */
  #setting = 0;
  #previous = '';

  constructor(readonly grammar: Grammar, readonly names: ReadonlySet<string>) {}

  /** Return the text to show, or `undefined` for a statement that the grammar does not cover. */
  read(kind: Kind, token: string, qualifies: boolean): string | undefined {
    if (kind !== 'word') {
      if (this.#defining || (!this.#command && token !== '(')) return undefined;
      if (kind !== 'mark' && this.#setting === 2) return undefined;
      this.#setting = 0;
    }
    let text: string | undefined = token;
    if (kind === 'value') text = '?';
    else if (kind === 'word') text = this.#word(token, token.toUpperCase());
    else if (kind === 'mark') this.#mark(token);
    else if (kind === 'either' && !this.#isName(token, qualifies)) text = '?';
    this.#previous = kind === 'word' ? token.toUpperCase() : token;
    return text;
  }

  /** Whether the text can end here. */
  get complete(): boolean {
    return !this.#defining;
  }

  #word(token: string, word: string): string | undefined {
    if (this.grammar.refused?.has(word)) return undefined;
    if (!this.#command) {
      if (!this.grammar.commands.has(word)) return undefined;
      this.#command = word;
      this.#defining = word === 'CREATE' || word === 'ALTER';
      return token;
    }
    if (this.#defining) {
      this.#defining = !DEFINITIONS.has(word);
      return this.#defining && (this.#command === 'ALTER' || !MODIFIERS.has(word))
        ? undefined
        : token;
    }
    if (word === 'SET') this.#setting = 1;
    else if (this.#setting && ++this.#setting > 2) return undefined;
    if (this.#options && this.#previous === '=') return '?';
    return (word === 'TRUE' || word === 'FALSE') && this.#previous !== '.' ? '?' : token;
  }

  #mark(token: string): void {
    if (token === ';') this.#command = '';
    else if (token === ')') this.#options = false;
    else if (token === '(' && OPTIONS[this.#command] === this.#previous) this.#options = true;
  }

  #isName(token: string, qualifies: boolean): boolean {
    // A string can hold any character. A name that Drizzle writes has no line breaks.
    if (/\p{Cc}/u.test(token)) return false;
    return qualifies || this.#previous === '.' || this.#previous === 'AS' ||
      this.names.has(token.slice(1, -1).replaceAll('""', '"'));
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
 * @param names Known tables and columns. Turso reads any other double-quoted word as a string.
 */
export function cleanStatement(
  statement: string,
  dialect: SpaceDialect,
  names: ReadonlySet<string> = NONE,
): string | undefined {
  const grammar = GRAMMARS[dialect];
  const reader = new Reader(grammar, names);
  let text = '';
  let cut = false;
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
    const part = reader.read(kind, token, statement[at] === '.');
    if (part === undefined) return undefined;
    const room = LIMIT - CUT.length - text.length;
    // The rest still has to be known, so the loop goes on after the cut.
    if (cut || part.length + 1 > room) cut = true;
    else text += gap && text ? ` ${part}` : part;
    gap = false;
  }
  if (!text || !reader.complete) return undefined;
  return cut ? text + CUT : text;
}
