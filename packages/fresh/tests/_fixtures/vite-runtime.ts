import { fresh } from '@fresh/plugin-vite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin, type UserConfig } from 'vite';

/** Use the enclosing Fresh member for bare peer imports, including those made
 * by npm dependencies. Let Vite select its own browser or SSR export. */
function memberPeers(anchor: string): Plugin {
  return {
    name: 'netscript-fixture-peers',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(id, importer, options) {
        if (importer === anchor || !/^(?:preact|@preact\/signals)(?:\/|$)/.test(id)) return null;
        return await this.resolve(id, anchor, { ...options, skipSelf: true });
      },
    },
  };
}

/** Resolve workspace catalog dependencies through the frozen fixture lock.
 * The Deno loader used by Fresh 2 does not expand catalog entries itself. */
function catalogImports(anchor: string): Plugin {
  const { catalog } = JSON.parse(
    Deno.readTextFileSync(new URL('../../../../deno.json', import.meta.url)),
  ) as { catalog: Record<string, string> };
  const { specifiers } = JSON.parse(
    Deno.readTextFileSync(new URL('../../../../deno.lock', import.meta.url)),
  ) as { specifiers: Record<string, string> };
  function locked(name: string) {
    const range = catalog[name];
    const version = (specifiers[`npm:${name}@${range}`] ??
      specifiers[`npm:${name}@${range.replace(/^\^(0\.)/, '~$1')}`])?.split('_')[0];
    if (!version) throw new Error('Missing locked fixture dependency: ' + name);
    return `npm:${name}@${version}`;
  }
  return {
    name: 'netscript-fixture-catalog',
    enforce: 'post',
    async resolveId(id, _importer, options) {
      const parts = id.split('/');
      const pkg = id.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      if (!pkg || !Object.hasOwn(catalog, pkg)) return null;
      return await this.resolve(locked(pkg) + id.slice(pkg.length), anchor, {
        ...options,
        skipSelf: true,
      });
    },
  };
}

/** All fixture Vite configurations share the current Fresh integration. */
export function freshFixture(configUrl: string, islandSpecifiers: string[] = []): UserConfig {
  const anchor = normalizePath(fileURLToPath(configUrl));
  return {
    root: dirname(anchor),
    plugins: [memberPeers(anchor), fresh({ islandSpecifiers }), catalogImports(anchor)],
  };
}

const LOCKED_VITE_PREFIX = [
  'run',
  '--frozen',
  '--cached-only',
  '-A',
  'vite',
] as const;

/** Options for a Vite fixture process resolved from the locked Fresh workspace graph. */
export interface LockedViteCommandOptions {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdout?: 'inherit' | 'piped' | 'null';
  readonly stderr?: 'inherit' | 'piped' | 'null';
  readonly env?: Readonly<Record<string, string>>;
}

/** Create a Vite command that cannot resolve a toolchain from the registry at test runtime. */
export function createLockedViteCommand(options: LockedViteCommandOptions): Deno.Command {
  return new Deno.Command(Deno.execPath(), {
    args: [...LOCKED_VITE_PREFIX, ...options.args],
    cwd: options.cwd,
    stdout: options.stdout,
    stderr: options.stderr,
    env: options.env,
  });
}

interface ViteManifestEntry {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly name?: string;
  readonly src?: string;
}

/** Build the complete fixture with the locked toolchain, including its SSR entry. */
export async function buildFixture(cwd: string, outputDir: string): Promise<void> {
  const output = await createLockedViteCommand({
    args: ['build', '--config', 'vite.config.ts', '--outDir', outputDir],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!output.success) {
    const decoder = new TextDecoder();
    throw new Error(
      `Vite fixture build failed (${output.code}):\n${decoder.decode(output.stderr)}\n${
        decoder.decode(output.stdout)
      }`,
    );
  }
}

/** Locate the registered island entries without relying on hashed filenames. */
export async function islandEntries(outputDir: string): Promise<ViteManifestEntry[]> {
  const manifest = JSON.parse(
    await Deno.readTextFile(join(outputDir, 'client', '.vite', 'manifest.json')),
  ) as Record<string, ViteManifestEntry>;
  return Object.values(manifest).filter((entry) => entry.name?.startsWith('fresh-island__'));
}

/** Read an emitted client asset from the active fixture layout. */
export function readClientAsset(outputDir: string, file: string): Promise<string> {
  return Deno.readTextFile(join(outputDir, 'client', file));
}
