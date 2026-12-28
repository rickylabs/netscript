import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { env } from 'node:process';
import * as Nitro from 'nitro/vite';
import type { Manifest } from 'vite';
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

const FETCH_ENTRY_ID = '#nitro/virtual/netscript-fetch-entry';

const FETCH_ENTRY_TYPES = [
  '/** Serve one request through the compiled Nitro and Fresh application without opening a listener. */',
  'export declare function fetch(request: Request, info?: unknown): Promise<Response>;',
  '',
  '/** Wait for pending waitUntil tasks and run Nitro shutdown hooks once. */',
  'export declare function close(): Promise<void>;',
  '',
  'declare const handler: {',
  '  readonly fetch: typeof fetch;',
  '  readonly close: typeof close;',
  '  readonly [Symbol.asyncDispose]: typeof close;',
  '};',
  '',
  'export default handler;',
  '',
].join('\n');

function fetchEntrySource(preset: 'deno-server' | 'node-server' | 'bun'): string {
  const deno = preset === 'deno-server';
  return [
    deno
      ? "import { resolveWebsocketHooks, useNitroApp } from '#nitro/runtime/app';"
      : "import { useNitroApp } from '#nitro/runtime/app';",
    ...(deno ? ["import wsAdapter from 'crossws/adapters/deno';"] : []),
    '',
    'const pending = new Set();',
    'let initialized = false;',
    ...(deno ? ['let wsHandler;'] : []),
    'let closing;',
    '',
    'function trackWaitUntil(promise) {',
    "  if (typeof promise?.then !== 'function') return;",
    '  const task = Promise.resolve(promise)',
    '    .catch((error) => {',
    "      console.error('[nitro] Unhandled waitUntil error:', error);",
    "      if (initialized) useNitroApp().captureError?.(error, { tags: ['waitUntil'] });",
    '    })',
    '    .finally(() => {',
    '      pending.delete(task);',
    '    });',
    '  pending.add(task);',
    '}',
    '',
    deno ? 'async function fetch(request, info) {' : 'async function fetch(request) {',
    "  if (request && typeof request === 'object' && Object.isExtensible(request)) {",
    "    if (typeof request.waitUntil !== 'function') {",
    "      Object.defineProperty(request, 'waitUntil', {",
    '        value: trackWaitUntil,',
    '        configurable: true,',
    '      });',
    '    }',
    ...(deno
      ? [
        "    if (info !== undefined && !('runtime' in request)) {",
        "      Object.defineProperty(request, 'runtime', {",
        '        enumerable: true,',
        '        configurable: true,',
        "        value: { name: 'deno', deno: { info } },",
        '      });',
        '    }',
      ]
      : []),
    '  }',
    ...(deno
      ? [
        "  if (import.meta._websocket && request?.headers?.get('upgrade')?.toLowerCase() === 'websocket') {",
        '    wsHandler ??= wsAdapter({ resolve: resolveWebsocketHooks }).handleUpgrade;',
        '    initialized = true;',
        '    return await wsHandler(request, info ?? request.runtime?.deno?.info ?? {});',
        '  }',
      ]
      : []),
    '  initialized = true;',
    '  return await useNitroApp().fetch(request);',
    '}',
    '',
    'function close() {',
    '  return (closing ??= (async () => {',
    '    while (pending.size > 0) {',
    '      await Promise.all([...pending]);',
    '    }',
    '    if (!initialized) return;',
    '    const app = useNitroApp();',
    '    await app.ready?.catch(() => {});',
    "    await app.hooks?.callHook('close');",
    '  })());',
    '}',
    '',
    'const handler = {',
    '  fetch,',
    '  close,',
    '  [Symbol.asyncDispose]: close,',
    '};',
    '',
    'export { close, fetch };',
    'export default handler;',
    '',
  ].join('\n');
}

/** Configure the production Fetch host and optional Nitro server directory. */
export interface NitroOptions {
  /** Defaults to NITRO_PRESET or deno-server. */
  preset?: 'deno-server' | 'node-server' | 'bun';
  /** Override the deployment directory, including the client manifest and server output. */
  outputDir?: string;
  /** Enable a Nitro server directory relative to the application root. */
  serverDir?: string | false;
}

/**
 * Compose Nitro's Vite environments, carry all three verbatim MIT notices into the output, and
 * emit both the self-listening `server/index.mjs` and the non-listening `server/fetch.mjs`
 * Fetch entrypoints.
 */
export function nitroPreset(options: NitroOptions = {}): ReturnType<(typeof Nitro)['nitro']> {
  const preset = options.preset ?? env.NITRO_PRESET ?? 'deno-server';
  if (preset !== 'deno-server' && preset !== 'node-server' && preset !== 'bun') {
    throw new TypeError('Unsupported Nitro preset: ' + preset);
  }
  return Nitro.nitro({
    preset,
    ...(options.outputDir ? { output: { dir: options.outputDir } } : {}),
    serverDir: options.serverDir ?? false,
    vite: { assetsImport: true },
    virtual: {
      [FETCH_ENTRY_ID]: () => fetchEntrySource(preset),
    },
    hooks: {
      'build:config'(nitro, config) {
        if (nitro.options.dev || nitro.options.static) return;
        const bundler = 'rolldown' in config && config.rolldown
          ? config.rolldown
          : 'rollup' in config && config.rollup
          ? config.rollup
          : undefined;
        if (!bundler) return;
        const entry = bundler.input;
        if (typeof entry === 'string') {
          bundler.input = { index: entry, fetch: FETCH_ENTRY_ID };
        } else if (Array.isArray(entry) && entry.length > 0) {
          bundler.input = { index: entry[0], fetch: FETCH_ENTRY_ID };
        } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          bundler.input = { ...entry, fetch: FETCH_ENTRY_ID };
        } else {
          return;
        }
        const outputs = Array.isArray(bundler.output)
          ? bundler.output
          : bundler.output
          ? [bundler.output]
          : [];
        for (const output of outputs) {
          if (output.entryFileNames === 'index.mjs' || output.entryFileNames === undefined) {
            output.entryFileNames = '[name].mjs';
          }
        }
      },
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
        if (!options.static) {
          writes.push(writeFile(join(output.serverDir, 'fetch.d.mts'), FETCH_ENTRY_TYPES));
        }
        await Promise.all(writes);
      },
    },
  });
}
