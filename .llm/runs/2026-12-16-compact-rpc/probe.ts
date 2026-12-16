import { assert, assertEquals } from 'jsr:@std/assert@1';

interface Exported {
  traceId: string;
  spanId: string;
  parentSpanId: string;
  name: string;
  kind: number;
  status: { code: number };
}
interface Batch {
  resourceSpans: { scopeSpans: { scope: { name: string }; spans: Exported[] }[] }[];
}

async function run(entry: string, compact: boolean, nested = false) {
  const spans: Exported[] = [];
  const counts: Record<string, number> = {};
  const collector = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, async (r) => {
    if (r.url.endsWith('/v1/traces')) {
      const batch: Batch = await r.json();
      for (const resource of batch.resourceSpans) {
        for (const { scope, spans: group } of resource.scopeSpans) {
          spans.push(...group);
          counts[scope.name] = (counts[scope.name] ?? 0) + group.length;
        }
      }
    } else {
      await r.arrayBuffer();
    }
    return Response.json({});
  });
  try {
    const endpoint = 'http://127.0.0.1:' + collector.addr.port;
    const result = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '-A',
        '--frozen',
        entry,
        ...(compact ? ['--compact'] : []),
        ...(nested ? ['--nested'] : []),
      ],
      clearEnv: true,
      env: {
        HOME: Deno.env.get('HOME')!,
        ...(Deno.env.get('DENO_DIR') && { DENO_DIR: Deno.env.get('DENO_DIR')! }),
        OTEL_DENO: 'true',
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
        OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
        OTEL_TRACES_SAMPLER: 'parentbased_always_on',
      },
    }).output();
    assertEquals(result.code, 0, new TextDecoder().decode(result.stderr).slice(-900));
  } finally {
    await collector.shutdown();
  }
  const group = (id: string) => spans.filter((s) => s.traceId === id.repeat(32));
  assertEquals(group('3').length, 0);
  assertEquals(spans.length, group('1').length + group('2').length);
  for (const id of ['1', '2']) {
    const exported = group(id);
    if (compact) {
      assertEquals(exported.length, nested ? 7 : 3);
      const server = exported.find((s) => s.kind === 2 && s.parentSpanId === '1111111111111111')!;
      const procedure = exported.find((s) => s.name === 'orpc.save')!;
      const command = exported.find((s) => s.name === 'command')!;
      if (nested) {
        const children = exported.filter((s) => s.kind === 2 && s !== server);
        assertEquals(children.length, 2);
        assertEquals(
          children.map((s) => s.parentSpanId).sort(),
          [procedure.spanId, 'bbbbbbbbbbbbbbbb'].sort(),
        );
        assert(!JSON.stringify(procedure).includes('callee'));
        for (const child of children) {
          assert(exported.some((s) => s.name === 'orpc.child' && s.parentSpanId === child.spanId));
        }
      }
      assertEquals(server.parentSpanId, '1111111111111111');
      assertEquals(procedure.parentSpanId, server.spanId);
      assertEquals(command.parentSpanId, procedure.spanId);
      assertEquals(server.status.code, id === '2' ? 2 : 0);
      assertEquals(procedure.status.code, id === '2' ? 2 : 0);
      assert(!JSON.stringify(exported).includes('private exception'));
    } else {
      assert(exported.some((s) => s.name === 'handler'));
    }
  }
  console.log({
    entry,
    compact,
    nested,
    success: group('1').length,
    failure: group('2').length,
    unsampled: 0,
    counts,
  });
}
for (const entry of Deno.args) {
  await run(entry, false);
  await run(entry, true);
  await run(entry, true, true);
}
