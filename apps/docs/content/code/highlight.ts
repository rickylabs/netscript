import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

/** The kinds of text that the theme has a colour for, as in `--ns-code-syntax-<kind>`. */
export type Syntax = 'comment' | 'keyword' | 'number' | 'string' | 'type';

/**
 * A piece of a line with one colour. `card` is the number of its type card, and `wrong` marks the
 * code that the compiler rejects.
 */
export type Token = readonly [text: string, syntax?: Syntax | '', card?: number, wrong?: true];

const LANGUAGES = { bash, css, json, python, typescript, xml, yaml };
for (const [name, grammar] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, grammar);

/** A class of the highlighter without an entry keeps the colour of the code around it. */
const SYNTAX: Readonly<Record<string, Syntax | ''>> = {
  comment: 'comment',
  quote: 'comment',
  doctag: 'comment',
  keyword: 'keyword',
  number: 'number',
  literal: 'number',
  string: 'string',
  regexp: 'string',
  link: 'string',
  type: 'type',
  class_: 'type',
  constant_: 'type',
  // The embedded expression of a template string looks like the string around it.
  subst: 'string',
};

/** Words without a colour in the highlighter: options of a command, and names such as `NOT_FOUND`. */
const WORDS: Readonly<Record<string, [words: RegExp, colour: (word: string) => Syntax]>> = {
  Bash: [/((?<=^|\s)--?\w[\w-]*)/, () => 'type'],
  TypeScript: [
    /(\basync(?= )|(?<![\w$])[A-Z][\w$]*[a-z_][\w$]*|(?<=\.)[A-Z][A-Z\d]+\b)/,
    (word) => word === 'async' ? 'keyword' : 'type',
  ],
};

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
};

/** Split source text into lines of coloured tokens. An unknown language has no colours. */
export function highlight(source: string, language: string): Token[][] {
  const grammar = hljs.getLanguage(language);
  if (!grammar) return source.split('\n').map((text) => [[text]]);
  const { value } = hljs.highlight(source, { language, ignoreIllegals: true });
  const lines: Token[][] = [[]];
  const syntax: (Syntax | '')[] = [''];
  for (const [piece, opened] of value.matchAll(/<span class="([^"]*)">|<\/span>|[^<]+/g)) {
    if (opened !== undefined) {
      const kinds = opened.split(' ').map((name) => SYNTAX[name.replace('hljs-', '')]);
      const kind = kinds.findLast((found) => found !== undefined) ?? syntax.at(-1)!;
      // JSON has no keywords, and the highlighter calls `true` one.
      syntax.push(kind === 'keyword' && grammar.name === 'JSON' ? 'number' : kind);
    } else if (piece === '</span>') {
      syntax.pop();
    } else {
      const text = piece.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]);
      for (const [index, part] of text.split('\n').entries()) {
        if (index > 0) lines.push([]);
        if (part) addToken(lines.at(-1)!, part, syntax.at(-1)!);
      }
    }
  }
  const words = WORDS[grammar.name ?? ''];
  return words ? lines.map((line) => markWords(line, ...words)) : lines;
}

/** The text of a line without its colours. */
export function textOf(tokens: readonly Token[]): string {
  return tokens.map(([text]) => text).join('');
}

const BRACE_LANGUAGE_MAP: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  js: 'typescript',
  jsx: 'typescript',
  javascript: 'typescript',
  json: 'json',
  jsonc: 'typescript',
  css: 'css',
};

const SKIP_BRACE_CLASSES = new Set([
  'hljs-attr',
  'hljs-string',
  'hljs-comment',
  'hljs-quote',
  'hljs-doctag',
  'hljs-regexp',
]);

/**
 * Extract structural `{` and `}` characters per line using language-aware tokenization over the
 * full code block, ignoring strings, comments, and regex literals while keeping template `${...}`
 * interpolation expressions active. Returns `undefined` for languages without brace validation.
 */
export function structuralBracesByLine(source: string, language: string): string[] | undefined {
  const mapped = BRACE_LANGUAGE_MAP[language.toLowerCase()];
  if (!mapped) return undefined;
  const { value } = hljs.highlight(source, { language: mapped, ignoreIllegals: true });
  const lines: string[] = [''];
  const skip: boolean[] = [false];
  for (const [piece, opened] of value.matchAll(/<span class="([^"]*)">|<\/span>|[^<]+/g)) {
    if (opened !== undefined) {
      const classes = opened.split(' ');
      if (classes.includes('hljs-subst')) skip.push(false);
      else if (classes.some((name) => SKIP_BRACE_CLASSES.has(name))) skip.push(true);
      else skip.push(skip.at(-1)!);
    } else if (piece === '</span>') {
      skip.pop();
    } else {
      const text = piece.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]);
      const hidden = skip.at(-1)!;
      for (const [index, part] of text.split('\n').entries()) {
        if (index > 0) lines.push('');
        if (!hidden) {
          const braces = part.replace(/[^{}]/g, '');
          if (braces) lines[lines.length - 1] += braces;
        }
      }
    }
  }
  return lines;
}

function addToken(line: Token[], text: string, syntax: Syntax | ''): void {
  const last = line.at(-1);
  const isSame = last && (last[1] ?? '') === syntax;
  const whole = isSame ? line.pop()![0] + text : text;
  line.push(syntax ? [whole, syntax] : [whole]);
}

/** Colour the words that the highlighter leaves without a colour. */
function markWords(
  line: readonly Token[],
  words: RegExp,
  colour: (word: string) => Syntax,
): Token[] {
  return line.flatMap(([text, syntax]): Token[] => {
    if (syntax) return [[text, syntax]];
    // The words have the odd places, because the expression has one group.
    const parts = text.split(words).map((part, index): Token =>
      index % 2 ? [part, colour(part)] : [part]
    );
    return parts.filter(([part]) => part);
  });
}
