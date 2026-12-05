import { assert, assertEquals, assertMatch } from '@std/assert';

Deno.test('every Harness import shares one full commit SHA', async () => {
  const config = JSON.parse(await Deno.readTextFile('deno.json')) as {
    imports: Record<string, string>;
  };
  const prefix = 'https://raw.githubusercontent.com/rickylabs/harness/';
  const imports = Object.entries(config.imports).filter(([name]) => name.startsWith('@harness/'));
  assert(imports.some(([name]) => name === '@harness/matrix'));
  assert(imports.some(([name]) => name === '@harness/models'));
  const revisions = new Set<string>();
  for (const [name, pointer] of imports) {
    assertMatch(
      pointer,
      /^https:\/\/raw\.githubusercontent\.com\/rickylabs\/harness\/[a-f0-9]{40}\/packages\/routing\/matrix\/[a-z-]+\.ts$/,
      name,
    );
    revisions.add(pointer.slice(prefix.length).split('/')[0]);
  }
  assertEquals(revisions.size, 1, 'every @harness/ import must share one SHA');
});

Deno.test('agentic:matrix views the repository routing policy, not a pinned Harness matrix', async () => {
  const config = JSON.parse(await Deno.readTextFile('deno.json')) as {
    tasks: Record<string, string>;
  };
  assertEquals(
    config.tasks['agentic:matrix'],
    'deno run --no-lock --allow-read .llm/tools/agentic/runtime/cli/routing-matrix.ts',
  );
});
