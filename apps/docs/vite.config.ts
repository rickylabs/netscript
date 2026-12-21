import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import type { UserConfig } from 'vite';
import { siteAddress } from './tasks/options.ts';
const config: UserConfig = {
  base: siteAddress().pathname,
  plugins: [
    createNetScriptVitePlugin({
      appRoot: import.meta.dirname,
      // Static pages do not need the server cache.
      unifiedRuntime: { preset: 'deno-server', serverCache: false },
    }),
  ],
};

export default config;
