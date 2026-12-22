import { assert, assertEquals, assertMatch } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

Deno.test('isolated declarations reject unannotated exports and accept annotated consumers', async () => {
  const config = JSON.parse(await Deno.readTextFile(join(root, 'deno.json')));
  assertEquals(config.compilerOptions.isolatedDeclarations, true);

  const cwd = await Deno.makeTempDir();
  async function check(name: string) {
    const output = await new Deno.Command(Deno.execPath(), {
      cwd,
      args: [
        'check',
        '--unstable-kv',
        '--config',
        join(pkg, 'deno.json'),
        '--lock',
        join(root, 'deno.lock'),
        '--frozen',
        '--cached-only',
        name,
      ],
      env: { NO_COLOR: '1' },
    }).output();
    return { code: output.code, errors: new TextDecoder().decode(output.stderr) };
  }

  try {
    await Deno.writeTextFile(
      join(cwd, 'negative.ts'),
      [
        `import { defineAppDatabase, defineDbSpace, mssql } from ${
          JSON.stringify(join(pkg, 'mod.ts'))
        };`,
        "export const db = defineAppDatabase({ target: mssql({ connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true' }), space: defineDbSpace('s', { schema: {} }) });",
      ].join('\n'),
    );
    const neg = await check('negative.ts');
    assertEquals(neg.code, 1, neg.errors);
    assertMatch(neg.errors, /TS9010.*isolatedDeclarations/);

    await Deno.writeTextFile(
      join(cwd, 'positive.ts'),
      [
        `import { defineAppDatabase, defineDbSpace, mssql, type MssqlDatabaseDefinition } from ${
          JSON.stringify(join(pkg, 'mod.ts'))
        };`,
        "export const db: MssqlDatabaseDefinition = defineAppDatabase({ target: mssql({ connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true' }), space: defineDbSpace('s', { schema: {} }) });",
      ].join('\n'),
    );
    const pos = await check('positive.ts');
    assertEquals(pos.code, 0, pos.errors);
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test('combined Deno doc retains all three entrypoints with @module, zero defaults, and exact symbol budgets', async () => {
  const manifest = JSON.parse(await Deno.readTextFile(join(pkg, 'deno.json')));
  const entries = Object.values<string>(manifest.exports).sort();
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: pkg,
    args: ['doc', '--json', '--no-lock', ...entries],
  }).output();
  assert(result.success, new TextDecoder().decode(result.stderr));

  interface SymbolDoc {
    name: string;
  }
  const docs: { nodes: Record<string, { symbols: SymbolDoc[]; module_doc?: { doc?: string } }> } =
    JSON.parse(new TextDecoder().decode(result.stdout));

  const expectedCounts: Record<string, number> = {
    './mod.ts': 14,
    './src/migrations/mod.ts': 4,
    './src/testing/mod.ts': 3,
  };

  for (const path of entries) {
    const key = new URL('../' + path, import.meta.url).href;
    const page = docs.nodes[key];
    assert(page, `missing doc node for ${key}`);
    assert(page.module_doc?.doc, `missing @module doc for ${path}`);
    assert(page.symbols.length > 0 && page.symbols.length <= 20, `${path}: ${page.symbols.length}`);
    assertEquals(page.symbols.length, expectedCounts[path], `unexpected export count for ${path}`);
    assert(!page.symbols.some((s) => s.name === 'default'), `default export in ${path}`);
  }
});
