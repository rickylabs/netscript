import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { StagedFiles } from '../ports/kit-runner.ts';

function checkPath(key: string) {
  if (
    !key ||
    key.split('/').some((part) =>
      !/^[a-z0-9_][a-z0-9_.-]*$/i.test(part) || part.endsWith('.') ||
      /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
    )
  ) throw new TypeError('Invalid staged file name.');
}

export function checkedFiles(input: unknown): StagedFiles {
  if (
    !input || typeof input !== 'object' || Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  ) throw new TypeError('Expected a file map.');
  const paths = new Set<string>();
  const result: Record<string, string> = Object.create(null);
  for (const [key, text] of Object.entries(input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    checkPath(key);
    const lower = key.toLowerCase();
    if (
      paths.has(lower) || typeof text !== 'string' || !text.isWellFormed() || text.includes('\0')
    ) throw new TypeError('Invalid staged file.');
    paths.add(lower);
    result[key] = text;
  }
  return Object.freeze(result);
}

export async function prepareOutput(out: string, files: StagedFiles): Promise<void> {
  await mkdir(out);
  for (const [name, source] of Object.entries(files)) {
    const file = join(out, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source, { flag: 'wx' });
  }
}

export async function writeSchema(root: string, schema: string): Promise<string> {
  const file = join(root, 'schema.ts');
  await writeFile(file, schema, { flag: 'wx' });
  return file;
}

export async function collectOutput(root: string): Promise<StagedFiles> {
  const files: Record<string, string> = Object.create(null);
  async function visit(path: string, prefix: string) {
    if (!(await lstat(path)).isDirectory()) throw new TypeError('Invalid stage directory.');
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name;
      checkPath(name);
      const file = join(path, entry.name);
      if (entry.isDirectory()) await visit(file, name + '/');
      else if (entry.isFile() && (await lstat(file)).nlink === 1) {
        files[name] = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
          await readFile(file),
        );
      } else throw new TypeError('Unexpected staged entry.');
    }
  }
  await visit(root, '');
  return checkedFiles(files);
}
