import { assert, assertEquals, assertFalse } from '@std/assert';
import { materializeCatalogImports } from '../../../.llm/tools/release/publish-workspace.ts';
import { taglineBytes } from '../../../.llm/tools/validation/check-jsr-tagline-length.ts';

const manifest = JSON.parse(await Deno.readTextFile(new URL('../deno.json', import.meta.url)));
const root = JSON.parse(await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)));

Deno.test('the check task and publish allowlist cover all seven public paths including ./realtime and ./testing', async () => {
  const exports = {
    '.': './mod.ts',
    './migrations': './src/migrations/mod.ts',
    './extensions': './src/extensions/mod.ts',
    './rls': './src/rls/mod.ts',
    './effect': './src/effect/mod.ts',
    './realtime': './src/realtime/mod.ts',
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
  assertFalse(
    manifest.publish.exclude.some((pattern: string) => pattern.includes('src/testing')),
    './testing is a public subpath and must remain published',
  );
  for (const file of Object.values(exports)) {
    assert((await Deno.stat(new URL('../' + file, import.meta.url))).isFile);
  }
  assert((await Deno.stat(new URL('../docs/architecture.md', import.meta.url))).isFile);
  assertEquals(manifest.name, '@netscript/database-drizzle-postgres');
  assertEquals(manifest.version, root.version);
  assertEquals(manifest.license, 'Apache-2.0');
  assert(manifest.description.length > 0 && manifest.description.length <= 250);
  const bytes = taglineBytes(await Deno.readTextFile(new URL('../README.md', import.meta.url)));
  assert(bytes > 0 && bytes <= 250);
  assert(root.compilerOptions.isolatedDeclarations);
});

Deno.test('workspace publication materializes exact npm catalog pins and preserves exact JSR siblings', () => {
  const names = [
    '@drizzle-team/minipg',
    '@effect/sql-pg',
    '@opentelemetry/api',
    'drizzle-orm',
    'drizzle-pulse',
    'effect',
    'zod',
  ];
  const siblings = Object.fromEntries(
    ['database', 'database-drizzle', 'kv', 'telemetry'].map(
      (name) => ['@netscript/' + name, 'jsr:@netscript/' + name + '@' + root.version],
    ),
  );
  const catalog = Object.fromEntries(names.map((name) => [name, 'catalog:']));
  assertEquals(manifest.imports, { ...siblings, ...catalog });
  const expanded = materializeCatalogImports(
    manifest.imports,
    root.catalog,
    'packages/database-drizzle-postgres',
  );
  assertEquals(expanded, {
    ...siblings,
    ...Object.fromEntries(names.map((name) => [name, 'npm:' + name + '@' + root.catalog[name]])),
  });
  assertFalse(JSON.stringify(expanded).includes('catalog:'));
  assertEquals(manifest.imports, { ...siblings, ...catalog });
});
