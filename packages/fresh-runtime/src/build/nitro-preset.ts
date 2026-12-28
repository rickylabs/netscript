import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { env } from 'node:process';
import * as Nitro from 'nitro/vite';
import type { Manifest } from 'vite';
import {
  configureFetchEntryBuild,
  FETCH_ENTRY_ID,
  FETCH_ENTRY_TYPES,
  fetchEntrySource,
  PUBLIC_ASSETS_NODE_ID,
  publicAssetsNodeSource,
} from './fetch-entry.ts';
import { notices } from './notices.generated.ts';

// Keep Vite's standard manifest for client cache tooling without exposing the
// machine's checkout or Deno cache paths in keys, source fields or import edges.
async function normalizeManifest(publicDir: string) {
  const file = join(publicDir, '.vite/manifest.json');
  const json = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    // Standalone users of the preset can omit Vite's client manifest.
    if (error.code !== 'ENOENT') throw error;
  });
  if (json === undefined) return;
  const manifest: Manifest = JSON.parse(json);
  const external = /^(?:\.\.\/|\/|[A-Za-z]:\/)/;
  const key = (id: string) => external.test(id) ? '_external/' + manifest[id].file : id;
  const output: Manifest = {};
  for (const [id, chunk] of Object.entries(manifest)) {
    if (chunk.src && external.test(chunk.src)) chunk.src = '_external/' + chunk.file;
    if (chunk.imports) chunk.imports = chunk.imports.map(key);
    if (chunk.dynamicImports) chunk.dynamicImports = chunk.dynamicImports.map(key);
    output[key(id)] = chunk;
  }
  await writeFile(file, JSON.stringify(output, null, 2) + '\n');
}

/** Configure the production Fetch host and optional Nitro server directory. */
export interface NitroOptions {
  /** Defaults to NITRO_PRESET or deno-server. */
  preset?: 'deno-server' | 'node-server' | 'bun';
  /** Override the deployment directory, including the client manifest and server output. */
  outputDir?: string;
  /** Enable a Nitro server directory relative to the application root. */
  serverDir?: string | false;
  /**
   * Emit a non-listening `server/fetch.mjs` Fetch entrypoint and sibling `server/fetch.d.mts`
   * alongside `server/index.mjs` in the same Nitro build. Defaults to `false`.
   */
  fetchEntry?: boolean;
}

/**
 * Compose Nitro's Vite environments, carry all three verbatim MIT notices into the output, and
 * optionally emit a non-listening `server/fetch.mjs` Fetch entrypoint alongside `server/index.mjs`.
 */
export function nitroPreset(options: NitroOptions = {}): ReturnType<(typeof Nitro)['nitro']> {
  const preset = options.preset ?? env.NITRO_PRESET ?? 'deno-server';
  if (preset !== 'deno-server' && preset !== 'node-server' && preset !== 'bun') {
    throw new TypeError('Unsupported Nitro preset: ' + preset);
  }
  const fetchEntry = options.fetchEntry === true;
  return Nitro.nitro({
    preset,
    ...(options.outputDir ? { output: { dir: options.outputDir } } : {}),
    serverDir: options.serverDir ?? false,
    vite: { assetsImport: true },
    ...(fetchEntry
      ? {
        virtual: {
          [FETCH_ENTRY_ID]: () => fetchEntrySource(preset),
          [PUBLIC_ASSETS_NODE_ID]: () => publicAssetsNodeSource(),
        },
      }
      : {}),
    hooks: {
      ...(fetchEntry
        ? {
          'build:config'(nitro, config) {
            configureFetchEntryBuild(nitro, config);
          },
        }
        : {}),
      // Nitro indexes public assets while compiling the server. A file added after
      // compilation would be present on disk but return 404 from the bundled host.
      async 'vite:compile:before'({ options: { output } }) {
        if (!notices.length) throw new Error('Missing upstream notices');
        await mkdir(output.publicDir, { recursive: true });
        await Promise.all([
          normalizeManifest(output.publicDir),
          writeFile(join(output.dir, 'THIRD_PARTY_NOTICES.md'), notices),
          writeFile(join(output.publicDir, 'THIRD_PARTY_NOTICES.txt'), notices),
        ]);
      },
      async compiled({ options }) {
        const { output } = options;
        const deno = preset === 'deno-server';
        const start = deno
          ? 'deno run -A --unstable-no-legacy-abort ./server/index.mjs'
          : preset === 'bun'
          ? 'bun run ./server/index.mjs'
          : 'node ./server/index.mjs';
        const metadata = deno
          ? { tasks: { start } }
          : { private: true, type: 'module', scripts: { start } };
        const writes = [
          writeFile(
            join(output.dir, deno ? 'deno.json' : 'package.json'),
            JSON.stringify(metadata, null, 2) + '\n',
          ),
        ];
        if (fetchEntry && !options.dev && !options.static) {
          writes.push(writeFile(join(output.serverDir, 'fetch.d.mts'), FETCH_ENTRY_TYPES));
        }
        await Promise.all(writes);
      },
    },
  });
}
