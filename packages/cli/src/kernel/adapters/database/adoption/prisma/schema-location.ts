/**
 * @module kernel/adapters/database/adoption/prisma/schema-location
 *
 * Finds the schema file or folder of a Prisma project in the order that Prisma uses: the Prisma
 * config file, `package.json`, then the default places. The config file is read as text. Its code
 * never runs, because it can open connections and read secrets.
 */

import { dirname, isAbsolute, join, resolve } from '@std/path';

/** Schema path of a Prisma project, or the reason why it is unknown. */
export type PrismaSchemaLocation =
  /** A setting names this path. */
  | { readonly kind: 'configured'; readonly path: string; readonly source: string }
  /** No setting names a path. These are the default places, in order. */
  | { readonly kind: 'default'; readonly candidates: readonly string[] }
  /** A setting exists, but its value is only known when the code runs. */
  | { readonly kind: 'unknown'; readonly source: string; readonly message: string };

const CONFIG_EXTENSIONS = ['js', 'ts', 'mjs', 'cjs', 'mts', 'cts'] as const;
const CONFIG_NAMES = ['prisma.config', '.config/prisma'] as const;
const DIRECTORY = String
  .raw`(?:import\.meta\.dirname|__dirname|(?:path\.)?dirname\(fileURLToPath\(import\.meta\.url\)\))`;
const TEXT = String.raw`(?:'[^'\\\n]*'|"[^"\\\n]*"|${'`'}[^${'`'}\\$]*${'`'})`;
const PATH_CALL = new RegExp(
  String
    .raw`^(?:path\.)?(?:join|resolve)\(\s*(?:${DIRECTORY}\s*,\s*)?(${TEXT}(?:\s*,\s*${TEXT})*)\s*,?\s*\)$`,
);

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.NotADirectory) {
      return undefined;
    }
    throw error;
  }
}

/** Index after a comment or a text that starts at `index`, or `index` when none starts there. */
function skipTrivia(source: string, index: number): number {
  if (source.startsWith('//', index)) {
    const end = source.indexOf('\n', index);
    return end < 0 ? source.length : end;
  }
  if (source.startsWith('/*', index)) {
    const end = source.indexOf('*/', index + 2);
    return end < 0 ? source.length : end + 2;
  }
  const quote = source[index];
  if (quote !== '"' && quote !== "'" && quote !== '`') return index;
  for (let end = index + 1; end < source.length; end++) {
    if (source[end] === '\\') end++;
    else if (source[end] === quote) return end + 1;
  }
  return source.length;
}

/** Replace comments with spaces, so that a pattern never matches inside one. */
function blankComments(source: string): string {
  let text = '';
  for (let index = 0; index < source.length;) {
    const end = skipTrivia(source, index);
    if (end === index) text += source[index++];
    else {
      const part = source.slice(index, end);
      text += part.startsWith('/') ? part.replace(/[^\n]/g, ' ') : part;
      index = end;
    }
  }
  return text;
}

/** Read the top-level properties of the object literal that starts at `open`. */
function readProperties(source: string, open: number): readonly string[] {
  const properties: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let index = open; index < source.length;) {
    const end = skipTrivia(source, index);
    if (end !== index) {
      index = end;
      continue;
    }
    const char = source[index];
    if (char === '{' || char === '(' || char === '[') depth++;
    if (char === '}' || char === ')' || char === ']') depth--;
    if (depth === 0 || (depth === 1 && char === ',')) {
      properties.push(source.slice(start, index).trim());
      start = index + 1;
    }
    if (depth === 0) break;
    index++;
  }
  return properties.filter((property) => property.length > 0);
}

/** Path text of a literal or of `join`/`resolve` over literals. */
function literalPath(expression: string): string | undefined {
  const unquote = (text: string): string => text.slice(1, -1);
  if (new RegExp(`^${TEXT}$`).test(expression)) return unquote(expression);
  const parts = PATH_CALL.exec(expression)?.[1];
  if (parts === undefined) return undefined;
  const [first = '', ...rest] = Array.from(
    parts.matchAll(new RegExp(TEXT, 'g')),
    ([text]) => unquote(text),
  );
  return join(first, ...rest);
}

function readConfig(source: string, file: string): PrismaSchemaLocation | undefined {
  const unknown = (message: string): PrismaSchemaLocation => ({
    kind: 'unknown',
    source: file,
    message,
  });
  const text = blankComments(source);
  const head =
    /\bdefineConfig\s*(?:<[^(]*>)?\s*\(\s*\{|\bexport\s+default\s*\{|\bmodule\.exports\s*=\s*\{/
      .exec(text);
  if (!head) {
    return unknown('The settings are not written as an object in this file.');
  }
  const properties = readProperties(text, head.index + head[0].length - 1);
  if (properties.some((property) => property.startsWith('...'))) {
    return unknown('The settings include another object, which can change the schema path.');
  }
  const schema = properties.find((property) => /^(?:schema\b|["']schema["'])/.test(property));
  if (schema === undefined) return undefined;
  const value = /^(?:schema|["']schema["'])\s*:\s*([\s\S]+)$/.exec(schema)?.[1].trim();
  const path = value === undefined ? undefined : literalPath(value);
  if (path === undefined) {
    return unknown(
      "The path in `schema` is not written as text. Write it as text, such as `schema: 'schema'`.",
    );
  }
  return {
    kind: 'configured',
    path: isAbsolute(path) ? path : resolve(dirname(file), path),
    source: file,
  };
}

async function findConfig(directory: string): Promise<
  { readonly file: string; readonly source: string } | undefined
> {
  for (const name of CONFIG_NAMES) {
    for (const extension of CONFIG_EXTENSIONS) {
      const file = join(directory, `${name}.${extension}`);
      const source = await readTextIfExists(file);
      if (source !== undefined) return { file, source };
    }
  }
  return undefined;
}

async function readPackageJson(directory: string): Promise<PrismaSchemaLocation | undefined> {
  const file = join(directory, 'package.json');
  const source = await readTextIfExists(file);
  if (source === undefined) return undefined;
  let schema: unknown;
  try {
    schema = (JSON.parse(source) as { prisma?: { schema?: unknown } }).prisma?.schema;
  } catch {
    return { kind: 'unknown', source: file, message: 'The file is not valid JSON.' };
  }
  if (schema === undefined) return undefined;
  if (typeof schema !== 'string') {
    return { kind: 'unknown', source: file, message: 'The value of `prisma.schema` is not text.' };
  }
  return { kind: 'configured', path: resolve(directory, schema), source: file };
}

/**
 * Find the schema path of the Prisma project of one database workspace.
 *
 * @param directories Folders that can hold the Prisma settings, the nearest one first.
 * @returns The configured path, the default places, or the reason why the path is unknown.
 */
export async function locatePrismaSchema(
  directories: readonly string[],
): Promise<PrismaSchemaLocation> {
  for (const directory of directories) {
    const config = await findConfig(directory);
    const location = config
      ? readConfig(config.source, config.file)
      : await readPackageJson(directory);
    if (location) return location;
    // A config file without a schema path still marks the Prisma project.
    if (config) break;
  }
  return {
    kind: 'default',
    candidates: directories.flatMap((directory) => [
      join(directory, 'schema'),
      join(directory, 'schema.prisma'),
      join(directory, 'prisma', 'schema.prisma'),
      join(directory, 'prisma'),
    ]),
  };
}
