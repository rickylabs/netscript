/** Reads the records of every published package and of the CLI, from the cache when possible. */
import {
  discoverSurfaceSources,
  documentPackage,
  type SurfaceSource,
} from '../../../.llm/tools/docs/generate-export-surface-corpus.ts';
import { loadPublicCommandTree } from '../../../.llm/tools/docs/cli-command-tree.ts';
import { fromFileUrl } from '@std/path';
import { cached, SourceHashes } from './cache.ts';
import { readCommands } from './commands.ts';
import { readModules } from './modules.ts';
import type { CommandRecord, ModuleRecord, Reference } from './types.ts';

/** How many `deno doc` processes run at the same time. */
const PROCESSES = 3;

export interface ReferenceResult extends Reference {
  /** Number of packages that were read from their sources, and not from the cache. */
  readonly refreshed: number;
}

export async function readReference(
  repoRoot: string,
  cacheDir: string,
): Promise<ReferenceResult> {
  const hashes = await SourceHashes.open(repoRoot);
  const groups = Object.values(
    Object.groupBy(await discoverSurfaceSources(repoRoot), ({ packageName }) => packageName),
  ) as SurfaceSource[][];
  const results: { value: readonly ModuleRecord[]; hit: boolean }[] = [];
  const waiting = [...groups.entries()];
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [index, sources] = next;
      const [{ packageName }] = sources;
      results[index] = await cached(
        cacheDir,
        packageName,
        await hashes.of(packageName),
        () => readPackage(repoRoot, sources),
      );
    }
  };
  await Promise.all(Array.from({ length: PROCESSES }, work));
  const commands = await cached<readonly CommandRecord[]>(
    cacheDir,
    'commands',
    await hashes.of('@netscript/cli'),
    async () => readCommands(await loadPublicCommandTree()),
  );
  const modules = results.flatMap(({ value }) => value);
  assertOwnAddresses([...modules, ...commands.value]);
  return {
    modules,
    commands: commands.value,
    refreshed: results.filter(({ hit }) => !hit).length,
  };
}

async function readPackage(
  repoRoot: string,
  sources: readonly SurfaceSource[],
): Promise<readonly ModuleRecord[]> {
  const nodes = await documentPackage(repoRoot, sources);
  const files = new Map<string, string>();
  const readSource = (path: string): string => {
    if (!path.startsWith('file:')) return '';
    const known = files.get(path);
    if (known !== undefined) return known;
    const source = Deno.readTextFileSync(fromFileUrl(path));
    files.set(path, source);
    return source;
  };
  return readModules(sources, nodes, repoRoot, readSource);
}

/** Two records with one address would overwrite each other. */
function assertOwnAddresses(records: readonly (ModuleRecord | CommandRecord)[]): void {
  const owners = new Map<string, string>();
  for (const record of records) {
    const name = 'command' in record ? record.command : record.specifier;
    const owner = owners.get(record.key);
    if (owner) {
      throw new Error(
        `"${owner}" and "${name}" both have the address /${record.key}/. Rename one of them, or ` +
          'give one another address in apps/docs/reference/.',
      );
    }
    owners.set(record.key, name);
  }
}
