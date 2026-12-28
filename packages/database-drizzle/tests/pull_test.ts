import { assert, assertEquals, assertThrows } from '@std/assert';
import { join } from 'node:path';
import { normalizePull } from '../src/control-plane/mod.ts';

Deno.test('pull changes only literal relative module ranges and preserves comments, quotes and package names', () => {
  const source = [
    "// export * from './fake';",
    'const text = "import(\'./fake\')";',
    "import type { A } from './schema';",
    "import './schema';",
    "import { a } from 'drizzle-orm/pg-core';",
    'export { b } from "./lib/bar";',
    "export type { X } from './schema.ts';",
    "export * as nested from './lib/bar';",
    "const x = import( /* ignore './fake' */ './schema');",
    "const y = import('./schema', { with: {} });",
    "type Ref = import('./lib/bar').X;",
    "type OptRef = import('./lib/bar', { with: { 'resolution-mode': 'import' } }).X;",
    "type Mod = typeof import('./schema');",
    "import { escaped } from './sche\\u006da';",
    "import ext = require('./schema');",
    'export { text };',
  ].join('\n');
  const files = normalizePull({
    'schema.ts': '',
    'lib/bar.ts': "export * from '../schema'",
    'relations.ts': source,
    'migration.sql': '-- ./schema',
  });
  assertEquals(
    files['relations.ts'],
    source
      .replaceAll("'./schema'", "'./schema.ts'")
      .replaceAll("'./sche\\u006da'", "'./sche\\u006da.ts'")
      .replaceAll('./lib/bar', './lib/bar.ts'),
  );
  assertEquals(files['lib/bar.ts'], "export * from '../schema.ts'");
  assertEquals(files['migration.sql'], '-- ./schema');
  assertEquals(normalizePull(files), files);
  assert(Object.isFrozen(files));
});

Deno.test('unresolved, escaped and computed imports stop staging', () => {
  for (
    const statement of [
      "export * from './absent';",
      "import './absent.ts'",
      "import '/outside.ts'",
      "import 'file:///etc/file.ts'",
      "import '../schema'",
      "import './lib/../../schema'",
      "import './%2e%2e/schema'",
      "import './schema#abc'",
      "import '.\\\\schema'",
      'import(name)',
      "import('./'+name)",
      'import(`./schema`)',
      "type Bad = import('./absent').X;",
      "type Abs = import('/outside.ts').X;",
      'export +',
    ]
  ) assertThrows(() => normalizePull({ 'schema.ts': '', 'relations.ts': statement }));
  assertThrows(() => normalizePull({ '../escape.ts': '' }));
  assertThrows(
    () => normalizePull({ 'schema.ts': '', 'relations.ts': "export * from './absent';" }),
    TypeError,
    'Unresolved staged import "./absent" in relations.ts.',
  );
  assertThrows(
    () => normalizePull({ 'schema.ts': '', 'relations.ts': "import '/outside.ts';" }),
    TypeError,
    'Absolute module reference "/outside.ts" in relations.ts.',
  );
});

Deno.test('a separate consumer checks normalized pull output without network or an import map', async () => {
  const cwd = await Deno.makeTempDir();
  const files = normalizePull({
    'schema.ts': 'export const id: number=42;',
    'relations.ts': "import { id } from './schema'; export const foreignId: number=id;",
    'mod.ts': "export * from './relations'; export const load = () => import('./schema');",
  });
  try {
    for (const [file, text] of Object.entries(files)) {
      await Deno.writeTextFile(join(cwd, file), text);
    }
    const output = await new Deno.Command(Deno.execPath(), {
      cwd,
      args: ['check', '--unstable-kv', '--cached-only', '--no-config', 'mod.ts'],
    }).output();
    assert(output.success, new TextDecoder().decode(output.stderr));
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});
