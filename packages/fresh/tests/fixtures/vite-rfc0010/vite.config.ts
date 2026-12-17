import { resolve } from 'node:path';
import { env } from 'node:process';
import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import type { UserConfig } from 'vite';

const appRoot = import.meta.dirname!;
const plugin = resolve(appRoot, 'plugin');

/** None of these specifiers has an import map entry. Only the NetScript plugin can resolve them. */
const config: UserConfig = {
  root: appRoot,
  plugins: [
    createNetScriptVitePlugin({
      appRoot,
      workspaceRoot: resolve(appRoot, '../../../../..'),
      outputDir: env.NITRO_OUTPUT_DIR,
      // The broad alias comes first on purpose. The route alias is more specific and must win.
      aliasEntries: [
        { find: '@plugins/jobs', replacement: plugin },
        { find: '@plugins/jobs/route', replacement: resolve(plugin, 'routes/overview.tsx') },
        { find: '@app', replacement: appRoot },
        { find: '@app/styles', replacement: resolve(appRoot, 'styles.ts') },
      ],
      islandSpecifiers: ['./plugin/islands/JobsBadge.tsx'],
    }),
  ],
};

export default config;
