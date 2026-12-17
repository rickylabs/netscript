import { createNetScriptVitePlugin } from '../../src/application/vite/vite.ts';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UserConfig } from 'vite';

/** Exercise the shipped Vite plugin and the normal workspace resolution path. */
export function freshFixture(configUrl: string, islandSpecifiers: string[] = []): UserConfig {
  const root = dirname(fileURLToPath(configUrl));
  return {
    root,
    plugins: [
      createNetScriptVitePlugin({
        appRoot: root,
        workspaceRoot: fileURLToPath(new URL('../../../../', import.meta.url)),
        islandSpecifiers,
        outputDir: Deno.env.get('NITRO_OUTPUT_DIR'),
      }),
    ],
  };
}

const LOCKED_VITE_PREFIX = [
  'run',
  '--frozen',
  '--cached-only',
  '-A',
  'vite',
  '--configLoader',
  'native',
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
    args: ['build', '--config', 'vite.config.ts'],
    env: { NITRO_OUTPUT_DIR: outputDir },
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
    await Deno.readTextFile(join(outputDir, 'public', '.vite', 'manifest.json')),
  ) as Record<string, ViteManifestEntry>;
  return Object.values(manifest).filter((entry) => entry.name?.startsWith('fresh-island__'));
}

/** Read an emitted client asset from the active fixture layout. */
export function readClientAsset(outputDir: string, file: string): Promise<string> {
  return Deno.readTextFile(join(outputDir, 'public', file));
}
