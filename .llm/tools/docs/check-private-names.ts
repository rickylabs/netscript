/**
 * Search the built pages for names that must not be public. Reports the file and the number of
 * matches, never the name. The files are only read.
 *
 * Usage: DOCS_PRIVATE_NAMES=<one name per line> check-private-names.ts <folder>
 *
 * Exit codes: 0 = no match; 1 = a file has matches; 2 = no names, no files or wrong usage.
 */
import { listFiles } from './example-workspace.ts';
import { join } from '@std/path';

export interface NameMatches {
  readonly file: string;
  readonly matches: number;
}

/** Whole words, in any case, with any white space between the parts of a name. */
export function namePattern(list: string): RegExp | undefined {
  const names = list.split('\n').map((line) => line.trim()).filter(Boolean);
  if (names.length === 0) return undefined;
  const words = names.map((name) =>
    name.normalize('NFC').split(/\s+/).map(RegExp.escape).join('\\s+')
  );
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
}

export async function findPrivateNames(
  root: string,
  pattern: RegExp,
): Promise<{ files: number; found: NameMatches[] }> {
  const files = await listFiles(root);
  const found: NameMatches[] = [];
  for (const file of files) {
    const text = (await Deno.readTextFile(join(root, file))).normalize('NFC');
    const matches = (text.match(pattern)?.length ?? 0) + (file.match(pattern)?.length ?? 0);
    if (matches === 0) continue;
    // A file name can have the name in it, and it comes from a pull request.
    const safe = file.replace(pattern, '<name>').replace(/[^\w./<>-]/g, '?');
    found.push({ file: safe, matches });
  }
  return { files: files.length, found };
}

async function main(args: readonly string[]): Promise<number> {
  const pattern = namePattern(Deno.env.get('DOCS_PRIVATE_NAMES') ?? '');
  if (args.length !== 1 || !pattern) {
    console.error('Pass one folder, and one name per line in DOCS_PRIVATE_NAMES.');
    return 2;
  }
  const { files, found } = await findPrivateNames(args[0]!, pattern);
  if (files === 0) {
    console.error('The folder has no files. Check the artifact of the docs build.');
    return 2;
  }
  for (const { file, matches } of found) console.error(`${file}: ${matches}`);
  console.log(`${files} files, ${found.length} with private names.`);
  return found.length ? 1 : 0;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
