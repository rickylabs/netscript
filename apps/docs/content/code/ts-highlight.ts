import type { Syntax, Token } from './highlight.ts';

const KEYWORDS = new Set(
  ('abstract as async await break case catch class const continue debugger declare default delete ' +
    'do else enum export extends finally for from function if implements import in infer instanceof ' +
    'interface keyof let namespace new of override private protected public readonly return satisfies ' +
    'static super switch this throw try type typeof using var void while yield').split(' '),
);
const LITERALS = new Set(['true', 'false', 'null', 'undefined']);
const EXPECT_VALUE = new Set(
  ('= ( [ { , : ; ! & | ? + - * % ^ ~ < > => return throw case default in of typeof void delete ' +
    'await yield else do && || ?? == === != !== <= >= += -= *= /= ??= ||= &&= ... / ** ' +
    'control-paren').split(' '),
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

function skipTemplate(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '`') return i + 1;
    if (source[i] === '\\') i += 2;
    else if (source.startsWith('${', i)) {
      const end = afterList(source, i + 1, '}');
      if (end < 0) return source.length;
      i = end;
    } else i++;
  }
  return source.length;
}

/** Look past a balanced list without mistaking strings, templates, comments, or operators for its end. */
function afterList(source: string, start: number, close: string): number {
  const open = source[start];
  let depth = 1;
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '`') {
      i = skipTemplate(source, i) - 1;
      continue;
    }
    const skip = at(source, i, QUOTED) || at(source, i, COMMENT) ||
      (close === '>' ? at(source, i, /=>|[<>]=/y) : at(source, i, /=>/y));
    if (skip) {
      i += skip.length - 1;
      continue;
    }
    if (close === '>') {
      if (ch === '(') parens++;
      else if (ch === ')') {
        if (parens === 0) return -1;
        parens--;
      } else if (ch === '[') brackets++;
      else if (ch === ']') {
        if (brackets === 0) return -1;
        brackets--;
      } else if (ch === '{') braces++;
      else if (ch === '}') {
        if (braces === 0) return -1;
        braces--;
      } else if (
        parens === 0 && brackets === 0 && braces === 0 &&
        (ch === ';' || at(source, i, /&&|\|\||\?\?/y))
      ) {
        return -1;
      }
    }
    if (ch === open) depth++;
    else if (ch === close && --depth === 0) {
      return close !== '>' || (parens === 0 && brackets === 0 && braces === 0) ? i + 1 : -1;
    }
  }
  return -1;
}

function isArrowAfterParen(source: string, closeParen: number): boolean {
  let i = closeParen + at(source, closeParen, SPACE).length;
  if (source.startsWith('=>', i)) return true;
  if (source[i] !== ':') return false;
  i++;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '`') {
      i = skipTemplate(source, i);
      continue;
    }
    const skip = at(source, i, QUOTED) || at(source, i, COMMENT);
    if (skip) {
      i += skip.length;
      continue;
    }
    if (source.startsWith('=>', i)) return true;
    if (ch === '{' || ch === '(' || ch === '[' || ch === '<') {
      const end = afterList(
        source,
        i,
        ch === '{' ? '}' : ch === '(' ? ')' : ch === '[' ? ']' : '>',
      );
      if (end < 0) return false;
      i = end;
      continue;
    }
    if (ch === ';' || ch === '=') return false;
    i++;
  }
  return false;
}

