import { quotedEnd } from '../variant-lexical.ts';

/** One JSX attribute with its exact range in the source. */
export interface JsxAttribute {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  readonly kind: 'flag' | 'string' | 'expression' | 'spread';
  /** Text between the quotes or braces; empty for a flag. */
  readonly value: string;
}

/** One JSX element, including the complete range of its children and closing tag. */
export interface JsxElement {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  readonly attributes: readonly JsxAttribute[];
}

/** Code positions of a module, separated from text a codemod must never rewrite. */
export interface SourceScan {
  readonly source: string;
  /**
   * The source with strings, comments, regular expressions, JSX text and JSX attribute names
   * blanked out. Offsets and line breaks match the source exactly.
   */
  readonly code: string;
  readonly elements: readonly JsxElement[];
  /** Offsets of the opening braces of JSX expression containers. */
  readonly containers: ReadonlySet<number>;
}

const EXPRESSION_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'default',
  'typeof',
  'in',
  'of',
  'delete',
  'void',
  'new',
  'else',
  'do',
  'await',
  'yield',
]);

/** Scan one module without evaluating it. Unsupported syntax throws, so a caller can fail closed. */
export function scanSource(source: string, jsx: boolean): SourceScan {
  const scanner = new Scanner(source, jsx);
  return scanner.scan();
}

class Scanner {
  readonly #out: string[];
  readonly #elements: JsxElement[] = [];
  readonly #containers = new Set<number>();
  /** The previous code token decides whether `/` and `<` can start a literal. */
  #previous = '';

  constructor(private readonly source: string, private readonly jsx: boolean) {
    this.#out = source.split('');
  }

  scan(): SourceScan {
    const end = this.#code(0, false);
    if (end !== this.source.length) throw new Error('Unbalanced closing brace');
    return {
      source: this.source,
      code: this.#out.join(''),
      elements: this.#elements.sort((left, right) => left.start - right.start),
      containers: this.#containers,
    };
  }

  #blank(start: number, end: number): void {
    for (let i = start; i < end; i++) if (this.#out[i] !== '\n') this.#out[i] = ' ';
  }

  #expectsExpression(): boolean {
    return this.#previous === '' || EXPRESSION_KEYWORDS.has(this.#previous) ||
      /^[=(:,[!&|?{};+\-*%~^<>]$/.test(this.#previous);
  }

  /** Skip a comment, or return the same offset. */
  #comment(i: number): number {
    const two = this.source.slice(i, i + 2);
    if (two !== '//' && two !== '/*') return i;
    const found = this.source.indexOf(two === '//' ? '\n' : '*/', i + 2);
    if (found < 0 && two === '/*') throw new Error('Unterminated comment');
    const end = found < 0 ? this.source.length : two === '//' ? found : found + 2;
    this.#blank(i, end);
    return end;
  }

  #code(start: number, stopAtBrace: boolean): number {
    const source = this.source;
    let depth = 0;
    let i = start;
    while (i < source.length) {
      const char = source[i];
      const skipped = this.#comment(i);
      if (skipped !== i) {
        i = skipped;
      } else if (/\s/.test(char)) {
        i++;
      } else if (char === "'" || char === '"') {
        const end = quotedEnd(source, i);
        this.#blank(i + 1, end - 1);
        this.#previous = ')';
        i = end;
      } else if (char === '`') {
        i = this.#template(i);
      } else if (char === '/' && this.#expectsExpression()) {
        i = this.#regex(i);
      } else if (char === '<' && this.#startsElement(i)) {
        i = this.#element(i);
        this.#previous = ')';
      } else if (/[\w$]/.test(char)) {
        const word = /^[\w$]+/.exec(source.slice(i, i + 256))![0];
        this.#previous = word;
        i += word.length;
      } else {
        if (char === '{') depth++;
        if (char === '}') {
          if (depth === 0) {
            if (stopAtBrace) return i + 1;
            throw new Error('Unbalanced closing brace');
          }
          depth--;
        }
        this.#previous = char;
        i++;
      }
    }
    if (stopAtBrace || depth) throw new Error('Unterminated block');
    return i;
  }

