/** Reads the records of one package from `deno doc --json`. */
import { fromFileUrl, relative } from '@std/path';
import type { SurfaceSource } from '../../../.llm/tools/docs/generate-export-surface-corpus.ts';
import {
  isJson,
  isOptional,
  type Json,
  list,
  memberName,
  parameterName,
  parameterType,
  renderMethod,
  renderSignature,
  renderType,
  text,
  withoutPrivate,
} from './render-type.ts';
import type {
  FieldRecord,
  FormRecord,
  ModuleRecord,
  NameKind,
  NameRecord,
  OptionsRecord,
  SourcePlace,
} from './types.ts';

const KINDS: Readonly<Record<string, NameKind>> = {
  function: 'function',
  class: 'class',
  interface: 'interface',
  typeAlias: 'type',
  variable: 'variable',
  enum: 'enum',
  namespace: 'namespace',
};

/**
 * Key of the page of a module: `@netscript/sdk/client` is at `reference/sdk/client`.
 *
 * The address has no file ending, such as `.ts`, because other tools take a folder with this name for
 * a file. `contracts.json` becomes `contracts-json`, beside the module `contracts`.
 */
export function moduleKey(packageName: string, subpath: string): string {
  const name = packageName.replace('@netscript/', '');
  const path = subpath === '.' ? '' : subpath.slice(1).replace(/\.tsx?$/, '').replaceAll('.', '-');
  return `reference/${name}${path}`;
}

/** What an import of the module names. */
export function moduleSpecifier(packageName: string, subpath: string): string {
  return packageName + (subpath === '.' ? '' : subpath.slice(1));
}

/**
 * Read the records of all modules of one package.
 *
 * `nodes` has the result of `deno doc` for each module. `readSource` returns the text of a file for
 * the default values.
 */
export function readModules(
  sources: readonly SurfaceSource[],
  nodes: readonly unknown[],
  repoRoot: string,
  readSource: (path: string) => string,
): readonly ModuleRecord[] {
  // A name that two modules export is complete in one of them. The other has a reference to it.
  const declarations = new Map<string, Json>();
  for (const node of nodes) {
    for (const symbol of isJson(node) ? list(node.symbols) : []) {
      for (const declaration of list(symbol.declarations)) {
        if (declaration.kind !== 'reference') {
          declarations.set(placeKey(declaration.location), declaration);
        }
      }
    }
  }
  return sources.map((source, index) =>
    readModule(source, nodes[index], declarations, repoRoot, readSource)
  );
}

function placeKey(location: unknown): string {
  return isJson(location) ? `${location.filename}:${location.byteIndex}` : '';
}

function resolve(declaration: Json, declarations: ReadonlyMap<string, Json>): Json {
  if (declaration.kind !== 'reference' || !isJson(declaration.def)) return declaration;
  return declarations.get(placeKey(declaration.def.target)) ?? declaration;
}

function readModule(
  source: SurfaceSource,
  node: unknown,
  declarations: ReadonlyMap<string, Json>,
  repoRoot: string,
  readSource: (path: string) => string,
): ModuleRecord {
  if (!isJson(node) || !Array.isArray(node.symbols)) {
    throw new Error(
      `${relative(repoRoot, source.entrypoint)}:1 "deno doc --json" returned no symbols for ` +
        `${source.packageName}. Run the command on this file and correct the error that it prints.`,
    );
  }
  const symbols = list(node.symbols).map((symbol): Json => ({
    ...symbol,
    declarations: list(symbol.declarations).map((entry) => resolve(entry, declarations)),
  }));
  const interfaces = new Map(symbols.flatMap((symbol) =>
    list(symbol.declarations)
      .filter(({ kind }) => kind === 'interface' || kind === 'typeAlias')
      .map((declaration) => [text(symbol.name), declaration] as const)
  ));
  const reader: Reader = { repoRoot, interfaces, readSource };
  const description = isJson(node.module_doc) ? text(node.module_doc.doc).trim() : '';
  const names = symbols.flatMap((symbol) => {
    const record = readName(symbol, reader);
    return record ? [record] : [];
  });
  return {
    package: source.packageName,
    specifier: moduleSpecifier(source.packageName, source.subpath),
    key: moduleKey(source.packageName, source.subpath),
    source: { file: repoPath(repoRoot, source.entrypoint), line: 1 },
    description,
    // The order of the exports in the file, which begins with the most important ones.
    names,
  };
}

