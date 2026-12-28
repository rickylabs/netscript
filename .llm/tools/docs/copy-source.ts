/**
 * Finds the text that a reader sees in a TypeScript or TSX file, so `copy-policy.ts` can check it.
 *
 * Pages of `apps/docs` hold their words in string literals, templates and JSX. Each of them is
 * put together the way it is shown: `'a' + 'b'` is one sentence, an expression in a template or in
 * JSX counts as one unknown word, and the inline elements of a paragraph belong to its text.
 * Every character keeps its place in the file, so a finding names the right line.
 *
 * An exception is a comment on the line, or on the line above it: `// copy-ok: rule reason`.
 */
import { parse } from 'npm:@babel/parser@8.1.9';
import { checkCopy, COPY_RULES, type CopyFinding, type CopyRule } from './copy-policy.ts';
import { LEAD_FIELDS, TITLE_FIELDS, VISIBLE_FIELDS } from './copy-text.ts';

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

/** A text with the place in the file of each of its characters. */
interface Text {
  value: string;
  readonly at: number[];
}

type Role = 'title' | 'page title' | 'lead' | 'text';

/** An expression that the text shows. It is written as inline code, which no rule reads. */
const HOLE = '`x`';
const INLINE = new Set([
  'a',
  'b',
  'br',
  'em',
  'i',
  'mark',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
]);
const CODE = new Set(['code', 'kbd', 'pre', 'samp', 'script', 'style', 'svg']);
const SPOKEN = new Set(['aria-label', 'heading', 'placeholder']);

const isNode = (value: unknown): value is Node =>
  typeof (value as Node | null)?.type === 'string' && typeof (value as Node).start === 'number';
const nodes = (value: unknown): Node[] => (Array.isArray(value) ? value : [value]).filter(isNode);
const nameOf = (node: unknown): string =>
  isNode(node) ? String(node.name ?? node.value ?? '') : String(node ?? '');

const add = (text: Text, value: string, at: number): void => {
  text.value += value;
  for (let i = 0; i < value.length; i++) text.at.push(at);
};

/** Append the characters of a literal, with its escapes resolved. */
function cook(text: Text, source: string, start: number, end: number): void {
  const simple: Record<string, string> = { n: '\n', t: '\t', r: '', '\n': '' };
  for (let i = start; i < end; i++) {
    if (source[i] !== '\\') {
      add(text, source[i], i);
      continue;
    }
    const code = /^\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2}))/i.exec(
      source.slice(i, i + 12),
    );
    if (code) {
      add(text, String.fromCodePoint(parseInt(code[1] ?? code[2] ?? code[3], 16)), i);
      i += code[0].length - 1;
    } else {
      add(text, simple[source[i + 1]] ?? source[i + 1], i);
      i++;
    }
  }
}

const isText = ({ type }: Node): boolean => type === 'StringLiteral' || type === 'TemplateLiteral';
const isSum = (node: Node): boolean => node.type === 'BinaryExpression' && node.operator === '+';

/** Append a literal, a template or a sum of them. Anything else is one unknown word. */
function appendValue(text: Text, source: string, node: Node, inner: Node[]): void {
  if (node.type === 'StringLiteral') cook(text, source, node.start + 1, node.end - 1);
  else if (node.type === 'TemplateLiteral') {
    const holes = nodes(node.expressions);
    nodes(node.quasis).forEach((quasi, index) => {
      cook(text, source, quasi.start, quasi.end);
      if (holes[index]) appendHole(text, holes[index], inner);
    });
  } else if (isSum(node)) {
    appendValue(text, source, node.left as Node, inner);
    appendValue(text, source, node.right as Node, inner);
  } else appendHole(text, node, inner);
}

function appendHole(text: Text, node: Node, inner: Node[]): void {
  add(text, HOLE, node.start);
  inner.push(node);
}

/** Append the text of an element. Elements that stand on their own go to `inner`. */
function appendChildren(text: Text, source: string, node: Node, inner: Node[]): void {
  for (const child of nodes(node.children)) {
    if (child.type === 'JSXText') {
      for (let i = child.start; i < child.end; i++) {
        if (!/\s/.test(source[i])) add(text, source[i], i);
        else if (!/\s$/.test(text.value)) add(text, ' ', i);
      }
    } else if (child.type === 'JSXExpressionContainer') {
      const value = child.expression as Node;
      if (value.type !== 'JSXEmptyExpression') appendValue(text, source, value, inner);
    } else if (child.type === 'JSXElement') {
      const tag = nameOf((child.openingElement as Node).name);
      // A component inside a sentence, such as a link, is a part of that sentence.
      const isInline = INLINE.has(tag) || (/^[A-Z]/.test(tag) && !!text.value.trim());
      if (!CODE.has(tag) && !isInline) {
        add(text, '\n\n', child.start);
        inner.push(child);
        continue;
      }
      inner.push(...nodes((child.openingElement as Node).attributes));
      if (CODE.has(tag)) add(text, HOLE, child.start);
      else appendChildren(text, source, child, inner);
    } else if (child.type === 'JSXFragment') appendChildren(text, source, child, inner);
  }
}

