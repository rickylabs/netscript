import { assert, assertEquals, assertFalse } from '@std/assert';
import { materializeCatalogImports } from '../../../.llm/tools/release/publish-workspace.ts';
import { taglineBytes } from '../../../.llm/tools/validation/check-jsr-tagline-length.ts';

const manifest = JSON.parse(await Deno.readTextFile(new URL('../deno.json', import.meta.url)));
const root = JSON.parse(await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)));

Deno.test('manifest exports, check task, publish allowlist, and tagline stay compliant', async () => {
  const exports = {
    '.': './mod.ts',
    './migrations': './src/migrations/mod.ts',
    './testing': './src/testing/mod.ts',
  };
  assertEquals(manifest.exports, exports);
  assertEquals(manifest.tasks.check.split(/\s+/), [
    'deno',
    'check',
    '--unstable-kv',
    ...Object.values(exports),
  ]);
  assertEquals(manifest.publish.include, ['README.md', 'deno.json', 'mod.ts', 'src/**/*.ts']);
  assertEquals(manifest.publish.exclude, ['tests/**', '**/*_test.ts', '**/*.test.ts']);
  for (const file of Object.values(exports)) {
    assert((await Deno.stat(new URL('../' + file, import.meta.url))).isFile);
  }
  assert((await Deno.stat(new URL('../docs/architecture.md', import.meta.url))).isFile);
  assertEquals(manifest.name, '@netscript/database-drizzle-turso');
  assertEquals(manifest.version, root.version);
  assertEquals(manifest.license, 'Apache-2.0');
  assert(manifest.description.length > 0 && manifest.description.length <= 250);
  const bytes = taglineBytes(await Deno.readTextFile(new URL('../README.md', import.meta.url)));
  assert(bytes > 0 && bytes <= 250);
  assert(root.compilerOptions.isolatedDeclarations);
});

Deno.test('workspace publication materializes catalog pins and preserves exact JSR siblings', () => {
  const names = [
    '@tursodatabase/database',
    '@tursodatabase/serverless',
    '@tursodatabase/sync',
    'drizzle-orm',
  ];
  const siblings = Object.fromEntries(
    ['database', 'database-drizzle'].map(
      (name) => ['@netscript/' + name, 'jsr:@netscript/' + name + '@' + root.version],
    ),
  );
  const catalog = Object.fromEntries(names.map((name) => [name, 'catalog:']));
  assertEquals(manifest.imports, { ...siblings, ...catalog });
  const expanded = materializeCatalogImports(
    manifest.imports,
    root.catalog,
    'packages/database-drizzle-turso',
  );
  assertEquals(expanded, {
    ...siblings,
    ...Object.fromEntries(names.map((name) => [name, 'npm:' + name + '@' + root.catalog[name]])),
  });
  assertFalse(JSON.stringify(expanded).includes('catalog:'));
});
