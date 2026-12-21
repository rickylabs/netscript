import { assertEquals } from '@std/assert';

Deno.test('query client and hydration subpaths have no Node or server dependencies', async () => {
  for (const file of ['mod.ts', 'hydration.ts']) {
    const entry = new URL('../../src/query-client/' + file, import.meta.url);
    const output = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--json', entry.href],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    if (!output.success) throw new Error(new TextDecoder().decode(output.stderr));
    const graph: { modules: { specifier: string }[] } = JSON.parse(
      new TextDecoder().decode(output.stdout),
    );
    const unsafe = graph.modules.map((item) => item.specifier).filter((id) =>
      /^(?:node:|npm:\/?@orpc\/server@)|\/packages\/(?:kv|logger)\/|\/sdk\/src\/in-process\//.test(
        id,
      )
    );
    assertEquals(unsafe, []);
  }
});
