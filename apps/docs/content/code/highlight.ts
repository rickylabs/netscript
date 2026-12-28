import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import ini from 'highlight.js/lib/languages/ini';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { commandWords } from './shell.ts';
import { highlightSql } from './sql.ts';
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
const LANGUAGES = {
  bash,
  css,
  ini,
  json,
  markdown,
  powershell,
  python,
  xml,
  yaml,
};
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
  section: 'keyword',
  bullet: 'punctuation',
  code: 'string',
  symbol: 'string',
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
  if (DOTENV.has(language)) return source.split('\n').map(dotenvLine);
  if (DIFF.has(language)) return highlightDiff(source);
  if (SQL.has(language)) return highlightSql(source);
  if (language === 'dockerfile') return highlightDockerfile(source);
  if (language === 'yaml' || language === 'yml') return withCommands(source);
  return highlightGrammar(source, language);
}

function highlightGrammar(source: string, language: string): Token[][] {
  const grammar = hljs.getLanguage(language);
  if (!grammar) return source.split('\n').map((text) => [[text]]);
  const { value } = hljs.highlight(source, { language, ignoreIllegals: true });
  const lines: Token[][] = [[]];
  const syntax: (Syntax | '')[] = [''];
  for (const [piece, opened] of value.matchAll(/<span class="([^"]*)">|<\/span>|[^<]+/g)) {
    if (opened !== undefined) {
      const kinds = opened.split(' ').map((name) => {
        // PowerShell calls its options literals.
        if (name === 'hljs-literal' && grammar.name === 'PowerShell') return 'tag';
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
        const role = grammar.name === 'PowerShell' && /^\$(?:true|false|null)$/.test(part)
          ? 'number'
          : syntax.at(-1)!;
        // Bash calls the tail of --yes and the value in MODE=local builtins.
        const fragment = grammar.name === 'Bash' && (role === 'function' || role === 'keyword') &&
          /[-=]$/.test(line.at(-1)?.[0] ?? '');
        if (role === 'punctuation' || (role === 'tag' && part === '=')) {
          line.push([part, 'punctuation']);
        } else if (!role && grammar.name !== 'Bash') plainPieces(line, part);
        else addToken(line, part, fragment ? '' : role);
      }
    }
  }
  return grammar.name === 'Bash' ? markShell(lines) : lines;
}

/** The brackets of a plain piece. */
function plainPieces(line: Token[], text: string): void {
  for (const [piece] of text.matchAll(/[(){}\[\],;]|[^(){}\[\],;]+/g)) {
    if (/^[(){}\[\],;]$/.test(piece)) line.push([piece, 'punctuation']);
    else addToken(line, piece, '');
  }
}

/** What `run:` starts in a workflow is a shell command, on the same line or indented below it. */
function withCommands(source: string): Token[][] {
  const lines = source.split('\n');
  const out = highlightGrammar(source, 'yaml');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*(?:- )?)(run:)(\s+)(.+)$/);
    if (!m) continue;
    const [, before, key, space, rest] = m;
    const first: Token[] = [...(before ? [[before] as Token] : []), [key, 'property'], [space]];
    if (!/^[|>][+-]?$/.test(rest)) {
      out[i] = [...first, ...highlightGrammar(rest, 'bash')[0]];
      continue;
    }
    out[i] = [...first, [rest, 'punctuation']];
    const start = i + 1;
    while (
      i + 1 < lines.length && (!lines[i + 1].trim() || lines[i + 1].search(/\S/) > before.length)
    ) i++;
    out.splice(
      start,
      i + 1 - start,
      ...highlightGrammar(lines.slice(start, i + 1).join('\n'), 'bash'),
    );
  }
  return out;
}

