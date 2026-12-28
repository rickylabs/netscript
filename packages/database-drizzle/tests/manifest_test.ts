import { assert, assertEquals, assertFalse } from '@std/assert';
import { materializeCatalogImports } from '../../../.llm/tools/release/publish-workspace.ts';
import { taglineBytes } from '../../../.llm/tools/validation/check-jsr-tagline-length.ts';

const manifest = JSON.parse(await Deno.readTextFile(new URL('../deno.json', import.meta.url)));
const root = JSON.parse(await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)));

Deno.test('the check task and publish allowlist cover exactly seven public paths', async () => {
  const exports = {
    '.': './mod.ts',
    './dto': './src/dto/mod.ts',
    './hooks': './src/hooks/mod.ts',
    './telemetry': './src/telemetry/mod.ts',
    './migrations': './src/migrations/mod.ts',
    './control-plane': './src/control-plane/mod.ts',
    './prisma-source': './src/prisma-source/mod.ts',
  };
  assertEquals(manifest.exports, exports);
  assertEquals(manifest.tasks.check.split(/\s+/), [
    'deno',
    'check',
    '--unstable-kv',
    ...Object.values(exports),
  ]);
  assertEquals(manifest.publish.include, ['README.md', 'deno.json', 'mod.ts', 'src/**/*.ts']);
  assertEquals(manifest.publish.exclude, [
    'src/testing/**',
    'tests/**',
    '**/*_test.ts',
    '**/*.test.ts',
  ]);
  for (const file of Object.values(exports)) {
    assert((await Deno.stat(new URL('../' + file, import.meta.url))).isFile);
  }
  assertEquals(manifest.name, '@netscript/database-drizzle');
  assertEquals(manifest.version, root.version);
  assertEquals(manifest.license, 'Apache-2.0');
  assert(manifest.description.length > 0 && manifest.description.length <= 250);
  const bytes = taglineBytes(await Deno.readTextFile(new URL('../README.md', import.meta.url)));
  assert(bytes > 0 && bytes <= 250);
  assert(root.compilerOptions.isolatedDeclarations);
});

Deno.test('workspace publication materializes exactly the npm catalog pins and preserves exact JSR siblings', () => {
  const names = ['drizzle-orm', 'drizzle-kit', 'zod', '@opentelemetry/api', '@babel/parser'];
  const siblings = Object.fromEntries(
    ['database', 'telemetry'].map(
      (name) => ['@netscript/' + name, 'jsr:@netscript/' + name + '@' + root.version],
    ),
  );
  const catalog = Object.fromEntries(names.map((name) => [name, 'catalog:']));
  assertEquals(manifest.imports, { ...siblings, ...catalog });
  const expanded = materializeCatalogImports(
    manifest.imports,
    root.catalog,
    'packages/database-drizzle',
  );
  assertEquals(expanded, {
    ...siblings,
    ...Object.fromEntries(names.map((name) => [name, 'npm:' + name + '@' + root.catalog[name]])),
  });
  assertFalse(JSON.stringify(expanded).includes('catalog:'));
  assertEquals(manifest.imports, { ...siblings, ...catalog });
});
