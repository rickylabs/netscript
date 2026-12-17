import { assertEquals } from '@std/assert';
import { createSignalsImporter, parseSignalsImport } from './signals-resolution.ts';
import { createNetScriptVitePlugin } from './vite.ts';

Deno.test('parseSignalsImport normalizes bare and versioned Signals specifiers', () => {
  assertEquals(parseSignalsImport('@preact/signals'), {
    name: '@preact/signals',
    specifier: '@preact/signals',
  });
  assertEquals(parseSignalsImport('npm:@preact/signals@2.8.2/utils'), {
    name: '@preact/signals',
    specifier: '@preact/signals/utils',
  });
  assertEquals(parseSignalsImport('npm:/@preact/signals-core@1.14.0/dist/signals-core.mjs'), {
    name: '@preact/signals-core',
    specifier: '@preact/signals-core/dist/signals-core.mjs',
  });
  assertEquals(parseSignalsImport('preact/hooks'), undefined);
});

Deno.test('createSignalsImporter resolves Signals from the app root and preserves self-imports', async () => {
  let lookups = 0;
  const resolveFrom = createSignalsImporter('/workspace/apps/web', () => {
    lookups += 1;
    return Promise.resolve('/cache/@preact/signals/index.mjs');
  });

  const core = parseSignalsImport('@preact/signals-core')!;
  assertEquals(
    await resolveFrom(core, '/workspace/plugins/jobs/island.tsx'),
    '/cache/@preact/signals/index.mjs',
  );
  // Cached across subsequent plugin resolutions.
  assertEquals(
    await resolveFrom(core, '/workspace/plugins/other/island.tsx'),
    '/cache/@preact/signals/index.mjs',
  );
  assertEquals(lookups, 1);

  // An internal request from inside the selected package keeps its own importer.
  assertEquals(
    await resolveFrom(core, '/cache/@preact/signals-core/dist/index.mjs'),
    '/cache/@preact/signals-core/dist/index.mjs',
  );

  // When an app installs neither Signals package, preserve the caller's importer.
  const fallback = createSignalsImporter('/workspace/apps/empty', () => Promise.resolve(undefined));
  assertEquals(
    await fallback(core, '/workspace/plugins/jobs/island.tsx'),
    '/workspace/plugins/jobs/island.tsx',
  );
});

Deno.test('createNetScriptVitePlugin emits specific aliases before broader prefixes in Vite config', () => {
  const plugin = createNetScriptVitePlugin({
    appRoot: '/workspace/apps/web',
    workspaceRoot: '/workspace',
    aliasEntries: [
      { find: '@app', replacement: '/workspace/apps/web' },
      { find: '@app/routes/plugins/jobs', replacement: '/workspace/plugins/jobs/route.tsx' },
      { find: '@app/components', replacement: '/workspace/apps/web/components' },
    ],
  });

  const config = plugin.config?.call({}, {}, { command: 'build', mode: 'production' }) as {
    resolve?: { alias?: Array<{ find: string; replacement: string }> };
  };
  assertEquals(
    config.resolve?.alias?.map((entry) => entry.find),
    ['@app/routes/plugins/jobs', '@app/components', '@app'],
  );
});
