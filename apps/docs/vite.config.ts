import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import type { UserConfig } from 'vite';
import { siteAddress } from './tasks/options.ts';

const config: UserConfig = {
  base: siteAddress().pathname,
  plugins: [
    createNetScriptVitePlugin({
      appRoot: import.meta.dirname,
      // An island outside this app has to be named here.
      islandSpecifiers: ['../../packages/fresh-ui/registry/islands/ThemeToggle.tsx'],
      // Static pages do not need the server cache.
      unifiedRuntime: { preset: 'deno-server', serverCache: false },
    }),
  ],
};

export default config;
