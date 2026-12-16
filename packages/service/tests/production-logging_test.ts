import { assert, assertEquals } from '@std/assert';

Deno.test('production emits one correlated failure, one auth denial and one external warning', async () => {
  const fixture = new URL('./_fixtures/production-logging.ts', import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--frozen', '--allow-env', fixture.href],
    env: {
      DENO_ENV: 'production',
      NETSCRIPT_DEBUG: '',
      NETSCRIPT_LOG_LEVEL: 'info',
      OTEL_DENO: 'false',
    },
  }).output();
  const decoder = new TextDecoder();
  assertEquals(output.code, 0, decoder.decode(output.stderr));
  const records = [output.stdout, output.stderr].flatMap((stream) =>
    decoder.decode(stream).split(/\r?\n/).filter((line) => line.startsWith('{')).map((line) =>
      JSON.parse(line)
    )
  );
  assertEquals(records.map((r) => r.message).sort(), [
    'RPC procedure failed',
    'RPC procedure failed',
    'auth decision deny',
    'library warning',
  ]);
  for (
    const [procedure, code, status] of [['missing', 'NOT_FOUND', 404], ['broken', 'UNKNOWN', 500]]
  ) {
    const record = records.find((r) => r.properties.procedure === procedure);
    assert(record?.properties.requestId);
    assertEquals(record.properties.code, code);
    assertEquals(record.properties.status, status);
  }
});
