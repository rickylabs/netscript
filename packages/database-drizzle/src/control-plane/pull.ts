import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { posix } from 'node:path';
import type { StagedFiles } from '../ports/kit-runner.ts';
import { checkedFiles } from './files.ts';

function sourceRanges(
  text: string,
  fileName: string,
): { start: number; end: number; value: string }[] {
  const ranges: { start: number; end: number; value: string }[] = [];
  const add = (source: unknown) => {
    if (
      !source || typeof source !== 'object' || !('type' in source) ||
      source.type !== 'StringLiteral' ||
      !('value' in source) || typeof source.value !== 'string' ||
      !('start' in source) || typeof source.start !== 'number' ||
      !('end' in source) || typeof source.end !== 'number'
    ) throw new TypeError(`Expected a literal module specifier in ${fileName}.`);
    ranges.push({ start: source.start, end: source.end, value: source.value });
  };
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if ('type' in node) {
      switch (node.type) {
        case 'ImportDeclaration':
        case 'ExportAllDeclaration':
        case 'ImportExpression':
        case 'TSImportType':
          add('source' in node ? node.source : undefined);
          break;
        case 'ExportNamedDeclaration':
          if ('source' in node && node.source) add(node.source);
          break;
        case 'TSExternalModuleReference':
          add('expression' in node ? node.expression : undefined);
          break;
      }
    }
    for (const child of Object.values(node)) walk(child);
  };
  walk(parse(text, { sourceType: 'module', plugins: ['typescript'] }).program);
  return ranges.sort((a, b) => b.start - a.start);
}

/**
 * Rewrite literal relative imports in staged TypeScript using parser offsets.
 * Require every relative reference to resolve inside this file set.
 */
export function normalizePull(input: StagedFiles): StagedFiles {
  const files = checkedFiles(input);
  const result: Record<string, string> = Object.create(null);
  for (const [name, source] of Object.entries(files)) {
    let text = source;
    if (/\.[cm]?ts$/i.test(name)) {
      for (const { value, end } of sourceRanges(source, name)) {
        if (/^(?:\/|file:|[a-z]:)/i.test(value) || value.includes('\\')) {
          throw new TypeError(`Absolute module reference "${value}" in ${name}.`);
        }
        if (!value.startsWith('.')) continue;
        if (!/^\.{1,2}\//.test(value) || /[%?#]/.test(value)) {
          throw new TypeError(`Invalid relative import "${value}" in ${name}.`);
        }
        const suffix = posix.extname(value) ? '' : '.ts';
        const target = posix.join(posix.dirname(name), value + suffix);
        if (!Object.hasOwn(files, target)) {
          throw new TypeError(`Unresolved staged import "${value}" in ${name}.`);
        }
        if (suffix) text = text.slice(0, end - 1) + suffix + text.slice(end - 1);
      }
    }
    result[name] = text;
  }
  return Object.freeze(result);
}

// Kit loads schema.ts from scratch, outside the caller's Deno import map or Node module tree.
// Resolve only literal ORM specifiers through the integration's own locked package.
export function resolveSchema(source: string): string {
  let text = source;
  for (const { value, start, end } of sourceRanges(source, 'schema.ts')) {
    const resolved = ormSpecifier(value);
    const specifier = resolved.startsWith('file:') ? fileURLToPath(resolved) : resolved;
    text = text.slice(0, start) + JSON.stringify(specifier) + text.slice(end);
  }
  return text;
}

// JSR rewrites literal resolutions to exact npm dependencies during publication.
function ormSpecifier(value: string): string {
  switch (value) {
    case 'drizzle-orm':
      return import.meta.resolve('drizzle-orm');
    case 'drizzle-orm/pg-core':
      return import.meta.resolve('drizzle-orm/pg-core');
    case 'drizzle-orm/mysql-core':
      return import.meta.resolve('drizzle-orm/mysql-core');
    case 'drizzle-orm/mssql-core':
      return import.meta.resolve('drizzle-orm/mssql-core');
    case 'drizzle-orm/sqlite-core':
      return import.meta.resolve('drizzle-orm/sqlite-core');
    case 'drizzle-orm/sql':
      return import.meta.resolve('drizzle-orm/sql');
    case 'drizzle-orm/relations':
      return import.meta.resolve('drizzle-orm/relations');
    default:
      throw new TypeError(
        `Expected a self-contained Drizzle schema; unsupported module specifier "${value}".`,
      );
  }
}
