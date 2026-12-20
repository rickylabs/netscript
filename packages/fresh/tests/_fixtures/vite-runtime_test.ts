import { assertEquals, assertExists } from '@std/assert';
import { fileURLToPath } from 'node:url';
import { createServer, normalizePath } from 'vite';

Deno.test('the fixture and its npm peers use the same catalog Preact instance in each Vite environment', async () => {
  const root = new URL('../fixtures/form-navigation-browser/', import.meta.url);
  const app = normalizePath(fileURLToPath(new URL('app.tsx', root)));
  const catalog =
    JSON.parse(await Deno.readTextFile(new URL('../../../../deno.json', import.meta.url))).catalog;
  const server = await createServer({
    root: fileURLToPath(root),
    configLoader: 'native',
    logLevel: 'error',
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    for (const name of ['ssr', 'client']) {
      const resolver = server.environments[name].pluginContainer;
      for (const suffix of ['', '/hooks', '/compat', '/jsx-runtime']) {
        const id = 'preact' + suffix;
        // The explicit npm specifier independently resolves the catalog version.
        // Client and SSR can select different exports, but all owners within
        // one environment must receive the exact same module id.
        const expected = await resolver.resolveId('npm:preact@' + catalog.preact + suffix, app);
        assertExists(expected);
        for (
          const owner of [
            'app',
            'preact-render-to-string',
            '@preact/signals',
            '@tanstack/preact-query',
          ]
        ) {
          const importer = owner === 'app'
            ? app
            : normalizePath(fileURLToPath(import.meta.resolve(owner)));
          const resolved = await resolver.resolveId(id, importer);
          assertEquals(resolved?.id, expected.id, name + ': ' + owner + ' importing ' + id);
        }
      }
    }
  } finally {
    await server.close();
  }
});
