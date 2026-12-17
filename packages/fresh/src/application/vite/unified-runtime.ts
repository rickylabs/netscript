import { resolve } from '@std/path';
import type { Plugin } from 'vite';

/** Eagerly load the same SSR service that Nitro otherwise imports on the first request. */
export function unifiedRuntimePlugin(appRoot: string): Plugin {
  const lifecycle = resolve(appRoot, '.fresh/nitro-lifecycle.mjs');
  let entry: string | undefined;
  return {
    name: 'netscript:unified-runtime',
    apply: 'build',
    enforce: 'pre',
    sharedDuringBuild: true,
    config() {
      return {
        nitro: {
          plugins: [lifecycle],
          virtual: {
            [lifecycle]: () => {
              if (!entry) throw new Error('Missing Fresh SSR entry for Nitro service startup');
              // Install close synchronously. Shutdown can race top-level await in main.ts.
              return `export default function setup(nitro) {
                const ready = import(${JSON.stringify(entry)}).then(m => m.default);
                nitro.hooks.hook('close', async () => {
                  // A rejected import already fails Nitro startup. There is no root to drain.
                  const service = await ready.catch(() => undefined);
                  await service?.[Symbol.asyncDispose]?.();
                });
                return ready;
              }`;
            },
          },
        },
      };
    },
    generateBundle(options, bundle) {
      if (this.environment.name !== 'ssr') return;
      const entries = Object.values(bundle).filter((chunk) =>
        chunk.type === 'chunk' && chunk.isEntry
      );
      if (!options.dir || entries.length !== 1) this.error('Expected one Fresh SSR service entry');
      entry = resolve(options.dir, entries[0].fileName);
    },
  };
}
