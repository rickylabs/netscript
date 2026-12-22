import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { highlightTypeScript, typeScriptStructuralBracesByLine } from './ts-highlight.ts';

/** The kinds of text that the theme has a colour for, as in `--ns-code-syntax-<kind>`. */
export type Syntax =
  | 'comment'
  | 'function'
  | 'keyword'
  | 'number'
  | 'property'
  | 'punctuation'
  | 'string'
  | 'tag'
  | 'type';

/**
 * A piece of a line with one colour. `card` is the number of its type card, and `wrong` marks the
 * code that the compiler rejects.
 */
export type Token = readonly [text: string, syntax?: Syntax | '', card?: number, wrong?: true];

const TS_LANGUAGES = new Set(['ts', 'tsx', 'typescript', 'js', 'jsx', 'javascript', 'jsonc']);
const LANGUAGES = { bash, css, json, python, xml, yaml };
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
  title: 'function',
  function_: 'function',
  built_in: 'function',
  attr: 'property',
  attribute: 'property',
  property: 'property',
  variable: 'property',
  name: 'tag',
  tag: 'tag',
  'selector-tag': 'tag',
  punctuation: 'punctuation',
  operator: 'punctuation',
  'selector-class': 'type',
  'selector-id': 'type',
  meta: 'keyword',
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
  language = language.toLowerCase();
  if (TS_LANGUAGES.has(language)) {
    return highlightTypeScript(source, language.endsWith('x'), language === 'jsonc');
  }
  const grammar = hljs.getLanguage(language);
  if (!grammar) return source.split('\n').map((text) => [[text]]);
  const { value } = hljs.highlight(source, { language, ignoreIllegals: true });
  const lines: Token[][] = [[]];
  const syntax: (Syntax | '')[] = [''];
  for (const [piece, opened] of value.matchAll(/<span class="([^"]*)">|<\/span>|[^<]+/g)) {
    if (opened !== undefined) {
      const kinds = opened.split(' ').map((name) => {
        if (name === 'hljs-built_in' && language === 'css') return 'type';
        // highlight.js >=11.13 emits `hljs-attr` for Bash flags; defer to markShell so flags
        // stay `tag` and `--flag=value` splits `=` as `punctuation`.
        if (name === 'hljs-attr' && grammar.name === 'Bash') return '';
        return SYNTAX[name.replace('hljs-', '')];
      });
      const kind = kinds.findLast((found) => found !== undefined) ?? syntax.at(-1)!;
      // JSON has no keywords, and the highlighter calls `true` one.
      syntax.push(kind === 'keyword' && grammar.name === 'JSON' ? 'number' : kind);
    } else if (piece === '</span>') {
      syntax.pop();
    } else {
      const text = piece.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]);
      for (const [index, part] of text.split('\n').entries()) {
        if (index > 0) lines.push([]);
        if (!part) continue;
        const line = lines.at(-1)!;
        const role = syntax.at(-1)!;
        // Bash calls the tail of --yes and the value in MODE=local builtins.
        const fragment = grammar.name === 'Bash' && (role === 'function' || role === 'keyword') &&
          /[-=]$/.test(line.at(-1)?.[0] ?? '');
        if (role === 'punctuation') line.push([part, role]);
        else addToken(line, part, fragment ? '' : role);
      }
    }
  }
  return grammar.name === 'Bash' ? markShell(lines) : lines;
}

/** The text of a line without its colours. */
export function textOf(tokens: readonly Token[]): string {
  return tokens.map(([text]) => text).join('');
}

/**
 * For each line of a shell block, whether an unescaped trailing `\` immediately before the newline
 * continues the command onto the next line (outside comments and single-quoted strings).
 */
export function shellContinuations(lines: readonly string[]): boolean[] {
  let quote: "'" | '"' | undefined;
  return lines.map((line) => {
    let continues = false;
    let wordStart = quote === undefined;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote === "'") {
        if (ch === "'") quote = undefined;
        continue;
      }
      if (quote === '"') {
        if (ch === '\\') {
          if (i + 1 === line.length) continues = true;
          else i++;
        } else if (ch === '"') {
          quote = undefined;
        }
        continue;
      }
      if (ch === '#' && wordStart) break;
      if (ch === '\\') {
        if (i + 1 === line.length) continues = true;
        else {
          i++;
          wordStart = false;
        }
      } else if (ch === "'" || ch === '"') {
        quote = ch;
        wordStart = false;
      } else {
        wordStart = /[\s;|&()<>]/.test(ch);
      }
    }
    return continues;
  });
}

/** Keep interpolation and JSX braces, ignoring literal text, comments and quoted keys. */
export function structuralBracesByLine(source: string, language: string): string[] | undefined {
  language = language.toLowerCase();
  if (TS_LANGUAGES.has(language)) {
    return typeScriptStructuralBracesByLine(source, language.endsWith('x'), language === 'jsonc');
  }
  if (language !== 'json' && language !== 'css') return;
  return highlight(source, language).map((line) =>
    textOf(line.filter(([, role]) => !role || role === 'punctuation')).replace(/[^{}]/g, '')
  );
}

function addToken(line: Token[], text: string, syntax: Syntax | ''): void {
  const last = line.at(-1);
  const isSame = last && (last[1] ?? '') === syntax;
  const whole = isSame ? line.pop()![0] + text : text;
  line.push(syntax ? [whole, syntax] : [whole]);
}

const SHELL_COMMAND_KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until']);
const SHELL_NON_COMMAND_KEYWORDS = new Set(['for', 'in', 'case', 'select', 'function']);

/**
 * The Bash grammar knows builtins, strings and variables. Mark external commands and options
 * only in the remaining shell text, carrying the command position across continued lines.
 */
function markShell(lines: Token[][]): Token[][] {
  const continued = shellContinuations(lines.map(textOf));
  let command = true;
  return lines.map((line, index) => {
    const output: Token[] = [];
    for (const [text, role] of line) {
      if (role) {
        output.push([text, role]);
        if (role === 'function') command = false;
        else if (role === 'keyword') {
          const word = text.trim();
          if (SHELL_COMMAND_KEYWORDS.has(word)) command = true;
          else if (SHELL_NON_COMMAND_KEYWORDS.has(word)) command = false;
        }
        continue;
      }
      for (const [part] of text.matchAll(/\\.|\s+|&&|\|\|?|[;]|[^\s;&|\\]+|./g)) {
        if (/^(?:&&|\|\|?|;)$/.test(part)) {
          command = true;
          output.push([part, 'punctuation']);
        } else if (command && /^[A-Za-z_]\w*=/.test(part)) {
          const end = part.indexOf('=');
          output.push([part.slice(0, end), 'property'], ['=', 'punctuation']);
          if (end + 1 < part.length) output.push([part.slice(end + 1)]);
        } else if (/^--?\w/.test(part)) {
          const eq = part.indexOf('=');
          if (eq > 0) {
            output.push([part.slice(0, eq), 'tag'], ['=', 'punctuation']);
            if (eq + 1 < part.length) output.push([part.slice(eq + 1)]);
          } else {
            output.push([part, 'tag']);
          }
        } else if (command && /^[\w./]/.test(part)) {
          command = false;
          output.push([part, 'function']);
        } else addToken(output, part, '');
      }
    }
    if (!continued[index]) command = true;
    return output;
  });
}
