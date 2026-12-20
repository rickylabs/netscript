import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import type { UserConfig } from 'vite';
import { siteAddress } from './tasks/options.ts';
import { ONE_THEME, usedValues } from './tasks/styles.ts';

const config: UserConfig = {
  base: siteAddress().pathname,
  css: ONE_THEME,
  plugins: [
    createNetScriptVitePlugin({
      appRoot: import.meta.dirname,
      // Static pages do not need the server cache.
      unifiedRuntime: { preset: 'deno-server', serverCache: false },
    }),
    usedValues(),
  ],
};

export default config;
