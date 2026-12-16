import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { fresh } from '@netscript/fresh-runtime/vite';
import preact from 'preact/package.json' with { type: 'json' };
import { createBuilder, normalizePath, version } from 'vite';

assert.equal(version, '8.4.1');
assert.equal(preact.version, '11.2.0');
const [root] = Deno.args;
const checked = new Set<string>();
const builder = await createBuilder({
  root,
  configFile: false,
  plugins: [
    fresh(),
    {
      name: 'assert-compat-graph',
      generateBundle(_options, bundle) {
        const name = this.environment.name;
        if (name !== 'client' && name !== 'ssr') return;
        // Inspect resolution before tree shaking. The MCP SDK's auth code can be unused.
        const challenge = [...this.getModuleIds()].map(normalizePath).filter((id) =>
          id.includes('/pkce-challenge/')
        );
        const expected = name === 'client' ? 'index.browser.js' : 'index.node.cjs';
        assert.equal(challenge.length, 1, name + ' must resolve one MCP challenge entry');
        assert(challenge[0].endsWith('/' + expected), challenge[0]);
        const modules = Object.values(bundle).flatMap((chunk) =>
          chunk.type === 'chunk' ? Object.keys(chunk.modules) : []
        );
        for (const id of ['preact', 'preact/compat', 'preact/hooks']) {
          const target = normalizePath(fileURLToPath(import.meta.resolve(id)));
          assert(modules.includes(target), name + ' did not bundle ' + target);
        }
        assert(!modules.some((path) => /[/\\]react[/\\]/.test(path)), name + ' included React');
        console.log(
          name,
          'Preact',
          preact.version,
          'including compat and hooks, Vite',
          version,
          'MCP challenge',
          expected,
        );
        checked.add(name);
      },
    },
  ],
});
await builder.buildApp();
assert.deepEqual(checked, new Set(['client', 'ssr']));
