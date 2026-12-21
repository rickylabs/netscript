import { assert, assertEquals, assertMatch } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitSpace } from '../src/control-plane/mod.ts';

const pkg = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

Deno.test('isolated declarations reject the inferred Drizzle table and accept annotated generated modules', async () => {
  const config = JSON.parse(await Deno.readTextFile(join(root, 'deno.json')));
  assertEquals(config.compilerOptions.isolatedDeclarations, true);
  const specifier = 'npm:drizzle-orm@' + config.catalog['drizzle-orm'] + '/pg-core';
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
    const schema = [
      'import { integer, pgSchema } from ' + JSON.stringify(specifier) + ';',
      "const items=pgSchema('store').table('items',{id:integer().primaryKey()});",
    ];
    await Deno.writeTextFile(
      join(cwd, 'negative.ts'),
      schema.join('\n').replace('const items', 'export const items'),
    );
    const negative = await check('negative.ts');
    assertEquals(negative.code, 1, negative.errors);
    assertMatch(negative.errors, /TS9010.*isolatedDeclarations/);
    assertEquals(
      negative.errors.match(/TS\d+/g)?.filter((code) => !['TS9010', 'TS9027'].includes(code)),
      [],
    );
    await Deno.writeTextFile(
      join(cwd, 'indirect.ts'),
      [...schema, 'export const inventory: typeof items = items;'].join('\n'),
    );
    const indirect = await check('indirect.ts');
    assertEquals(indirect.code, 1, indirect.errors);
    assertMatch(indirect.errors, /TS9010.*isolatedDeclarations/);
    await Deno.writeTextFile(
      join(cwd, 'schema.ts'),
      [
        ...schema,
        'import type { PgTable, PgColumn } from ' + JSON.stringify(specifier) + ';',
        'export const inventory: PgTable & { readonly id: PgColumn } = items;',
      ].join('\n'),
    );
    const files = await emitSpace({
      id: 'store',
      entities: { Item: { id: { kind: 'integer' } } },
      migrations: [{ id: 'first', sql: 'SELECT 1;' }],
    });
    for (const [key, source] of Object.entries(files)) {
      await Deno.writeTextFile(join(cwd, key), source);
    }
    await Deno.writeTextFile(
      join(cwd, 'consumer.ts'),
      [
        "import { space,type ItemRow,type ItemDto } from './space.generated.ts';",
        "import { ItemSchema } from './dto.ts';",
        'export const dto: ItemDto=ItemSchema.parse({id:1});',
        'export const row: ItemRow = dto;',
        'export const column: string=space.schema.inventory.id.name;',
      ].join('\n'),
    );
    const positive = await check('consumer.ts');
    assertEquals(positive.code, 0, positive.errors);
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test('combined Deno doc retains every entry and both wire descriptions with bounded named surfaces', async () => {
  const manifest = JSON.parse(await Deno.readTextFile(join(pkg, 'deno.json')));
  const entries = Object.values<string>(manifest.exports).sort();
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: pkg,
    args: ['doc', '--json', '--frozen', ...entries],
  }).output();
  assert(result.success, new TextDecoder().decode(result.stderr));
  interface SymbolDoc {
    name: string;
    declarations: { kind: string; jsDoc?: { doc?: string } }[];
  }
  const docs: { nodes: Record<string, { symbols: SymbolDoc[]; module_doc?: { doc?: string } }> } =
    JSON.parse(new TextDecoder().decode(result.stdout));
  for (const path of entries) {
    const key = new URL('../' + path, import.meta.url).href;
    const page = docs.nodes[key];
    assert(page.module_doc?.doc, key);
    assert(page.symbols.length > 0 && page.symbols.length <= 20, key);
    assert(!page.symbols.some((symbol) => symbol.name === 'default'));
    if (path === './src/dto/mod.ts') {
      for (const name of ['WireField', 'WireFields']) {
        const decl = page.symbols.find((symbol) => symbol.name === name)?.declarations[0];
        assert(decl?.jsDoc?.doc && decl.kind !== 'reference', name);
      }
    }
  }
});