function isGenericArrow(source: string, start: number): boolean {
  const end = afterList(source, start, '>');
  if (end < 0) return false;
  const open = end + at(source, end, SPACE).length;
  if (source[open] !== '(') return false;
  const inner = source.slice(start + 1, end - 1).trim();
  if (
    !/^(?:const\s+)?[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*\s*(?:,|extends\b|=)/u.test(
      inner,
    )
  ) {
    return false;
  }
  const closeParen = afterList(source, open, ')');
  return closeParen > 0 && isArrowAfterParen(source, closeParen);
}

function functionValue(source: string, start: number): boolean {
  const value = start + at(source, start, /\s*(?:async\s+)?/y).length;
  if (at(source, value, /function\b|[\w$]+\s*=>/y)) return true;
  if (source[value] === '<' && isGenericArrow(source, value)) return true;
  if (source[value] !== '(') return false;
  const end = afterList(source, value, ')');
  return end > 0 && isArrowAfterParen(source, end);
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
  const colon = at(source, next, /\??\s*:/y);
  const key = context.close !== ')' && Boolean(colon) && !context.ternaries &&
    ['', '{', ',', ';'].includes(previous) && !(switchBody && word === 'default');
  if (previous === 'function' || (previous === '*' && before === 'function')) return 'function';
  if (/^[A-Z][A-Z_\d]+$/.test(word)) return 'type';
  if (key) return functionValue(source, next + colon.length) ? 'function' : 'property';
  if (!member && KEYWORDS.has(word)) {
    return type && word === 'void' && previous !== 'typeof' ? 'type' : 'keyword';
  }
  if (!member && LITERALS.has(word)) return 'number';
  if (previous === 'new' && /^[A-Z]/.test(word)) return 'type';
  const args = source[next] === '<' ? afterList(source, next, '>') : next;
  if (args >= 0 && at(source, args, /\s*\(/y)) return 'function';
  if (type && previous !== 'typeof') return 'type';
  if (member) return 'property';
  return /^[A-Z]/.test(word) ? 'type' : '';
}

/** Lex the whole snippet. Nested expressions start with a fresh JS context and share the cursor. */
export function highlightTypeScript(
  source: string,
  jsx: boolean,
  jsonc: boolean,
  braces?: string[],
): Token[][] {
  const lines: Token[][] = [[]];
  if (braces) braces.push('');
  let pos = 0;

  function emit(text: string, role: Syntax | '' = 'punctuation', structural = false) {
    pos += text.length;
    for (const [index, part] of text.split('\n').entries()) {
      if (index) {
        lines.push([]);
        if (braces) braces.push('');
      }
      if (part) {
        lines.at(-1)!.push(role ? [part, role] : [part]);
        if (braces && structural) {
          const found = part.replace(/[^{}]/g, '');
          if (found) braces[braces.length - 1] += found;
        }
      }
    }
  }

  function template() {
    let end = pos + 1;
    while (end < source.length) {
      if (source[end] === '`') break;
      if (source.startsWith('${', end)) {
        emit(source.slice(pos, end), 'string');
        emit('${', 'punctuation', true);
        code('}');
        end = pos;
      } else end += source[end] === '\\' ? 2 : 1;
    }
    emit(source.slice(pos, end + 1), 'string');
  }

  function expression() {
    emit('{', 'punctuation', true);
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
      } else if (!closing && name && source[pos] === '<' && afterList(source, pos, '>') > 0) {
        emit('<');
        code('>', false, true);
        name = false;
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
      if (ch === close) return emit(ch, 'punctuation', ch === '}');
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
        !isGenericArrow(source, pos)
      ) {
        element();
      } else if (ch === '{' || ch === '(' || ch === '[') {
        emit(ch, 'punctuation', ch === '{');
        const matching = ch === '{' ? '}' : ch === '(' ? ')' : ']';
        // An object type and an object literal both use key: value, but only the former
        // introduces a type after the colon. A return annotation can precede a normal body.
        const wasInterface = interfaceNext;
        const typeBody = ch === '{' && (wasInterface || context.type &&
            ['=', ':', '|', '&', ''].includes(previous));
        code(matching, ch === '{' && switchNext, typeBody);
        token = ch === '(' && (previous === 'if' || previous === 'while' || previous === 'with')
          ? 'control-paren'
          : matching;
        if (ch === '{') {
          switchNext = false;
          interfaceNext = false;
          context.type = typeBody && !wasInterface ? context.type : inType;
        }
      } else if (ch === '<') {
        const genericEnd = (context.type || value || !/\s/.test(source[pos - 1]))
          ? afterList(source, pos, '>')
          : -1;
        const isGeneric = genericEnd > 0 &&
          (context.type || value ||
            Boolean(at(source, genericEnd, /\s*(?:[(.,;)\]}?:&|=`]|$)/y)));
        if (isGeneric) {
          emit('<');
          code('>', false, true);
          token = 'generic';
        } else {
          token = at(source, pos, OPERATOR);
          emit(token);
        }
      } else {
        token = at(source, pos, OPERATOR);
        emit(token, 'punctuation', token === '{' || token === '}');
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

/** Extract structural `{` and `}` characters per line, excluding JSX text, strings, regexes, and comments. */
export function typeScriptStructuralBracesByLine(
  source: string,
  jsx: boolean,
  jsonc: boolean,
): string[] {
  const braces: string[] = [];
  highlightTypeScript(source, jsx, jsonc, braces);
  return braces;
}
