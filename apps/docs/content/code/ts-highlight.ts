import type { Syntax, Token } from './highlight.ts';

const KEYWORDS = new Set(
  ('abstract as async await break case catch class const continue debugger declare default delete ' +
    'do else enum export extends finally for from function if implements import in infer instanceof ' +
    'interface keyof let namespace new of override private protected public readonly return satisfies ' +
    'static super switch this throw try type typeof using var void while yield').split(' '),
);
const LITERALS = new Set(['true', 'false', 'null', 'undefined']);
const EXPECT_VALUE = new Set(
  ('= ( [ { , : ; ! & | ? + - * % ^ ~ < > => return throw case in of typeof void delete await ' +
    'yield else do && || ?? == === != !== <= >= += -= *= /= ??= ||= &&= ... / **').split(' '),
);
const WORD = /[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*/uy;
const NUMBER =
  /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?)n?/y;
const OPERATOR = /\.\.\.|\?\.|=>|[!=]==?|[<>]=|(?:\?\?|&&|\|\||\*\*)=?|\+\+|--|[-+*/%&|^]=|./sy;
const COMMENT = /\/\/[^\n\r]*|\/\*[\s\S]*?(?:\*\/|$)/y;
const QUOTED = /'(?:\\[\s\S]|[^'\\\r\n])*'?|"(?:\\[\s\S]|[^"\\\r\n])*"?/y;
const REGEX = /\/(?:\\[^\n\r]|\[(?:\\[^\n\r]|[^\]\\\n\r])*\]|[^/\\[\n\r])+\/[dgimsuvy]*/y;
const SPACE = /\s+/y;
const TAG_NAME = /[\w$:-]+/y;

function at(source: string, index: number, pattern: RegExp): string {
  pattern.lastIndex = index;
  return pattern.exec(source)?.[0] ?? '';
}

/** Look past a balanced list without mistaking the end of a string or an arrow for its end. */
function afterList(source: string, start: number, close: string): number {
  const open = source[start];
  let depth = 1;
  for (let i = start + 1; i < source.length; i++) {
    const skip = at(source, i, QUOTED) || at(source, i, COMMENT) || at(source, i, /=>/y);
    if (skip) i += skip.length - 1;
    else if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return i + 1;
    else if (close === '>' && source[i] === ';') break;
  }
  return -1;
}

function functionValue(source: string, start: number): boolean {
  const value = start + at(source, start, /\s*(?:async\s+)?/y).length;
  if (at(source, value, /function\b|[\w$]+\s*=>/y)) return true;
  if (source[value] !== '(') return false;
  const end = afterList(source, value, ')');
  return end > 0 && !!at(source, end, /\s*(?::[^=;]+)?=>/y);
}

interface Context {
  close: string;
  previous: string;
  before: string;
  type: boolean;
  ternaries: number;
  switchBody: boolean;
}

