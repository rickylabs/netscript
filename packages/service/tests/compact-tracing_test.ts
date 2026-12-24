import { routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertThrows } from '@std/assert';
import { os } from '@orpc/server';
import { z } from 'zod';
import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from 'npm:@opentelemetry/api@^1.10.0';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
import { W3CTraceContextPropagator } from 'npm:@opentelemetry/core@^3.2.0';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from 'npm:@opentelemetry/sdk-trace@^3.2.0';
import { createService } from '../mod.ts';

const router = {
  save: os.meta(routeMeta({ method: 'POST', path: '/items' })).input(
    z.object({ value: z.string() }),
  ).handler(
    async ({ input }) => {
      await Promise.resolve();
      if (input.value === 'fail') throw new Error('secret exception');
      const child = trace.getTracer('app').startSpan('command');
      child.end();
      return { ok: true };
    },
  ),
};

function build(traceDetail?: 'compact' | 'verbose') {
  return createService(router, { name: 'store' }).withRPC({ traceDetail }).build();
}

function post(
  app: ReturnType<typeof build>,
  id: string,
  rpc: boolean,
  value: unknown,
  sampled = true,
) {
  const input = { value };
  return app.request((rpc ? '/api/rpc/save' : '/api/items') + '?token=secret', {
    method: 'POST',
    headers: {
      ...(rpc ? { 'X-NetScript-RPC-Protocol': 'orpc-v2' } : {}),
      'content-type': 'application/json',
      traceparent: `00-${id.repeat(32)}-1111111111111111-${sampled ? '01' : '00'}`,
    },
    body: JSON.stringify(rpc ? { json: input } : input),
  });
}

Deno.test('compact RPC and OpenAPI keep HTTP → procedure → command across late registration and mixed modes', async () => {
  assertThrows(() => build('invalid' as 'compact'), TypeError, 'traceDetail');
  const compact = build('compact');
  assertEquals((await post(compact, '1', true, 'secret')).status, 200);
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  const exporter = new InMemorySpanExporter();
  const started: string[] = [];
  const processor = new SimpleSpanProcessor({ exporter });
  const provider = new TracerProvider({
    spanProcessors: [{
      onStart(span) {
        started.push(span.name);
      },
      onEnd(span) {
        processor.onEnd(span);
      },
      shutdown: () => processor.shutdown(),
      forceFlush: () => processor.forceFlush(),
    }],
  });
  trace.setGlobalTracerProvider(provider);
  try {
    assertEquals((await post(compact, '2', false, 'secret')).status, 200);
    assertEquals(started.length, 3);
    const verbose = build('verbose');
    const omitted = build();
    const second = build('compact');
    const responses = await Promise.all([
      post(compact, '3', true, 'secret'),
      post(verbose, '4', true, 'secret'),
      post(omitted, '5', false, 'secret'),
      post(second, '6', false, 'secret'),
      post(compact, '7', true, 'fail'),
      post(compact, '8', false, 42),
      post(compact, '9', true, 'secret', false),
    ]);
    assertEquals(responses.map((r) => r.status), [200, 200, 200, 200, 500, 400, 200]);
    const spans = exporter.getFinishedSpans();
    const byId = (id: string) => spans.filter((s) => s.spanContext().traceId === id.repeat(32));
    for (const id of ['2', '3', '6', '7', '8']) {
      const group = byId(id);
      const failure = id === '7' || id === '8';
      assertEquals(group.length, failure ? 2 : 3);
      const server = group.find((s) => s.kind === SpanKind.SERVER)!;
      const procedure = group.find((s) => s.name === 'orpc.save')!;
      assertEquals(server.parentSpanContext?.spanId, '1111111111111111');
      assertEquals(procedure.parentSpanContext?.spanId, server.spanContext().spanId);
      assertEquals(procedure.attributes['rpc.method'], 'save');
      for (const span of group) {
        assert(
          !JSON.stringify([span.attributes, span.events, span.status, span.name]).includes(
            'secret',
          ),
        );
        if (id === '8' && span === server) {
          assertEquals(span.status.code, SpanStatusCode.UNSET);
        } else if (failure) assertEquals(span.status.code, SpanStatusCode.ERROR);
      }
      if (!failure) {
        const command = group.find((s) => s.name === 'command')!;
        assertEquals(command.parentSpanContext?.spanId, procedure.spanContext().spanId);
      }
    }
    for (const id of ['4', '5']) {
      const names = byId(id).map((s) => s.name);
      for (const step of ['find_procedure', 'decode_input', 'validate_input.0', 'handler']) {
        assert(names.includes(step), step);
      }
      assertEquals(names.filter((name) => name.startsWith('middleware.')), ['middleware.policy']);
      const policy = byId(id).find((s) => s.name === 'middleware.policy');
      const call = byId(id).find((s) => s.name === 'call_procedure');
      assertEquals(policy?.parentSpanContext?.spanId, call?.spanContext().spanId);
    }
    assertEquals(byId('9'), []);
    assertEquals(spans.length, started.length);
    assertEquals(spans.filter((s) => !s.parentSpanContext), []);
  } finally {
    await provider.shutdown();
    manager.disable();
    context.disable();
    trace.disable();
    propagation.disable();
  }
});

Deno.test('the pipeline keeps the name of its span in a minified service', async () => {
  const fixture = new URL('./_fixtures/pipeline-name.ts', import.meta.url).href;
  const directory = await Deno.makeTempDir();
  const output = `${directory}/service.js`;
  async function run(...args: string[]): Promise<string> {
    const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), { args }).output();
    assertEquals(code, 0, new TextDecoder().decode(stderr));
    return new TextDecoder().decode(stdout);
  }
  try {
    await run('bundle', '--frozen', '--minify', '--platform=deno', `--output=${output}`, fixture);
    assertEquals(JSON.parse(await run('run', '--allow-all', '--no-lock', output)), ['policy']);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});