interface Reader {
  readonly repoRoot: string;
  readonly interfaces: ReadonlyMap<string, Json>;
  readonly readSource: (path: string) => string;
}

function readName(symbol: Json, reader: Reader): NameRecord | undefined {
  const name = text(symbol.name);
  const all = list(symbol.declarations);
  // TypeScript shows the overloads of a function, and not the form that implements them.
  const overloads = all.filter(({ kind, def }) =>
    kind === 'function' && isJson(def) && def.hasBody !== true
  );
  const declarations = overloads.length
    ? all.filter((declaration) =>
      declaration.kind !== 'function' || overloads.includes(declaration)
    )
    : all;
  const [first] = declarations;
  if (!first) return undefined;
  const documented = all.find(({ jsDoc }) => isJson(jsDoc) && text(jsDoc.doc).trim());
  const tags = all.flatMap(tagsOf);
  const deprecated = tags.find(({ kind }) => kind === 'deprecated');
  return {
    name,
    kind: KINDS[text(first.kind)] ?? 'variable',
    description: documented ? docOf(documented) : '',
    ...(deprecated ? { deprecated: text(deprecated.doc).trim() } : {}),
    examples: unique(
      tags.filter(({ kind }) => kind === 'example').map(({ doc }) => text(doc).trim()),
    ),
    source: placeOf(first, reader),
    forms: declarations.map((declaration) => readForm(name, declaration, reader)),
  };
}

function readForm(name: string, declaration: Json, reader: Reader): FormRecord {
  const tags = tagsOf(declaration);
  const definition = isJson(declaration.def) ? declaration.def : {};
  const parameterTags = tags.filter(({ kind }) => kind === 'param');
  // `@param options.name` describes a field and is no parameter of its own.
  const parameterNames = parameterTags.map(({ name }) => text(name))
    .filter((name) => !name.includes('.'));
  const isFunction = declaration.kind === 'function';
  const parameters = isFunction ? list(definition.params) : [];
  const returned = tags.find(({ kind }) => kind === 'return');
  return {
    signature: renderSignature(name, declaration, parameterNames),
    parameters: parameters.map((parameter, index) => {
      const own = parameterName(parameter, index, parameterNames);
      const tag = parameterTags.find(({ name }) => name === own);
      return {
        name: own,
        type: renderType(parameterType(parameter)),
        required: !isOptional(parameter),
        ...defaultOf(tag ? [tag] : [], readDefault(declaration, own, reader)),
        description: text(tag?.doc).trim(),
      };
    }),
    options: parameters.flatMap((parameter, index) =>
      readOptions(
        parameterName(parameter, index, parameterNames),
        parameterType(parameter),
        declaration,
        reader,
      )
    ),
    members: readMembers(declaration),
    ...(isFunction
      ? {
        returns: {
          type: renderType(definition.returnType),
          description: text(returned?.doc).trim(),
        },
      }
      : {}),
    errors: tags.filter(({ kind }) => kind === 'throws').map(({ type, tsType, doc }) => ({
      type: text(type) || (tsType ? renderType(tsType) : ''),
      description: text(doc).trim(),
    })),
  };
}

/** The fields of a parameter whose type is an interface of the same module. */
function readOptions(
  parameter: string,
  type: unknown,
  declaration: Json,
  reader: Reader,
): readonly OptionsRecord[] {
  if (!isJson(type)) return [];
  const name = type.kind === 'typeRef' && isJson(type.value) ? text(type.value.typeName) : '';
  const literal = type.kind === 'typeLiteral' ? { def: { tsType: type } } : undefined;
  const target = literal ?? reader.interfaces.get(name);
  const fields = target ? readMembers(target).filter((field) => field.name !== '') : [];
  if (fields.length === 0) return [];
  return [{
    parameter,
    type: name || 'object',
    fields: fields.map((field) => ({
      ...field,
      ...defaultOf([], field.default ?? readDefault(declaration, field.name, reader)),
    })),
  }];
}

