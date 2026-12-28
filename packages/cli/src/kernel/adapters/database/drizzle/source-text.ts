/**
 * @module kernel/adapters/database/drizzle/source-text
 *
 * Zero-dependency reading of TypeScript and SQL text. The masks hide comments and the contents of
 * quotes and keep every position, so that a search in a mask only finds code, and the text of a
 * literal can be read at the same position in the source.
 */

/** Range of a text, without the character at `end`. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** Copies a text and replaces ranges of it with spaces. */
class Mask {
  #text = '';
  #copied = 0;

  constructor(private readonly source: string) {}

  hide(start: number, end: number): void {
    this.#text += this.source.slice(this.#copied, start) + ' '.repeat(end - start);
    this.#copied = end;
  }

  finish(): string {
    return this.#text + this.source.slice(this.#copied);
  }
}

function endOf(source: string, text: string, from: number): number {
  const found = source.indexOf(text, from);
  return found < 0 ? source.length : found;
}

/** Position of the quote that closes a string, or of the line end when none does. */
function endOfString(source: string, start: number): number {
  const quote = source[start];
  for (let at = start + 1; at < source.length; at++) {
    if (source[at] === '\\') at++;
    else if (source[at] === quote || source[at] === '\n') return at;
  }
  return source.length;
}

const BEFORE_REGEXP = /(?:^|[(,=:[!&|?{;+\-*%~^<>]|\b(?:return|typeof|case|in|of|void|throw))\s*$/;

/** Position of the slash that closes a regular expression, or undefined for a division. */
function endOfRegExp(source: string, start: number): number | undefined {
  if (!BEFORE_REGEXP.test(source.slice(Math.max(0, start - 40), start))) return undefined;
  let isClass = false;
  for (let at = start + 1; at < source.length && source[at] !== '\n'; at++) {
    const char = source[at];
    if (char === '\\') at++;
    else if (char === '[') isClass = true;
    else if (char === ']') isClass = false;
    else if (char === '/' && !isClass) return at;
  }
  return undefined;
}

/** Hide the comments of TypeScript, and the contents of strings and regular expressions. */
export function maskTypeScript(source: string): string {
  const mask = new Mask(source);
  // Number of open braces in each `${…}` around the position.
  const templates: number[] = [];
  const hideTemplate = (start: number): number => {
    for (let at = start; at < source.length; at++) {
      if (source[at] === '\\') at++;
      else if (source[at] === '`') {
        mask.hide(start, at);
        return at + 1;
      } else if (source[at] === '$' && source[at + 1] === '{') {
        mask.hide(start, at);
        templates.push(0);
        return at + 2;
      }
    }
    mask.hide(start, source.length);
    return source.length;
  };
  const special = /["'`/{}]/g;
  for (let found = special.exec(source); found; found = special.exec(source)) {
    const at = found.index;
    const char = found[0];
    let next = at + 1;
    if (char === '`') next = hideTemplate(next);
    else if (char === '"' || char === "'") {
      const end = endOfString(source, at);
      mask.hide(next, end);
      next = end + 1;
    } else if (char === '/') {
      const second = source[at + 1];
      if (second === '/' || second === '*') {
        next = second === '/' ? endOf(source, '\n', at) : endOf(source, '*/', at + 2) + 2;
        next = Math.min(next, source.length);
        mask.hide(at, next);
      } else {
        const end = endOfRegExp(source, at);
        if (end !== undefined) {
          mask.hide(next, end);
          next = end + 1;
        }
      }
    } else if (templates.length > 0) {
      if (char === '{') templates[templates.length - 1]!++;
      else if (templates.at(-1) === 0) {
        templates.pop();
        next = hideTemplate(next);
      } else templates[templates.length - 1]!--;
    }
    special.lastIndex = next;
  }
  return mask.finish();
}

/** Hide the comments of SQL, and the contents of strings and quoted names. */
export function maskSql(sql: string): string {
  const mask = new Mask(sql);
  const special = /--|\/\*|'|"|`|(?<![\w$])\$(?:[A-Za-z_]\w*)?\$/g;
  for (let found = special.exec(sql); found; found = special.exec(sql)) {
    const at = found.index;
    const [open] = found;
    let next: number;
    if (open === '--') {
      next = endOf(sql, '\n', at);
      mask.hide(at, next);
    } else if (open === '/*') {
      const bounds = /\/\*|\*\//g;
      bounds.lastIndex = at;
      let depth = 0;
      next = sql.length;
      for (let bound = bounds.exec(sql); bound; bound = bounds.exec(sql)) {
        depth += bound[0] === '/*' ? 1 : -1;
        if (depth === 0) {
          next = bounds.lastIndex;
          break;
        }
      }
      mask.hide(at, next);
    } else {
      const start = at + open.length;
      const isEscaped = open === "'" && /(?<![\w$"])[eE]$/.test(sql.slice(Math.max(0, at - 2), at));
      let end = isEscaped ? start : endOf(sql, open, start);
      while (isEscaped && end < sql.length && sql[end] !== "'") end += sql[end] === '\\' ? 2 : 1;
      end = Math.min(end, sql.length);
      // Two quotes in a row are one quote in the text, which the next match continues.
      mask.hide(start, end);
      next = Math.min(end + open.length, sql.length);
    }
    special.lastIndex = next;
  }
  return mask.finish();
}

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  r: '\r',
  t: '\t',
  b: '\b',
  f: '\f',
  v: '\v',
  0: '\0',
  '\n': '',
  '\r\n': '',
};

/** Give the characters that stand between the quotes of a JavaScript string their meaning. */
function decodeText(raw: string): string {
  return raw.replace(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/g,
    (_, point, unit, byte, char) =>
      char === undefined
        ? String.fromCodePoint(Number.parseInt(point ?? unit ?? byte, 16))
        : ESCAPES[char] ?? char,
  );
}

/** Position of the next character that is not white space. */
export function skipSpace(mask: string, from: number): number {
  let at = from;
  while (at < mask.length && /\s/.test(mask[at]!)) at++;
  return at;
}

/**
 * Read the string at a position of TypeScript code.
 *
 * @returns The text and the position after it, or undefined when no string with a fixed text starts
 *   there.
 */
export function readText(
  source: string,
  mask: string,
  from: number,
): { readonly text: string; readonly end: number } | undefined {
  const start = skipSpace(mask, from);
  const quote = mask[start];
  if (quote !== '"' && quote !== "'" && quote !== '`') return undefined;
  const end = mask.indexOf(quote, start + 1);
  if (end < 0 || (quote === '`' && mask.slice(start, end).includes('${'))) return undefined;
  return { text: decodeText(source.slice(start + 1, end)), end: end + 1 };
}

/** Code between two brackets. */
export interface BracketContent {
  /** Parts between the commas. An empty part does not count. */
  readonly parts: readonly TextRange[];
  /** Position of the closing bracket. */
  readonly close: number;
}

/** Split the code between the bracket at a position and the one that closes it at its commas. */
export function splitBrackets(mask: string, open: number): BracketContent {
  const parts: TextRange[] = [];
  const special = /[([{}\]),]/g;
  special.lastIndex = open + 1;
  let depth = 0;
  let start = open + 1;
  for (let found = special.exec(mask); found; found = special.exec(mask)) {
    const { index } = found;
    if ('([{'.includes(found[0])) depth++;
    else if (found[0] !== ',') depth--;
    if (depth < 0 || (depth === 0 && found[0] === ',')) {
      if (mask.slice(start, index).trim() !== '') parts.push({ start, end: index });
      start = index + 1;
    }
    if (depth < 0) return { parts, close: index };
  }
  return { parts, close: mask.length };
}

/** Properties of an object literal by name, as ranges of their values. */
export interface ObjectLiteral {
  readonly properties: ReadonlyMap<string, TextRange>;
  /** Parts after which a property that the object does not name can still have a value. */
  readonly hidden: readonly TextRange[];
}

/** `get`, `set`, `async` or `*` before the name of a member, and not as the name itself. */
const MEMBER_PREFIX = /^(?:(?:get|set|async)(?![\w$])(?=\s*[^\s:(,])|\*)\s*/;

/** Read the object literal at a position. The last property with a name counts. */
export function readObject(source: string, mask: string, open: number): ObjectLiteral {
  const properties = new Map<string, TextRange>();
  const hidden: TextRange[] = [];
  for (const { start, end } of splitBrackets(mask, open).parts) {
    const first = skipSpace(mask, start);
    let at = first;
    for (let prefix; (prefix = MEMBER_PREFIX.exec(mask.slice(at, end))); at += prefix[0].length);
    const quoted = readText(source, mask, at);
    const word = /^[\w$]+/.exec(mask.slice(at, end))?.[0];
    const name = quoted?.text ?? word;
    const colon = skipSpace(mask, quoted?.end ?? at + (word?.length ?? 0));
    if (name === undefined) {
      hidden.push({ start: first, end });
      // A spread can set every property again.
      for (const known of properties.keys()) properties.set(known, { start: first, end });
    } else if (mask[colon] === ':') properties.set(name, { start: colon + 1, end });
    // A short property, a method or an accessor has no value that can be read here.
    else properties.set(name, { start: first, end });
  }
  return { properties, hidden };
}