/** What a property or an attribute with this name holds. */
const roleOf = (name: string): Role =>
  TITLE_FIELDS.has(name) || name === 'heading' ? 'title' : LEAD_FIELDS.has(name) ? 'lead' : 'text';

/** JSX and the type arguments of a plain TypeScript file exclude each other. */
function syntaxTree(source: string) {
  try {
    return parse(source, { sourceType: 'module', plugins: ['typescript'] });
  } catch {
    return parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  }
}

/** These pass the role of a property on to the values that they choose from. */
const CHOICE =
  /^(?:JSXExpressionContainer|ConditionalExpression|LogicalExpression|TS(?:As|Satisfies|NonNull)Expression)$/;

/** Every text of a file that a reader may see, with the role that it has on the page. */
function texts(source: string): { found: (Text & { role: Role })[]; comments: Node[] } {
  const ast = syntaxTree(source);
  const found: (Text & { role: Role })[] = [];
  const visit = (value: unknown, role: Role = 'text'): void => {
    if (Array.isArray(value)) return value.forEach((item) => visit(item, role));
    if (!isNode(value)) return;
    const node = value, inner: Node[] = [], text = { value: '', at: [], role };
    if (/^(?:Import|TS(?:Type|Literal|Interface|Union|Enum))/.test(node.type)) return;
    if (node.type === 'NewExpression' && /Error$/.test(nameOf(node.callee))) return;
    if (isText(node) || isSum(node)) {
      appendValue(text, source, node, inner);
      if (text.value.replaceAll(HOLE, '').trim()) found.push(text);
      return visit(inner);
    }
    if (node.type === 'JSXElement') {
      const { name, attributes } = node.openingElement as Node;
      const level = /^h([1-6])$/.exec(nameOf(name))?.[1];
      inner.push(...nodes(attributes));
      if (!CODE.has(nameOf(name))) {
        text.role = level === '1' ? 'page title' : level ? 'title' : 'text';
        appendChildren(text, source, node, inner);
        if (text.value.replaceAll(HOLE, '').trim()) found.push(text);
      }
      return visit(inner);
    }
    if (node.type === 'JSXFragment') {
      appendChildren(text, source, node, inner);
      if (text.value.replaceAll(HOLE, '').trim()) found.push(text);
      return visit(inner);
    }
    if (node.type === 'JSXAttribute') {
      const name = nameOf(node.name);
      // A class or an address is not text, but an expression can hold more elements.
      if (VISIBLE_FIELDS.has(name) || SPOKEN.has(name)) visit(node.value, roleOf(name));
      else if (isNode(node.value) && node.value.type === 'JSXExpressionContainer') {
        visit(node.value);
      }
      return;
    }
    if (node.type === 'ObjectProperty') return visit(node.value, roleOf(nameOf(node.key)));
    for (const [key, child] of Object.entries(node)) {
      if (!/^(?:loc|key|property|typeAnnotation|typeParameters|typeArguments)$/.test(key)) {
        visit(child, CHOICE.test(node.type) ? role : 'text');
      }
    }
  };
  visit(ast.program.body);
  return { found, comments: nodes(ast.comments) };
}

/** The rules that read a text with this role. No text here is the opening of a page. */
function rulesFor(role: Role, rules: readonly CopyRule[]): CopyRule[] {
  return rules.filter(({ reads }) =>
    reads !== 'openers' && !(role === 'lead' && /headings$/.test(reads ?? ''))
  );
}

/** Check the text of one TypeScript or TSX file. */
export function checkSource(
  source: string,
  rules: readonly CopyRule[] = COPY_RULES,
): CopyFinding[] {
  const { found, comments } = texts(source);
  const starts = [0], allowed = new Set<string>();
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  const lineOf = (at: number): number => {
    let low = 0, high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  for (const { value, start } of comments) {
    const rule = /^\s*copy-ok:\s*([\w-]+)\s+\S/.exec(String(value))?.[1];
    if (rule) [0, 1].forEach((next) => allowed.add(`${lineOf(start) + next} ${rule}`));
  }
  return found.flatMap(({ value, at, role }) => {
    const mark = role === 'page title' ? '# ' : role === 'text' ? '' : '## ';
    const text = mark + (mark ? value.replace(/\s/g, ' ') : value);
    const lines = text.split('\n');
    return checkCopy(text, rulesFor(role, rules)).map((finding) => {
      const before = lines.slice(0, finding.line - 1).reduce(
        (sum, { length }) => sum + length + 1,
        0,
      );
      const place = at[Math.max(0, before + finding.column - 1 - mark.length)] ?? at[0];
      const line = lineOf(place);
      return { ...finding, line, column: place - starts[line - 1] + 1 };
    });
  }).filter(({ line, rule }) => !allowed.has(`${line} ${rule}`))
    .sort((a, b) => a.line - b.line || a.column - b.column);
}