function readMembers(declaration: Json): readonly FieldRecord[] {
  let definition = isJson(declaration.def) ? declaration.def : {};
  if (isJson(definition.tsType)) {
    const { kind, value } = definition.tsType;
    if (kind !== 'typeLiteral' || !isJson(value)) return [];
    definition = value;
  }
  if (declaration.kind === 'class') definition = withoutPrivate(definition);
  if (Array.isArray(definition.members)) {
    return list(definition.members).map((member) => ({
      name: text(member.name),
      type: member.init ? renderType(member.init) : '',
      required: true,
      description: docOf(member),
    }));
  }
  return [
    ...list(definition.properties).map((property) => ({
      name: memberName(property),
      type: renderType(property.tsType),
      required: property.optional !== true,
      ...defaultOf(tagsOf(property)),
      description: docOf(property),
    })),
    ...list(definition.methods).map((method) => ({
      name: `${memberName(method)}()`,
      type: renderMethod(method),
      required: method.optional !== true,
      description: docOf(method),
    })),
  ];
}

function defaultOf(tags: readonly Json[], fallback?: string): { default?: string } {
  const tag = tags.find(({ kind }) => kind === 'default' || kind === 'defaultValue');
  const value = text(tag?.doc).trim() || text(tag?.value).trim() || fallback;
  return value ? { default: value } : {};
}

/** A value that means the same outside its function. */
const LITERAL = /^(?:'[^'\n]*'|"[^"\n]*"|-?[\d_.]+|true|false|null|\[\]|\{\})$/;

/**
 * Read the default value of a parameter or of a destructured field from the code.
 *
 * `deno doc` only says that there is one. The search ends with the parameters of the function.
 */
function readDefault(declaration: Json, name: string, reader: Reader): string | undefined {
  const { location } = declaration;
  if (declaration.kind !== 'function' || !isJson(location) || !/^[\w$]+$/.test(name)) {
    return undefined;
  }
  const lines = reader.readSource(text(location.filename)).split('\n')
    .slice(Number(location.line));
  const source = lines.join('\n');
  const parameters = source.slice(0, endOfParameters(source));
  const pattern = new RegExp(
    `(?:^|[\\s({,])${name.replaceAll('$', '\\$')}(?::[^,=]*)?\\s*=\\s*([^,\\n}]+|\\{\\}|\\[\\])`,
  );
  const value = pattern.exec(parameters)?.[1].trim().replace(/\)$/, '');
  return value && LITERAL.test(value) ? value : undefined;
}

/** Offset of the parenthesis that closes the parameters. */
function endOfParameters(source: string): number {
  // The parameters begin at the first parenthesis outside the type parameters.
  let angle = 0;
  let depth = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (depth === 0 && character === '<') angle += 1;
    else if (depth === 0 && character === '>' && source[index - 1] !== '=') angle -= 1;
    else if (character === '(' && angle <= 0) depth += 1;
    else if (character === ')' && angle <= 0 && --depth === 0) return index;
  }
  return 0;
}

function tagsOf(node: Json): readonly Json[] {
  return isJson(node.jsDoc) ? list(node.jsDoc.tags) : [];
}

function docOf(node: Json): string {
  return isJson(node.jsDoc) ? text(node.jsDoc.doc).trim() : '';
}

function placeOf({ location }: Json, { repoRoot }: Reader): SourcePlace {
  if (!isJson(location)) return { file: '', line: 1 };
  const filename = text(location.filename);
  return {
    file: filename.startsWith('file:') ? repoPath(repoRoot, fromFileUrl(filename)) : filename,
    // `deno doc` counts lines from 0.
    line: Number(location.line) + 1,
  };
}

function repoPath(repoRoot: string, path: string): string {
  return relative(repoRoot, path).replaceAll('\\', '/');
}

function unique(texts: readonly string[]): readonly string[] {
  return [...new Set(texts)];
}