function wordRole(word: string, source: string, end: number, context: Context): Syntax | '' {
  const { previous, before, type, switchBody } = context;
  const next = end + at(source, end, SPACE).length;
  const member = previous === '.' || previous === '?.';
  const key = context.close !== ')' && at(source, next, /\??\s*:/y) && !context.ternaries &&
    ['', '{', ',', ';'].includes(previous) && !(switchBody && word === 'default');
  if (previous === 'function' || (previous === '*' && before === 'function')) return 'function';
  if (/^[A-Z][A-Z_\d]+$/.test(word)) return 'type';
  if (key) return functionValue(source, next + 1) ? 'function' : 'property';
  if (!member && KEYWORDS.has(word)) return 'keyword';
  if (!member && LITERALS.has(word)) return 'number';
  if (previous === 'new' && /^[A-Z]/.test(word)) return 'type';
  const args = source[next] === '<' ? afterList(source, next, '>') : next;
  if (args >= 0 && at(source, args, /\s*\(/y)) return 'function';
  if (type && previous !== 'typeof') return 'type';
  if (member) return 'property';
  return /^[A-Z]/.test(word) ? 'type' : '';
}

/** Lex the whole snippet. Nested expressions start with a fresh JS context and share the cursor. */
export function highlightTypeScript(source: string, jsx: boolean, jsonc: boolean): Token[][] {
  const lines: Token[][] = [[]];
  let pos = 0;

  function emit(text: string, role: Syntax | '' = 'punctuation') {
    pos += text.length;
    for (const [index, part] of text.split('\n').entries()) {
      if (index) lines.push([]);
      if (part) lines.at(-1)!.push(role ? [part, role] : [part]);
    }
  }

  function template() {
    let end = pos + 1;
    while (end < source.length) {
      if (source[end] === '`') break;
      if (source.startsWith('${', end)) {
        emit(source.slice(pos, end), 'string');
        emit('${');
        code('}');
        end = pos;
      } else end += source[end] === '\\' ? 2 : 1;
    }
    emit(source.slice(pos, end + 1), 'string');
  }

  function expression() {
    emit('{');
    code('}');
  }

  function element() {
    const closing = source.startsWith('</', pos);
    emit(closing ? '</' : '<');
    let name = true;
    while (pos < source.length) {
      const space = at(source, pos, SPACE);
      const part = at(source, pos, TAG_NAME);
      if (space) {
        name = false;
        emit(space, '');
      } else if (part) {
        emit(part, name ? (/^[A-Z]/.test(part) ? 'type' : 'tag') : 'property');
      } else if (source.startsWith('/>', pos)) return emit('/>');
      else if (source[pos] === '>') {
        emit('>');
        break;
      } else if (source[pos] === '{') expression();
      else if (/['"]/.test(source[pos])) emit(at(source, pos, QUOTED), 'string');
      else emit(source[pos]);
    }
    if (closing) return;
    while (pos < source.length) {
      if (source.startsWith('</', pos)) return element();
      if (source[pos] === '<') element();
      else if (source[pos] === '{') expression();
      else emit(at(source, pos, /[^<{]+/y), '');
    }
  }

  function code(close = '', switchBody = false, inType = false) {
    const context: Context = {
      close,
      previous: '',
      before: '',
      type: inType,
      ternaries: 0,
      switchBody,
    };
    let switchNext = false;
    let alias = false;
    let interfaceNext = false;
    while (pos < source.length) {
      const ch = source[pos];
      if (ch === close) return emit(ch);
      const space = at(source, pos, SPACE);
      const comment = at(source, pos, COMMENT);
      if (space || comment) {
        emit(space || comment, space ? '' : 'comment');
        continue;
      }
      const { previous, before } = context;
      const value = !previous || EXPECT_VALUE.has(previous) && before !== '.' && before !== '?.';
      const word = at(source, pos, WORD);
      const number = at(source, pos, NUMBER);
      const regex = value && ch === '/' && at(source, pos, REGEX);
      let token = 'value';
      if (word) {
        const role = wordRole(word, source, pos + word.length, context);
        emit(word, role);
        token = word;
        if (role === 'keyword') {
          if (word === 'type') alias = true;
          if (word === 'interface') interfaceNext = true;
          if (word === 'switch') switchNext = true;
          if (
            /^(?:as|satisfies|extends|implements|interface|class|enum|type|keyof|infer)$/.test(word)
          ) context.type = true;
        }
      } else if (number) emit(number, 'number');
      else if (regex) emit(regex, 'string');
      else if (ch === '"' || ch === "'") {
        const text = at(source, pos, QUOTED);
        emit(text, jsonc && at(source, pos + text.length, /\s*:/y) ? 'property' : 'string');
      } else if (ch === '`') template();
      else if (
        jsx && ch === '<' && value && at(source, pos, /<(?:[A-Za-z_$]|>)/y) &&
        !at(source, pos, /<[\w$]+\s*(?:,|extends\b)[^>]*>\s*\(/y)
      ) {
        element();
      } else if (ch === '{' || ch === '(' || ch === '[') {
        emit(ch);
        token = ch === '{' ? '}' : ch === '(' ? ')' : ']';
        // An object type and an object literal both use key: value, but only the former
        // introduces a type after the colon. A return annotation can precede a normal body.
        const typeBody = ch === '{' && (interfaceNext || context.type &&
            ['=', ':', '|', '&', ''].includes(previous));
        code(token, ch === '{' && switchNext, typeBody);
        if (ch === '{') {
          switchNext = false;
          interfaceNext = false;
          context.type = inType;
        }
      } else if (
        ch === '<' && (context.type || value || !/\s/.test(source[pos - 1])) &&
        afterList(source, pos, '>') > 0
      ) {
        emit('<');
        code('>', false, true);
        token = 'generic';
      } else {
        token = at(source, pos, OPERATOR);
        emit(token);
        if (token === '?' && !at(source, pos, /\s*:/y)) context.ternaries++;
        if (token === ':' && context.ternaries) context.ternaries--;
        else if (token === ':') {
          context.type = inType || previous === ')' || close === ')' ||
            (!['', '{', ',', ';'].includes(before) && !switchBody);
        } else if ([',', ';', '=', '=>'].includes(token)) {
          context.type = inType || (alias && token === '=');
          alias = false;
        }
      }
      context.before = previous;
      context.previous = token;
    }
  }
  code();
  return lines;
}
