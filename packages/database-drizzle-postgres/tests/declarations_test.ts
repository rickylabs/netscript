import { assert, assertEquals, assertMatch } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

Deno.test('isolated declarations reject unannotated Drizzle/Effect exports and accept annotated consumers', async () => {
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
    // Negative control 1: unannotated inferred Drizzle/postgres definition fails TS9010
    await Deno.writeTextFile(
      join(cwd, 'negative-drizzle.ts'),
      [
        `import { defineAppDatabase, defineDbSpace, postgres } from ${
          JSON.stringify(join(pkg, 'mod.ts'))
        };`,
        "export const db = defineAppDatabase({ target: postgres({ connection: 'postgres://u:p@127.0.0.1:5432/d' }), space: defineDbSpace('s', { schema: {} }) });",
      ].join('\n'),
    );
    const negDrizzle = await check('negative-drizzle.ts');
    assertEquals(negDrizzle.code, 1, negDrizzle.errors);
    assertMatch(negDrizzle.errors, /TS9010.*isolatedDeclarations/);

    // Negative control 2: unannotated inferred Effect layer fails TS9010
    await Deno.writeTextFile(
      join(cwd, 'negative-effect.ts'),
      [
        `import { makeNetScriptEffectDbLayer } from ${
          JSON.stringify(join(pkg, 'src/effect/mod.ts'))
        };`,
        "export const layer = makeNetScriptEffectDbLayer({ target: 'main', connection: 'postgres://u:p@127.0.0.1:5432/d' });",
      ].join('\n'),
    );
    const negEffect = await check('negative-effect.ts');
    assertEquals(negEffect.code, 1, negEffect.errors);
    assertMatch(negEffect.errors, /TS9010.*isolatedDeclarations/);

    // Negative control 3: unannotated inferred CDC projection fails TS9010
    await Deno.writeTextFile(
      join(cwd, 'negative-realtime.ts'),
      [
        `import { defineCdcStreamProjection } from ${
          JSON.stringify(join(pkg, 'src/realtime/mod.ts'))
        };`,
        "export const proj = defineCdcStreamProjection({ space: 'orders', name: 'live', tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }], fields: ['id', 'tenant_id'], routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}` });",
      ].join('\n'),
    );
    const negRealtime = await check('negative-realtime.ts');
    assertEquals(negRealtime.code, 1, negRealtime.errors);
    assertMatch(negRealtime.errors, /TS9010.*isolatedDeclarations/);

    // Positive control: explicitly annotated consumer across ., ./extensions, ./rls, ./effect, ./realtime
    await Deno.writeTextFile(
      join(cwd, 'positive.ts'),
      [
        `import { defineAppDatabase, defineDbSpace, postgres, type PostgresDatabaseDefinition } from ${
          JSON.stringify(join(pkg, 'mod.ts'))
        };`,
        `import { pgVectorExtension } from ${JSON.stringify(join(pkg, 'src/extensions/mod.ts'))};`,
        `import { TENANT_ROLE_NAME, TENANT_SETTING_KEY } from ${
          JSON.stringify(join(pkg, 'src/rls/mod.ts'))
        };`,
        `import { makeNetScriptEffectDbLayer, type EffectDbClient, type EffectLayer } from ${
          JSON.stringify(join(pkg, 'src/effect/mod.ts'))
        };`,
        `import { defineCdcStreamProjection, type CdcStreamProjection } from ${
          JSON.stringify(join(pkg, 'src/realtime/mod.ts'))
        };`,
        `import type { DbError } from '@netscript/database/contracts';`,
        "export const db: PostgresDatabaseDefinition = defineAppDatabase({ target: postgres({ connection: 'postgres://u:p@127.0.0.1:5432/d' }), space: defineDbSpace('s', { schema: {}, extensions: [pgVectorExtension()] }) });",
        "export const layer: EffectLayer<EffectDbClient, DbError> = makeNetScriptEffectDbLayer({ target: 'main', connection: 'postgres://u:p@127.0.0.1:5432/d' });",
        "export const proj: CdcStreamProjection = defineCdcStreamProjection({ space: 'orders', name: 'live', tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }], fields: ['id', 'tenant_id'], routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}` });",
        'export const role: string = TENANT_ROLE_NAME;',
        'export const setting: string = TENANT_SETTING_KEY;',
      ].join('\n'),
    );
    const positive = await check('positive.ts');
    assertEquals(positive.code, 0, positive.errors);
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test('combined Deno doc retains all seven entrypoints with @module, zero defaults, and <= 20 exports each', async () => {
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

  const expectedCounts: Record<string, number> = {
    './mod.ts': 20,
    './src/migrations/mod.ts': 3,
    './src/extensions/mod.ts': 15,
    './src/rls/mod.ts': 11,
    './src/effect/mod.ts': 13,
    './src/realtime/mod.ts': 20,
    './src/testing/mod.ts': 8,
  };

  for (const path of entries) {
    const key = new URL('../' + path, import.meta.url).href;
    const page = docs.nodes[key];
    assert(page, `missing doc node for ${key}`);
    assert(page.module_doc?.doc, `missing @module doc for ${path}`);
    assert(page.symbols.length > 0 && page.symbols.length <= 20, `${path}: ${page.symbols.length}`);
    assertEquals(page.symbols.length, expectedCounts[path], `unexpected export count for ${path}`);
    assert(!page.symbols.some((symbol) => symbol.name === 'default'), `default export in ${path}`);
  }
});
