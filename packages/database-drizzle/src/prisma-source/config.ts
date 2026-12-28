import { parse } from '@babel/parser';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Schema path in a Prisma config file, or the reason why it is unknown. */
export type PrismaConfigPath =
  | { readonly kind: 'path'; readonly path: string }
  /** The file names no schema. */
  | { readonly kind: 'none' }
  /** The value is only known when the code runs. */
  | { readonly kind: 'unknown'; readonly message: string };

interface Node {
  readonly type: string;
  readonly [key: string]: unknown;
}

/** Thrown for each expression that this module does not evaluate. */
class UnknownValue extends Error {}

const PRISMA_CONFIG = /^(?:npm:)?(?:prisma(?:@[^/]+)?\/config|@prisma\/config(?:@[^/]+)?)$/;
const PATH_MODULE = /^(?:node:path|path|(?:jsr:)?@std\/path(?:@[^/]+)?)$/;
const URL_MODULE = /^(?:node:url|url)$/;
const WRAPPERS = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
]);
const NOT_AN_OBJECT =
  'The settings are not written as an object in this file. Write `export default defineConfig({ … })`.';
const NOT_A_PATH =
  "The path in `schema` is only known when the file runs. Write it as text, such as `schema: 'schema'`.";

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null &&
  typeof (value as { type?: unknown }).type === 'string';

function* walk(value: unknown): Generator<Node> {
  if (Array.isArray(value)) { for (const item of value) yield* walk(item); }
  else if (isNode(value)) {
    yield value;
    for (const child of Object.values(value)) yield* walk(child);
  }
}

function unwrap(node: unknown): Node {
  let current = node as Node;
  while (WRAPPERS.has(current.type)) current = current.expression as Node;
  return current;
}

const nameOf = (node: unknown): string | undefined =>
  !isNode(node)
    ? undefined
    : node.type === 'Identifier'
    ? String(node.name)
    : node.type === 'StringLiteral'
    ? String(node.value)
    : undefined;

const isMember = (node: Node, object: string, property: string): boolean =>
  node.type === 'MemberExpression' && !node.computed && nameOf(node.object) === object &&
  nameOf(node.property) === property;

/** Read the values of one config file without running it. */
class ConfigReader {
  private readonly constants = new Map<string, Node>();
  private readonly imports = new Map<string, { readonly from: string; readonly name: string }>();
  /** Names whose value can change, or that this module does not know. */
  private readonly others = new Set<string>();
  private readonly pending = new Set<Node>();

  constructor(private readonly program: Node, private readonly file: string) {
    for (const statement of program.body as readonly Node[]) {
      const declared = statement.type === 'ExportNamedDeclaration' && isNode(statement.declaration)
        ? statement.declaration
        : statement;
      if (declared.type === 'ImportDeclaration') this.readImport(declared);
      else if (declared.type === 'VariableDeclaration') this.readVariables(declared);
      else if (isNode(declared.id)) this.others.add(nameOf(declared.id) ?? '');
    }
  }

  private readImport(node: Node): void {
    const from = String((node.source as Node).value);
    for (const item of node.specifiers as readonly Node[]) {
      const name = item.type === 'ImportSpecifier' ? nameOf(item.imported)! : '*';
      this.imports.set(nameOf(item.local)!, { from, name });
    }
  }

  private readVariables(node: Node): void {
    for (const { id, init } of node.declarations as readonly Node[]) {
      const name = nameOf(id);
      if (node.kind === 'const' && name !== undefined && isNode(init)) {
        this.constants.set(name, init);
      } else {
        for (const part of walk(id)) this.others.add(nameOf(part) ?? '');
      }
    }
  }

  /** The value that the file exports. */
  exported(): Node {
    const found: Node[] = [];
    for (const statement of this.program.body as readonly Node[]) {
      if (statement.type === 'ExportDefaultDeclaration') found.push(statement.declaration as Node);
      if (statement.type === 'TSExportAssignment') found.push(statement.expression as Node);
      if (statement.type === 'ExportNamedDeclaration') {
        for (const item of (statement.specifiers ?? []) as readonly Node[]) {
          if (nameOf(item.exported) !== 'default') continue;
          if (statement.source) throw new UnknownValue(NOT_AN_OBJECT);
          found.push(item.local as Node);
        }
      }
      if (statement.type === 'ExpressionStatement') {
        const { type, operator, left, right } = statement.expression as Node;
        if (
          type === 'AssignmentExpression' && operator === '=' &&
          isMember(left as Node, 'module', 'exports')
        ) found.push(right as Node);
      }
    }
    // `module.exports.schema = …` changes the exported object afterwards.
    const uses =
      [...walk(this.program)].filter((node) =>
        node.type === 'Identifier' && node.name === 'exports'
      ).length;
    const [value, ...more] = found;
    if (!value || more.length > 0 || uses > 1) throw new UnknownValue(NOT_AN_OBJECT);
    return value;
  }

  /** The object literal behind an expression. */
  object(expression: Node): Node {
    const node = unwrap(expression);
    if (node.type === 'ObjectExpression') return node;
    if (node.type === 'Identifier') {
      const name = String(node.name);
      const value = this.constants.get(name);
      const uses = [...walk(this.program)].filter((other) =>
        other.type === 'Identifier' && other.name === name
      ).length;
      // Any other use can change the object: the declaration and the export are two.
      if (value && uses === 2) {
        return this.object(value);
      }
    }
    if (node.type === 'CallExpression') {
      const { from, name } = this.imports.get(nameOf(node.callee) ?? '') ?? { from: '', name: '' };
      const [settings, ...rest] = node.arguments as readonly Node[];
      if (name === 'defineConfig' && PRISMA_CONFIG.test(from) && settings && rest.length === 0) {
        return this.object(settings);
      }
    }
    throw new UnknownValue(NOT_AN_OBJECT);
  }

