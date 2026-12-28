import { posix } from 'node:path';

/** Virtual module ID for the non-listening NetScript Fetch handler entrypoint. */
export const FETCH_ENTRY_ID = '#nitro/virtual/netscript-fetch-entry';

/** Nitro virtual module ID for filesystem-backed public asset reads. */
export const PUBLIC_ASSETS_NODE_ID = '#nitro/virtual/public-assets-node';

const SERVER_DIR_REL_PLACEHOLDER = '__NETSCRIPT_SERVER_DIR_REL__';
const ASYNC_PLUGINS_ID_RE = /[\\/]runtime[\\/]internal[\\/]async-plugins\.mjs(?:\?.*)?$/;
const POLYFILL_MODULE_RE =
  /(?:^#nitro\/virtual\/polyfills$|[\\/]runtime[\\/]internal[\\/]polyfills[\\/])/;
const SRVX_MODULE_RE = /[\\/]srvx[\\/]/;
const SERVER_MAIN_PREFIX_RE = /^globalThis\.__nitro_main__\s*=\s*import\.meta\.url;\s*/;

/** Sibling TypeScript declarations emitted as `.output/server/fetch.d.mts`. */
export const FETCH_ENTRY_TYPES: string = [
  '/** Serve one request through the compiled Nitro and Fresh application without opening a listener. */',
  'export declare function fetch(request: Request, info?: unknown): Promise<Response>;',
  '',
  '/** Refuse new requests, wait for active handlers and pending waitUntil tasks, and run Nitro shutdown hooks once. */',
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

/**
 * Per-bundle public asset reader anchored to the emitted chunk's own `import.meta.url`
 * rather than shared `globalThis.__nitro_main__`, isolating multiple apps in one host.
 */
export function publicAssetsNodeSource(): string {
  return [
    "import { promises as fsp } from 'node:fs';",
    "import { fileURLToPath } from 'node:url';",
    "import { resolve } from 'node:path';",
    "import assets from '#nitro/virtual/public-assets-data';",
    `const serverDir = fileURLToPath(new URL(${SERVER_DIR_REL_PLACEHOLDER}, import.meta.url));`,
    'export function readAsset(id) {',
    '  return fsp.readFile(resolve(serverDir, assets[id].path)).catch((error) => {',
    "    if (error?.code !== 'ENOENT') throw error;",
    '  });',
    '}',
    '',
  ].join('\n');
}

/**
 * Virtual entrypoint source for `.output/server/fetch.mjs`.
 *
 * Uses dynamic `import('#nitro/runtime/app')` so importing `fetch.mjs` evaluates no application
 * code, plugins, or polyfills until the first request, caches a single startup outcome across
 * callers, and coordinates graceful draining during `close()`.
 */
export function fetchEntrySource(preset: 'deno-server' | 'node-server' | 'bun'): string {
  const deno = preset === 'deno-server';
  return [
    'const pending = new Set();',
    'let active = 0;',
    'let idleResolve;',
    'let startup;',
    'let closing;',
    ...(deno ? ['let wsUpgrade;'] : []),
    '',
    'function trackWaitUntil(promise) {',
    "  if (typeof promise?.then !== 'function') return;",
    '  const task = Promise.resolve(promise)',
    '    .catch((error) => {',
    "      console.error('[nitro] Unhandled waitUntil error:', error);",
    '      startup?.then(',
    "        (started) => started?.app.captureError?.(error, { tags: ['waitUntil'] }),",
    '        () => {},',
    '      );',
    '    })',
    '    .finally(() => {',
    '      pending.delete(task);',
    '    });',
    '  pending.add(task);',
    '}',
    '',
    'function startApp() {',
    '  return (startup ??= (async () => {',
    "    const mod = await import('#nitro/runtime/app');",
    '    const prev = globalThis.__netscript_fetch_init__ || 0;',
    '    globalThis.__netscript_fetch_init__ = prev + 1;',
    '    let app;',
    '    try {',
    '      app = mod.useNitroApp();',
    '    } finally {',
    '      if (prev === 0) delete globalThis.__netscript_fetch_init__;',
    '      else globalThis.__netscript_fetch_init__ = prev;',
    '    }',
    '    if (app.ready) await app.ready;',
    '    return { app, resolveWebsocketHooks: mod.resolveWebsocketHooks };',
    '  })());',
    '}',
    '',
    deno ? 'async function fetch(request, info) {' : 'async function fetch(request) {',
    '  if (closing) {',
    "    throw new Error('Nitro fetch handler is closed');",
    '  }',
    '  active++;',
    '  try {',
    "    if (request && typeof request === 'object' && Object.isExtensible(request)) {",
    "      if (typeof request.waitUntil !== 'function') {",
    "        Object.defineProperty(request, 'waitUntil', {",
    '          value: trackWaitUntil,',
    '          configurable: true,',
    '        });',
    '      }',
    ...(deno
      ? [
        "      if (info !== undefined && !('runtime' in request)) {",
        "        Object.defineProperty(request, 'runtime', {",
        '          enumerable: true,',
        '          configurable: true,',
        "          value: { name: 'deno', deno: { info } },",
        '        });',
        '      }',
      ]
      : []),
    '    }',
    '    const started = await startApp();',
    ...(deno
      ? [
        "    if (import.meta._websocket && request?.headers?.get('upgrade')?.toLowerCase() === 'websocket') {",
        "      wsUpgrade ??= import('crossws/adapters/deno').then(",
        '        ({ default: wsAdapter }) =>',
        '          wsAdapter({ resolve: started.resolveWebsocketHooks }).handleUpgrade,',
        '      );',
        '      const handleUpgrade = await wsUpgrade;',
        '      return await handleUpgrade(request, info ?? request.runtime?.deno?.info ?? {});',
        '    }',
      ]
      : []),
    '    return await started.app.fetch(request);',
    '  } finally {',
    '    active--;',
    '    if (active === 0 && idleResolve) {',
    '      const resolve = idleResolve;',
    '      idleResolve = undefined;',
    '      resolve();',
    '    }',
    '  }',
    '}',
    '',
    'function close() {',
    '  return (closing ??= (async () => {',
    '    if (active > 0) {',
    '      await new Promise((resolve) => {',
    '        idleResolve = resolve;',
    '      });',
    '    }',
    '    while (pending.size > 0) {',
    '      await Promise.all([...pending]);',
    '    }',
    '    if (!startup) return;',
    '    const started = await startup.catch(() => undefined);',
    '    if (!started) return;',
    "    await started.app.hooks?.callHook('close');",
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

/** Minimal Nitro instance shape inspected during `build:config`. */
export interface FetchEntryBuildNitro {
  readonly options: {
    readonly dev?: boolean;
    readonly static?: boolean;
    readonly inlineDynamicImports?: boolean;
  };
}

/** Minimal Nitro bundler config wrapper passed to `build:config`. */
export interface FetchEntryBuildConfig {
  readonly rolldown?: { plugins?: unknown };
  readonly rollup?: { plugins?: unknown };
}

interface BundlerChunk {
  readonly type: 'chunk';
  readonly fileName: string;
  readonly name: string;
  readonly isEntry: boolean;
  readonly facadeModuleId: string | null;
  code: string;
}

interface BundlerAsset {
  readonly type: 'asset';
  readonly fileName: string;
}

interface BundlerOutputOptions {
  inlineDynamicImports?: boolean;
  codeSplitting?: boolean | { groups?: Array<Record<string, unknown>> };
  file?: string;
  format?: string;
  entryFileNames?:
    | string
    | ((chunkInfo: { name: string; facadeModuleId: string | null }) => string);
  manualChunks?:
    | Record<string, string[]>
    | ((id: string, meta: unknown) => string | null | undefined);
}

interface BundlerPluginContext {
  emitFile(file: { type: 'chunk'; id: string; fileName: string }): string;
}

interface BundlerPlugin {
  name: string;
  options?: {
    order: 'post';
    handler(inputOptions: { input?: unknown }): null;
  };
  outputOptions?: {
    order: 'post';
    handler(output: BundlerOutputOptions): BundlerOutputOptions;
  };
  buildStart?(this: BundlerPluginContext): void;
  transform?(code: string, id: string): { code: string; map: null } | null;
  renderChunk?: {
    order: 'post';
    handler(code: string, chunk: { fileName: string }): { code: string; map: null } | null;
  };
  generateBundle?: {
    order: 'post';
    handler(outputOptions: unknown, bundle: Record<string, BundlerChunk | BundlerAsset>): void;
  };
}

function relativeToServerRoot(fileName: string): string {
  const dir = posix.dirname(fileName.replaceAll('\\', '/'));
  if (dir === '.' || dir === '') return './';
  const rel = posix.relative(dir, '.');
  return rel ? `${rel}/` : './';
}

function createFetchEntryPlugin(nitro: FetchEntryBuildNitro, isRolldown: boolean): BundlerPlugin {
  return {
    name: 'netscript:fetch-entry',
    options: {
      order: 'post',
      handler(inputOptions) {
        const input = inputOptions.input;
        if (
          input && typeof input === 'object' && !Array.isArray(input) &&
          Object.hasOwn(input, 'fetch')
        ) {
          throw new Error(
            'Nitro fetchEntry cannot emit server/fetch.mjs because build input already defines a "fetch" entry.',
          );
        }
        return null;
      },
    },
    outputOptions: {
      order: 'post',
      handler(output) {
        if (nitro.options.inlineDynamicImports || output.inlineDynamicImports) {
          throw new Error('Nitro fetchEntry cannot be enabled when inlineDynamicImports is true.');
        }
        if (output.codeSplitting === false) {
          throw new Error('Nitro fetchEntry cannot be enabled when codeSplitting is disabled.');
        }
        if (output.file) {
          throw new Error(
            'Nitro fetchEntry cannot be enabled on a single-file build (output.file is set).',
          );
        }
        if (output.format === 'iife' || output.format === 'umd') {
          throw new Error(
            `Nitro fetchEntry cannot be enabled with output format "${output.format}".`,
          );
        }
        if (output.entryFileNames === 'fetch.mjs') {
          throw new Error(
            'Nitro fetchEntry cannot emit server/fetch.mjs because output.entryFileNames is "fetch.mjs".',
          );
        }
        if (typeof output.entryFileNames === 'function') {
          const original = output.entryFileNames;
          output.entryFileNames = (chunkInfo) => {
            if (chunkInfo.facadeModuleId === FETCH_ENTRY_ID) return 'fetch.mjs';
            const resolved = original(chunkInfo);
            if (resolved === 'fetch.mjs') {
              throw new Error(
                `Nitro fetchEntry cannot emit server/fetch.mjs because output.entryFileNames emits "fetch.mjs" for entry "${chunkInfo.name}".`,
              );
            }
            return resolved;
          };
        }
        if (isRolldown) {
          const polyfillGroups = [
            {
              name: '_chunks/polyfills',
              test: POLYFILL_MODULE_RE,
              includeDependenciesRecursively: false,
              priority: 100,
            },
            {
              name: '_chunks/srvx',
              test: SRVX_MODULE_RE,
              includeDependenciesRecursively: false,
              priority: 90,
            },
          ];
          if (output.codeSplitting && typeof output.codeSplitting === 'object') {
            output.codeSplitting = {
              ...output.codeSplitting,
              groups: [...polyfillGroups, ...(output.codeSplitting.groups ?? [])],
            };
          } else {
            output.codeSplitting = { groups: polyfillGroups };
          }
        } else if (
          typeof output.manualChunks === 'function' || output.manualChunks === undefined
        ) {
          const original = output.manualChunks;
          output.manualChunks = (id, meta) => {
            if (POLYFILL_MODULE_RE.test(id)) return '_chunks/polyfills';
            if (SRVX_MODULE_RE.test(id)) return '_chunks/srvx';
            return original?.(id, meta);
          };
        }
        return output;
      },
    },
    buildStart() {
      this.emitFile({
        type: 'chunk',
        id: FETCH_ENTRY_ID,
        fileName: 'fetch.mjs',
      });
    },
    transform(code, id) {
      if (!ASYNC_PLUGINS_ID_RE.test(id)) return null;
      if (!code.includes('ready.then();')) {
        throw new Error(
          'Nitro internal contract changed: expected "ready.then();" in runtime/internal/async-plugins.mjs.',
        );
      }
      return {
        code: code.replace(
          'ready.then();',
          'if (globalThis.__netscript_fetch_init__) { ready.catch(() => {}); } else { ready.then(); }',
        ),
        map: null,
      };
    },
    renderChunk: {
      order: 'post',
      handler(code, chunk) {
        if (!code.includes(SERVER_DIR_REL_PLACEHOLDER)) return null;
        return {
          code: code.replaceAll(
            SERVER_DIR_REL_PLACEHOLDER,
            JSON.stringify(relativeToServerRoot(chunk.fileName)),
          ),
          map: null,
        };
      },
    },
    generateBundle: {
      order: 'post',
      handler(_outputOptions, bundle) {
        for (const [fileName, item] of Object.entries(bundle)) {
          if (item.type !== 'chunk') continue;
          if (item.code.includes(SERVER_DIR_REL_PLACEHOLDER)) {
            throw new Error(
              `Nitro fetchEntry failed to bind bundle asset directory in chunk "${fileName}".`,
            );
          }
          if (item.isEntry && item.name === 'fetch' && item.facadeModuleId !== FETCH_ENTRY_ID) {
            throw new Error(
              'Nitro fetchEntry cannot emit server/fetch.mjs because another entry already uses the name "fetch".',
            );
          }
        }
        const fetchChunk = bundle['fetch.mjs'];
        if (
          !fetchChunk || fetchChunk.type !== 'chunk' ||
          fetchChunk.facadeModuleId !== FETCH_ENTRY_ID
        ) {
          throw new Error(
            'Nitro fetchEntry expected server/fetch.mjs to be emitted for the NetScript fetch handler.',
          );
        }
        const stripped = fetchChunk.code.replace(SERVER_MAIN_PREFIX_RE, '');
        fetchChunk.code = '// @ts-self-types="./fetch.d.mts"\n' + stripped;
      },
    },
  };
}

/** Attach the opt-in fetch entrypoint bundler plugin to Nitro's Rolldown or Rollup config. */
export function configureFetchEntryBuild(
  nitro: FetchEntryBuildNitro,
  config: FetchEntryBuildConfig,
): void {
  if (nitro.options.dev) return;
  if (nitro.options.static) {
    throw new Error('Nitro fetchEntry cannot be enabled on a static build.');
  }
  if (nitro.options.inlineDynamicImports) {
    throw new Error('Nitro fetchEntry cannot be enabled when inlineDynamicImports is true.');
  }
  const isRolldown = Boolean(config.rolldown);
  const bundler = isRolldown ? config.rolldown : config.rollup;
  if (!bundler) {
    throw new Error('Nitro fetchEntry requires the Rolldown or Rollup server builder.');
  }
  const plugin = createFetchEntryPlugin(nitro, isRolldown);
  if (Array.isArray(bundler.plugins)) {
    bundler.plugins.push(plugin);
  } else if (bundler.plugins) {
    bundler.plugins = [bundler.plugins, plugin];
  } else {
    bundler.plugins = [plugin];
  }
}
