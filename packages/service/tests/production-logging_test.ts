import { assert, assertEquals, assertStringIncludes } from '@std/assert';

async function capture(environment: string, debug = '', extra: Record<string, string> = {}) {
  const fixture = new URL('./_fixtures/production-logging.ts', import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--frozen',
      '--cached-only',
      '--allow-env',
      fixture.href,
      ...(environment === 'development' ? [] : ['--expect-redacted']),
    ],
    env: {
      DENO_ENV: environment,
      NODE_ENV: '',
      DENO_DEPLOYMENT_ID: '',
      ...extra,
      NETSCRIPT_DEBUG: debug,
      NETSCRIPT_LOG_LEVEL: 'info',
      OTEL_DENO: 'false',
      NO_COLOR: '1',
    },
  }).output();
  const decoder = new TextDecoder();
  const text = decoder.decode(output.stdout) + '\n' + decoder.decode(output.stderr);
  assert(!text.includes('fixture-only-omit-this-text'));
  assertEquals(output.code, 0, text);
  return text.split(/\r?\n/);
}

for (const [name, value] of [['NODE_ENV', 'production'], ['DENO_DEPLOYMENT_ID', 'fixture']]) {
  Deno.test(name + ' alone protects internal failures and selects structured logging', async () => {
    const lines = await capture('', '', { [name]: value });
    const records = lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
    const broken = records.find((r) => r.properties?.procedure === 'broken');
    assertEquals(broken?.properties?.status, 500);
    assertEquals(broken.properties.failureKind, undefined);
  });
}

Deno.test('production emits one safe correlated failure per procedure and keeps denial and external warnings', async () => {
  const records = (await capture('production')).filter((line) => line.startsWith('{')).map((line) =>
    JSON.parse(line)
  );
  assertEquals(records.filter((r) => r.message === 'library warning').length, 1);
  const denials = records.filter((r) => r.message === 'auth decision deny');
  assertEquals(denials.length, 1);
  assertEquals(denials[0].level, 'WARN');
  const standalone = records.filter((r) => r.service === 'standalone');
  assertEquals(standalone.length, 4);
  assertEquals(standalone.map((r) => [r.status, r.level]), [[500, 'error'], [400, 'warn'], [
    500,
    'error',
  ], [409, 'warn']]);
  assertEquals(records.filter((r) => r.service === 'fallback').map((r) => [r.status, r.level]), [[
    409,
    'warn',
  ], [404, 'error']]);
  for (const name of ['direct', 'reversed', 'custom']) {
    assertEquals(records.filter((r) => r.service === name), []);
  }
  assertEquals(standalone.find((r) => r.procedure === 'locked')?.code, 'ORDER_LOCKED');
  assertEquals(standalone.find((r) => r.procedure === 'privateCode')?.code, 'UNKNOWN');
  for (const r of standalone) {
    assertEquals(Object.keys(r).filter((k) => k !== 'issueCount').sort(), [
      'code',
      'level',
      'procedure',
      'service',
      'status',
      'timestamp',
    ]);
  }
  const failures = records.filter((r) => r.message === 'RPC procedure failed');
  assertEquals(failures.length, 24);
  assertEquals(records.length, 32);
  for (
    const [service, procedure, code, status, level] of [
      ['orders', 'missing', 'NOT_FOUND', 404, 'WARN'],
      ['orders', 'broken', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['orders', 'invalid', 'BAD_REQUEST', 400, 'WARN'],
      ['orders', 'plain', 'CONFLICT', 409, 'WARN'],
      ['orders', 'conflict', 'CONFLICT', 409, 'WARN'],
      ['orders', 'reference', 'BAD_REQUEST', 400, 'WARN'],
      ['orders', 'absent', 'NOT_FOUND', 404, 'WARN'],
      ['orders', 'unknown', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['orders', 'v1.health.ready', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['selective', 'missing', 'NOT_FOUND', 404, 'ERROR'],
      ['selective', 'conflict', 'CONFLICT', 409, 'WARN'],
      ['strict', 'conflict', 'CONFLICT', 409, 'ERROR'],
      ['loggerOnly', 'missing', 'NOT_FOUND', 404, 'WARN'],
      ['loggerOnly', 'privateCode', 'UNKNOWN', 500, 'ERROR'],
      ['loggerOnly', 'plain', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['loggerOnly', 'codeOnly', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['loggerOnly', 'locked', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['loggerOnly', 'explicit', 'CONFLICT', 412, 'WARN'],
      ['loggerOnly', 'v1.health.ready', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['direct', 'plain', 'CONFLICT', 409, 'WARN'],
      ['direct', 'v1.health.ready', 'INTERNAL_SERVER_ERROR', 500, 'ERROR'],
      ['reversed', 'missing', 'NOT_FOUND', 404, 'ERROR'],
      ['mapperFirst', 'classified', 'CONFLICT', 409, 'ERROR'],
      ['loggerFirst', 'classified', 'CONFLICT', 409, 'ERROR'],
    ] as const
  ) {
    const record = failures.find((r) =>
      r.properties.service === service && r.properties.procedure === procedure
    );
    assert(record);
    assertEquals(record.level, level);
    const { duration, ...props } = record.properties;
    assert(typeof duration === 'number');
    assertEquals(props, {
      service,
      procedure,
      code,
      status,
      requestId: service + '-' + procedure.replaceAll('.', '-'),
      ...(procedure === 'invalid' ? { issueCount: 1 } : {}),
    });
  }
});

Deno.test('development prints procedure, request ID, status, code and bounded diagnostic context', async () => {
  const lines = await capture('development');
  for (const [p, kind] of [['broken', 'type'], ['unknown', 'database']]) {
    const line = lines.find((line) => line.includes('procedure="' + p + '"')) ?? '';
    for (
      const field of [
        'requestId="orders-' + p + '"',
        'status=500',
        'code="INTERNAL_SERVER_ERROR"',
        'failureKind="' + kind + '"',
      ]
    ) assertStringIncludes(line, field);
  }
  assert(lines.some((line) => line.includes('issueCount=1')));
});

Deno.test('debug keeps health successes quiet and health errors visible in production', async () => {
  const records = (await capture('production', '1')).filter((line) => line.startsWith('{')).map(
    (line) => JSON.parse(line),
  );
  const health = records.filter((record) => record.properties?.procedure?.startsWith('v1.health.'));
  assertEquals(health.length, 3);
  for (const record of health) {
    assertEquals(record.message, 'RPC procedure failed');
    assertEquals(record.properties.procedure, 'v1.health.ready');
  }
  assert(
    records.some((r) =>
      r.message === 'RPC procedure started' && r.properties?.procedure === 'missing'
    ),
  );
});
