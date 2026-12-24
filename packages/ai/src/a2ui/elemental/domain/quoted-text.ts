/**
 * Reads the texts of an expression, in single or double quotes.
 *
 * @module
 */

const HEX4_RE = /^[0-9A-Fa-f]{4}$/;

const ESCAPES: Readonly<Record<string, string>> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  '"': '"',
  "'": "'",
  '/': '/',
  '\\': '\\',
};

/**
 * Reads up to the closing quote.
 *
 * `end` is the index of that quote, or `-1` when there is none. `text` is missing after an invalid
 * escape.
 */
export function readQuoted(
  source: string,
  start: number,
  quote: string,
): { readonly text?: string; readonly end: number } {
  let text = '';
  /** Depth of the braces inside `${…}`. */
  let depth = 0;
  /** Quote of a text inside `${…}`. */
  let inner = '';
  /** The character before, or nothing after an escape. */
  let previous = '';
  for (let index = start; index < source.length; index++) {
    const character = source[index]!;
    const opensPart = character === '{' && previous === '$';
    previous = character === '\\' ? '' : character;
    if (character === '\\') {
      const escape = source[++index] ?? '';
      if (escape === 'u') {
        const digits = source.slice(index + 1, index + 5);
        if (!HEX4_RE.test(digits)) return { end: index };
        text += String.fromCharCode(Number.parseInt(digits, 16));
        index += 4;
      } else {
        // A pattern such as `\d` keeps its backslash.
        text += Object.hasOwn(ESCAPES, escape) ? ESCAPES[escape] : `\\${escape}`;
      }
      continue;
    }
    if (depth === 0) {
      if (character === quote) return { text, end: index };
      if (opensPart) depth = 1;
    } else if (inner !== '') {
      if (character === inner) inner = '';
    } else if (character === '"' || character === "'") {
      inner = character;
    } else if (character === '{') {
      depth++;
    } else if (character === '}') {
      depth--;
    }
    text += character;
  }
  return { text, end: -1 };
}

/** Tells whether a string that {@link readQuoted} reads from `written` is the same as `value`. */
export function isReadAs(written: string, quote: string, value: string): boolean {
  const { text, end } = readQuoted(`${written}${quote}`, 0, quote);
  return text === value && end === written.length;
}