  #template(start: number): number {
    const source = this.source;
    let i = start + 1;
    while (i < source.length) {
      if (source[i] === '\\') {
        this.#blank(i, i + 2);
        i += 2;
      } else if (source[i] === '`') {
        this.#previous = ')';
        return i + 1;
      } else if (source.startsWith('${', i)) {
        this.#previous = '{';
        i = this.#code(i + 2, true);
      } else {
        this.#blank(i, i + 1);
        i++;
      }
    }
    throw new Error('Unterminated template literal');
  }

  #regex(start: number): number {
    const source = this.source;
    let group = false;
    for (let i = start + 1; i < source.length && source[i] !== '\n'; i++) {
      if (source[i] === '\\') i++;
      else if (source[i] === '[') group = true;
      else if (source[i] === ']') group = false;
      else if (source[i] === '/' && !group) {
        let end = i + 1;
        while (/[a-z]/i.test(source[end] ?? '')) end++;
        this.#blank(start, end);
        this.#previous = ')';
        return end;
      }
    }
    throw new Error('Unterminated regular expression');
  }

  #startsElement(i: number): boolean {
    if (!this.jsx || !this.#expectsExpression()) return false;
    const head = this.source.slice(i, i + 256);
    if (head.startsWith('<>')) return true;
    const name = /^<([A-Za-z_$][\w$.:-]*)/.exec(head)?.[1];
    // `<T,>() => ...` and `<T extends X>() => ...` are generic functions, not markup.
    if (!name || /^<(?:const\s+)?[\w$]+\s*(?:,|extends\s|=)/.test(head)) return false;
    const rest = this.source.slice(i);
    return rest.includes(`</${name}`) || rest.includes('/>');
  }

  #element(start: number): number {
    const source = this.source;
    const name = /^[\w$.:-]*/.exec(source.slice(start + 1, start + 256))![0];
    const attributes: JsxAttribute[] = [];
    let i = start + 1 + name.length;
    if (source[i] === '<') {
      let depth = 0;
      do {
        if (source[i] === '<') depth++;
        if (source[i] === '>' && source[i - 1] !== '=') depth--;
        i++;
      } while (depth && i < source.length);
    }
    while (source[i] !== '>' && !source.startsWith('/>', i)) {
      if (i >= source.length) throw new Error(`Unterminated <${name}> tag`);
      const next = this.#comment(i);
      if (next !== i) {
        i = next;
      } else if (/\s/.test(source[i])) {
        i++;
      } else {
        const attribute = this.#attribute(i);
        attributes.push(attribute);
        i = attribute.end;
      }
    }
    if (source[i] === '/') {
      this.#elements.push({ name, start, end: i + 2, attributes });
      return i + 2;
    }
    i++;
    while (i < source.length) {
      if (source[i] === '{') {
        i = this.#container(i);
      } else if (source.startsWith('</', i)) {
        const close = /^<\/\s*([\w$.:-]*)\s*>/.exec(source.slice(i, i + 256));
        if (close?.[1] !== name) throw new Error(`Expected a closing </${name}> tag`);
        i += close[0].length;
        this.#elements.push({ name, start, end: i, attributes });
        return i;
      } else if (source[i] === '<') {
        i = this.#element(i);
      } else {
        this.#blank(i, i + 1);
        i++;
      }
    }
    throw new Error(`Unterminated <${name}> element`);
  }

  #container(start: number): number {
    this.#containers.add(start);
    this.#previous = '{';
    return this.#code(start + 1, true);
  }

  #attribute(start: number): JsxAttribute {
    const source = this.source;
    if (source[start] === '{') {
      const end = this.#container(start);
      const value = source.slice(start + 1, end - 1);
      return { name: '', start, end, kind: 'spread', value };
    }
    const name = /^[\w$:-]+/.exec(source.slice(start, start + 256))?.[0];
    if (!name) throw new Error(`Unsupported JSX attribute near ${source.slice(start, start + 20)}`);
    this.#blank(start, start + name.length);
    const assign = /^\s*=\s*/.exec(source.slice(start + name.length, start + name.length + 256));
    if (!assign) {
      return { name, start, end: start + name.length, kind: 'flag', value: '' };
    }
    const from = start + name.length + assign[0].length;
    if (source[from] === '{') {
      const end = this.#container(from);
      const value = source.slice(from + 1, end - 1);
      return { name, start, end, kind: 'expression', value };
    }
    if (source[from] === '<') {
      const end = this.#element(from);
      return { name, start, end, kind: 'expression', value: source.slice(from, end) };
    }
    const close = source.indexOf(source[from], from + 1);
    if (!/['"]/.test(source[from] ?? '') || close < 0) {
      throw new Error(`Unsupported value for the ${name} attribute`);
    }
    this.#blank(from + 1, close);
    return { name, start, end: close + 1, kind: 'string', value: source.slice(from + 1, close) };
  }
}

/** One-based line number for a diagnostic. */
export function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split('\n').length;
}

/** The end of balanced type arguments at `<`, or the same offset when there are none. */
export function typeArgumentsEnd(code: string, start: number): number {
  if (code[start] !== '<') return start;
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    if (code[i] === '<') depth++;
    if (code[i] === '>' && code[i - 1] !== '=' && --depth === 0) return i + 1;
  }
  throw new Error('Unterminated type arguments');
}
