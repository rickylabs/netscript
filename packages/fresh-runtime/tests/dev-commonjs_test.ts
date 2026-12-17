import { assertEquals } from '@std/assert';
import { join } from 'node:path';
import { createServer } from 'vite';
import { fresh } from '../src/build/vite-plugin.ts';

Deno.test('Fresh dev SSR loads relative CommonJS files behind npm ESM wrappers', async () => {
  const root = await Deno.makeTempDir();
  const pkg = join(root, 'node_modules', 'wrapped');
  try {
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');
    await Deno.mkdir(join(pkg, 'es'), { recursive: true });
    await Deno.mkdir(join(pkg, 'lib'));
    // Like highlight.js, only the nested entry directory opts into ES modules.
    await Deno.writeTextFile(join(pkg, 'package.json'), '{"name":"wrapped","type":"commonjs"}');
    await Deno.writeTextFile(join(pkg, 'es/package.json'), '{"type":"module"}');
    await Deno.writeTextFile(
      join(pkg, 'es/index.js'),
      `
      import core from '../lib/core.js';
      import extra from './extra.cjs';
      import { suffix } from './sibling.js';
      export default core + extra + suffix;
    `,
    );
    await Deno.writeTextFile(join(pkg, 'lib/core.js'), 'module.exports = "core";');
    await Deno.writeTextFile(join(pkg, 'es/extra.cjs'), 'module.exports = ":extra";');
    await Deno.writeTextFile(join(pkg, 'es/sibling.js'), 'export const suffix = ":esm";');
    const server = await createServer({
      root,
      configFile: false,
      plugins: [fresh()[0]],
      server: { watch: null, middlewareMode: true },
      logLevel: 'silent',
    });
    try {
      const entry = '/node_modules/wrapped/es/index.js';
      const result = await server.ssrLoadModule(entry);
      assertEquals(result.default, 'core:extra:esm');
    } finally {
      await server.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