/** Each instruction, its image or its names. What `RUN` starts is a shell command. */
function highlightDockerfile(source: string): Token[][] {
  const lines = source.split('\n');
  const out: Token[][] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^(\s*)([A-Z]+)(\s+)(.*)$/);
    if (!m) {
      out.push(/^\s*#/.test(line) ? [[line, 'comment']] : line ? [[line]] : []);
      continue;
    }
    const [, indent, instruction, space, rest] = m;
    const first: Token[] = [...(indent ? [[indent] as Token] : []), [instruction, 'keyword'], [
      space,
    ]];
    if (/^(?:RUN|CMD|ENTRYPOINT)$/.test(instruction) && !rest.startsWith('[')) {
      let end = i;
      while (/\\$/.test(lines[end]) && end + 1 < lines.length) end++;
      const shell = highlight([rest, ...lines.slice(i + 1, end + 1)].join('\n'), 'bash');
      out.push([...first, ...shell[0]], ...shell.slice(1));
      i = end;
      continue;
    }
    for (const [part] of rest.matchAll(/"[^"]*"|\$\{?\w+\}?|--?[\w-]+|[\w./:@-]+|\s+|./g)) {
      const last = first.at(-1)![0];
      if (part[0] === '"') first.push([part, 'string']);
      else if (part[0] === '$') first.push([part, 'property']);
      else if (part[0] === '-') first.push([part, 'tag']);
      else if (/^[=[\],]$/.test(part)) first.push([part, 'punctuation']);
      else if (part === 'AS') first.push([part, 'keyword']);
      else if (instruction === 'FROM' && first.length === 2 + (indent ? 1 : 0)) {
        first.push([part, 'string']);
      } else if (/^(?:ENV|ARG)$/.test(instruction) && last === space) {
        first.push([part, 'property']);
      } else if (/^[\d.:]+$/.test(part)) first.push([part, 'number']);
      else addToken(first, part, '');
    }
    out.push(first);
  }
  return out;
}

const DOTENV = new Set(['dotenv', 'env', 'properties']);
const SQL = new Set(['sql', 'postgresql', 'tsql']);
const DIFF = new Set(['diff', 'patch']);

/** `NAME=value`. The value is a number, a literal or text, and `${NAME}` reads another one. */
function dotenvLine(line: string): Token[] {
  if (/^\s*#/.test(line)) return [[line, 'comment']];
  const m = line.match(/^(\s*(?:export\s+)?)([\w.]+)(\s*=\s*)(.*)$/);
  if (!m) return line ? [[line]] : [];
  const [, before, name, equals, rest] = m;
  const out: Token[] = [];
  if (before) out.push([before, 'keyword']);
  out.push([name, 'property'], [equals, 'punctuation']);
  const [, value, note] = rest.match(/^("[^"]*"|'[^']*'|.*?)(\s+#.*)?$/)!;
  if (/^(?:true|false|\d+(?:\.\d+)?)$/.test(value)) out.push([value, 'number']);
  else {
    for (const [part] of value.matchAll(/\$\{\w+\}|(?:(?!\$\{)[\s\S])+/g)) {
      out.push([part, part.startsWith('${') ? 'property' : 'string']);
    }
  }
  if (note) out.push([note, 'comment']);
  return out;
}

/** What a line of a diff does. The page gives it a ground, and the code keeps its colours. */
export type Change = 'added' | 'removed' | 'hunk' | 'file';

export function changeOf(line: string): Change | undefined {
  if (/^(?:---|\+\+\+) /.test(line)) return 'file';
  if (line.startsWith('@@')) return 'hunk';
  return line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : undefined;
}

/** The file name of a diff says which language it changes. NetScript diffs are TypeScript. */
function highlightDiff(source: string): Token[][] {
  const lines = source.split('\n');
  const named = source.match(/^\+\+\+ .*\.(\w+)\s*$/m)?.[1] ?? 'ts';
  const code = (kept: 'added' | 'removed'): Token[][] => {
    // Read the file before and after the change, so a string or a comment keeps its end.
    const text = lines.map((line) => {
      const change = changeOf(line);
      return change && change !== kept ? '' : line.slice(1);
    });
    return highlight(text.join('\n'), named);
  };
  const [before, after] = [code('removed'), code('added')];
  return lines.map((line, i) => {
    const change = changeOf(line);
    if (change === 'file' || change === 'hunk') return [[line, 'comment']];
    if (!line) return [];
    return [[line[0], 'punctuation'], ...(change === 'removed' ? before : after)[i]];
  });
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
  const words = commandWords();
  return lines.map((line, index) => {
    const output: Token[] = [];
    for (const [text, role] of line) {
      // The grammar finds the names of builtins everywhere. `--name jobs` starts nothing.
      if (role === 'function' && !command) {
        addToken(output, text, '');
        continue;
      }
      if (role) {
        output.push([text, role]);
        if (role === 'function') {
          command = false;
          words.end();
        } else if (role === 'keyword') {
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
          words.end();
          const eq = part.indexOf('=');
          if (eq > 0) {
            output.push([part.slice(0, eq), 'tag'], ['=', 'punctuation']);
            if (eq + 1 < part.length) output.push([part.slice(eq + 1)]);
          } else {
            output.push([part, 'tag']);
          }
        } else if (command && /^[\w./]/.test(part)) {
          command = false;
          words.start(part);
          output.push([part, 'function']);
        } else {
          if (/[(`]$/.test(part)) command = true;
          addToken(output, part, part.trim() ? words.next(part) : '');
        }
      }
    }
    if (!continued[index]) command = true;
    return output;
  });
}
