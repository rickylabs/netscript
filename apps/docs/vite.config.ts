import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import { join } from '@std/path';
import type { Plugin, UserConfig } from 'vite';
import { siteAddress } from './tasks/options.ts';

/** Files that a page loads while it runs. */
const LOADED = /^(?:assets|landing-files)\/|\.json$/;
const TYPES: Readonly<Record<string, string>> = {
  css: 'text/css',
  html: 'text/html',
  js: 'text/javascript',
  json: 'application/json',
};

/** The dev server of Nitro sends a `fetch` or a frame to the app, also when a public file exists. */
const publicFilesFirst: Plugin = {
  name: 'docs-public-files-first',
  apply: 'serve',
  enforce: 'pre',
  configureServer({ config: { base, publicDir }, middlewares }) {
    middlewares.use(async ({ url = '' }, response, next) => {
      const { pathname } = new URL(url, 'http://localhost');
      const path = pathname.slice(base.length) + (pathname.endsWith('/') ? 'index.html' : '');
      const type = TYPES[path.split('.').at(-1)!];
      if (!pathname.startsWith(base) || !LOADED.test(path) || !type) return next();
      const body = await Deno.readFile(join(publicDir, path)).catch(() => undefined);
      if (!body) return next();
      response.setHeader('content-type', type);
      response.end(body);
    });
  },
};

const config: UserConfig = {
  base: siteAddress().pathname,
  plugins: [
    publicFilesFirst,
    createNetScriptVitePlugin({
      appRoot: import.meta.dirname,
      // Static pages do not need the server cache.
      unifiedRuntime: { preset: 'deno-server', serverCache: false },
    }),
  ],
};

export default config;