  /** The text of an expression, or the URL of `new URL(…)` and `import.meta.url`. */
  private value(expression: unknown): string | URL {
    const node = unwrap(expression);
    if (this.pending.has(node)) throw new UnknownValue(NOT_A_PATH);
    this.pending.add(node);
    try {
      return this.evaluate(node);
    } finally {
      this.pending.delete(node);
    }
  }

  text(expression: unknown): string {
    const value = this.value(expression);
    if (typeof value !== 'string') throw new UnknownValue(NOT_A_PATH);
    return value;
  }

  private evaluate(node: Node): string | URL {
    switch (node.type) {
      case 'StringLiteral':
        return String(node.value);
      case 'TemplateLiteral': {
        const values = node.expressions as readonly Node[];
        return (node.quasis as readonly Node[]).map(({ value }, index) =>
          (value as { cooked: string }).cooked +
          (index < values.length ? this.text(values[index]) : '')
        ).join('');
      }
      case 'BinaryExpression':
        if (node.operator === '+') return this.text(node.left) + this.text(node.right);
        break;
      case 'Identifier':
        return this.identifier(String(node.name));
      case 'MemberExpression': {
        const property = node.computed ? undefined : nameOf(node.property);
        if (!isNode(node.object) || node.object.type !== 'MetaProperty') break;
        if (property === 'dirname') return dirname(this.file);
        if (property === 'filename') return this.file;
        if (property === 'url') return pathToFileURL(this.file);
        break;
      }
      case 'NewExpression': {
        const [path, base, ...rest] = node.arguments as readonly Node[];
        if (nameOf(node.callee) !== 'URL' || this.isBound('URL') || !base || rest.length > 0) break;
        const from = this.value(base);
        if (from instanceof URL) return new URL(this.text(path), from);
        break;
      }
      case 'CallExpression':
        return this.call(node);
    }
    throw new UnknownValue(NOT_A_PATH);
  }

  private isBound(name: string): boolean {
    return this.constants.has(name) || this.imports.has(name) || this.others.has(name);
  }

  private identifier(name: string): string | URL {
    const constant = this.constants.get(name);
    if (constant) return this.value(constant);
    if (!this.isBound(name)) {
      if (name === '__dirname') return dirname(this.file);
      if (name === '__filename') return this.file;
    }
    throw new UnknownValue(NOT_A_PATH);
  }

  private call({ callee, arguments: list }: Node): string {
    const target = callee as Node;
    const isPart = target.type === 'MemberExpression' && !target.computed;
    const binding = this.imports.get(nameOf(isPart ? target.object : target) ?? '');
    const from = binding?.from ?? '';
    const name = isPart
      ? (binding?.name === '*' || binding?.name === 'default') && nameOf(target.property)
      : binding?.name;
    const args = list as readonly Node[];
    if (URL_MODULE.test(from) && name === 'fileURLToPath' && args.length === 1) {
      const url = this.value(args[0]);
      if (url instanceof URL && url.protocol === 'file:') return fileURLToPath(url);
    }
    if (PATH_MODULE.test(from) && args.length > 0) {
      const parts = args.map((argument) => this.text(argument));
      if (name === 'dirname' && args.length === 1) return dirname(this.text(args[0]));
      if (name === 'join') return join(...parts);
      // Without an absolute part, the path depends on the folder in which Prisma runs.
      if (name === 'resolve' && parts.some((part) => isAbsolute(part))) return resolve(...parts);
    }
    throw new UnknownValue(NOT_A_PATH);
  }
}

/** Read `schema` of the settings. */
function readSchema(reader: ConfigReader): Node | undefined {
  let found: Node | undefined;
  for (const property of reader.object(reader.exported()).properties as readonly Node[]) {
    if (property.type === 'SpreadElement') {
      throw new UnknownValue(
        'The settings include another object, which can change the schema path. ' +
          'Write `schema` in this file and remove the other object.',
      );
    }
    const name = property.computed ? undefined : nameOf(property.key);
    if (name === undefined && !property.computed) continue;
    if (name === undefined || name === '__proto__') {
      throw new UnknownValue('A setting has a name that is only known when the code runs.');
    }
    if (name !== 'schema') continue;
    if (found) throw new UnknownValue('The settings have more than one `schema`.');
    found = property;
  }
  if (found && found.type !== 'ObjectProperty') throw new UnknownValue(NOT_A_PATH);
  return found?.value as Node | undefined;
}

/**
 * Find the schema path in the text of a Prisma config file.
 *
 * The code never runs, because it can open connections and read secrets.
 *
 * @param source Text of the file.
 * @param file Absolute path of the file. Prisma reads `schema` relative to its folder.
 */
export function readPrismaConfigPath(source: string, file: string): PrismaConfigPath {
  let program: unknown;
  try {
    program = parse(source, {
      sourceType: /\.cjs$|\.cts$/.test(file) ? 'script' : 'module',
      plugins: ['typescript'],
    }).program;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'unknown', message: `The file is not valid TypeScript: ${message}` };
  }
  if (!isNode(program)) return { kind: 'unknown', message: NOT_AN_OBJECT };
  try {
    const reader = new ConfigReader(program, file);
    const schema = readSchema(reader);
    if (schema === undefined) return { kind: 'none' };
    const path = reader.text(schema);
    if (path.length === 0) throw new UnknownValue(NOT_A_PATH);
    return { kind: 'path', path: resolve(dirname(file), path) };
  } catch (error) {
    if (error instanceof UnknownValue) return { kind: 'unknown', message: error.message };
    throw error;
  }
}
