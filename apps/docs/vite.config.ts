import { join } from '@std/path';
import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import type { UserConfig } from 'vite';
import { siteAddress } from './tasks/options.ts';
import { FILE_TREE } from './tasks/page-styles.ts';
import { ONE_THEME, readValueNames, usedValues } from './tasks/styles.ts';

const at = (folder: string): string => join(import.meta.dirname!, folder);

const config: UserConfig = {
  base: siteAddress().pathname,
  css: ONE_THEME,
  plugins: [
    createNetScriptVitePlugin({
      appRoot: import.meta.dirname,
      // Static pages do not need the server cache.
      unifiedRuntime: { preset: 'deno-server', serverCache: false },
    }),
    usedValues(await readValueNames(at('assets/parts'), at('components/drawings'), FILE_TREE)),
  ],
};

export default config;
