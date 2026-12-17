import { assertEquals } from '@std/assert';

Deno.test('global provider detection survives minification and late registration', async () => {
  const fixture = new URL('../_fixtures/provider-state.ts', import.meta.url);
  const decoder = new TextDecoder();
  async function run(args: string[]): Promise<string> {
    const result = await new Deno.Command(Deno.execPath(), {
      args,
      env: { OTEL_DENO: 'false' },
    }).output();
    assertEquals(result.code, 0, decoder.decode(result.stderr));
    return decoder.decode(result.stdout);
  }
  const expected = [[false, false, false], [true, false, true], [true, true, true]];
  assertEquals(JSON.parse(await run(['run', '--frozen', fixture.href])), expected);
  const bundle = await run(['bundle', '--frozen', '--minify', '--platform', 'deno', fixture.href]);
  assertEquals(JSON.parse(await run(['eval', bundle])), expected);
});
