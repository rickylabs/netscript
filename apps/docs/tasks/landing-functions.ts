/** The functions that a reader of the landing page can search, from the records of the reference. */
import type { FunctionEntry } from '../landing/data/agents.ts';
import type { ModuleRecord } from '../reference/types.ts';

/** Modules for tests and tools. An app does not import them. */
const NOT_FOR_APPS = /testing|internal|abstracts|\/cli|adapter-cli|bench/;
/** The reference names a default export like this. An import can use any other name. */
const DEFAULT_EXPORT = /_default$/;
const NOT_A_SENTENCE = /^(?:@|Internal|Type guard)/;
const LEAST_LENGTH = 12;
const LINE_LENGTH = 104;

/** One entry for each name, from the module with the shortest address. */
export function listFunctions(modules: readonly ModuleRecord[]): FunctionEntry[] {
  const found = new Map<string, { specifier: string; text: string }>();
  for (const { specifier, names } of modules) {
    if (NOT_FOR_APPS.test(specifier)) continue;
    for (const { name, kind, description } of names) {
      const text = firstSentence(description);
      if (kind !== 'function' || DEFAULT_EXPORT.test(name)) continue;
      if (text.length < LEAST_LENGTH || NOT_A_SENTENCE.test(text)) continue;
      const known = found.get(name);
      if (!known || specifier.length < known.specifier.length) found.set(name, { specifier, text });
    }
  }
  return [...found].map(([name, { specifier, text }]) => [
    specifier.replace('@netscript/', ''),
    name,
    shorten(text),
  ]);
}

function firstSentence(description: string): string {
  return description
    .replace(/\{@link(?:code|plain)? ([^}|]+)[^}]*\}/g, '$1')
    .split(/\n\s*\n|\n@|(?<=\.)\s/)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

/** One line of plain text: without marks, versions, numbers of issues and remarks in brackets. */
function shorten(text: string): string {
  const plain = text
    .replace(/\b(PostgreSQL|Prisma|Effect|Fresh) \d+(?:\.(?:\d+|x))*\b/g, '$1')
    .replace(/\s+v\d+(?:\.\d+)*\b/g, '')
    .replace(/\bA2UI 1\.0\b/g, 'A2UI')
    .replace(/`|\*\*|userland | ?Phase \d+/g, '')
    .replace(/\s*\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '')
    .replace(/\s*\(.*$/, '')
    .replace(/[.;]?\s*$/, '')
    .replace(/[;:] .*$/, '');
  return plain.length > LINE_LENGTH
    ? plain.slice(0, LINE_LENGTH).replace(/[\s,]+\S*$/, '') + '…'
    : plain + '.';
}
