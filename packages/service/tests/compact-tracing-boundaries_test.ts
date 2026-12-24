import { assert, assertEquals, assertExists } from '@std/assert';
import { eventIterator, os } from '@orpc/server';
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
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from 'npm:@opentelemetry/sdk-trace@^3.2.0';
import { createService, type ServiceApp } from '../mod.ts';

async function record(run: (finished: () => ReadableSpan[], starts: string[]) => Promise<void>) {
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  const exporter = new InMemorySpanExporter();
  const starts: string[] = [];
  const processor = new SimpleSpanProcessor({ exporter });
  const provider = new TracerProvider({
    spanProcessors: [{
      onStart(s) {
        starts.push(s.name);
      },
      onEnd(s) {
        processor.onEnd(s);
      },
      forceFlush: () => processor.forceFlush(),
      shutdown: () => processor.shutdown(),
    }],
  });
  trace.setGlobalTracerProvider(provider);
  try {
    await run(() => exporter.getFinishedSpans(), starts);
  } finally {
    await provider.shutdown();
    manager.disable();
    context.disable();
    trace.disable();
    propagation.disable();
  }
}

function call(app: ServiceApp, method: string, traceparent?: string, input = 'ok') {
  return app.request('/api/rpc/' + method, {
    method: 'POST',
    headers: {
      'X-NetScript-RPC-Protocol': 'orpc-v2',
      'content-type': 'application/json',
      ...(traceparent && { traceparent }),
    },
    body: JSON.stringify({ json: input }),
  });
}
const leaf = { save: os.input(z.string()).handler(() => true) };
const remote = (id: string) => `00-${id.repeat(32)}-1234567890abcdef-01`;

Deno.test('OTEL_DENO alone grants no ownership of an ambient span to an in-memory request', async () => {
  const previous = Deno.env.get('OTEL_DENO');
  Deno.env.set('OTEL_DENO', 'true');
  try {
    await record(async (finished) => {
      const app = createService(leaf, { name: 'callee' }).withRPC({ traceDetail: 'compact' })
        .build();
      await trace.getTracer('user').startActiveSpan('ambient', async (span) => {
        const parent = span.spanContext();
        try {
          for (
            const header of [undefined, `00-${parent.traceId}-1234567890abcdef-01`, remote('c')]
          ) {
            assertEquals((await call(app, 'save', header)).status, 200);
          }
        } finally {
          span.end();
        }
      });
      const ambient = finished().find((s) => s.name === 'ambient')!;
      const servers = finished().filter((s) => s.kind === SpanKind.SERVER);
      assertEquals(ambient.attributes, {});
      assertEquals(servers.length, 3);
      assertEquals(servers.map((s) => s.parentSpanContext?.spanId), [
        ambient.spanContext().spanId,
        '1234567890abcdef',
        '1234567890abcdef',
      ]);
      assertEquals(servers[2].spanContext().traceId, 'c'.repeat(32));
    });
  } finally {
    if (previous === undefined) Deno.env.delete('OTEL_DENO');
    else Deno.env.set('OTEL_DENO', previous);
  }
});

Deno.test('compact and verbose nested services choose their own request detail concurrently', async () => {
  await record(async (finished) => {
    const compact = createService(leaf, { name: 'inner-c' }).withRPC({ traceDetail: 'compact' })
      .build();
    const verbose = createService(leaf, { name: 'inner-v' }).withRPC().build();
    function outer(inner: ServiceApp, detail: 'compact' | 'verbose') {
      return createService({
        nested: os.handler(async () => {
          const before = trace.getActiveSpan();
          const response = await call(inner, 'save');
          assertEquals(response.status, 200);
          assert(trace.getActiveSpan() === before);
          return true;
        }),
      }, { name: 'outer' }).withRPC({ traceDetail: detail }).build();
    }
    const replies = await Promise.all([
      call(outer(verbose, 'compact'), 'nested', remote('1')),
      call(outer(compact, 'verbose'), 'nested', remote('2')),
      call(outer(compact, 'compact'), 'nested', remote('3')),
      call(verbose, 'save', remote('4')),
    ]);
    assertEquals(replies.map((r) => r.status), [200, 200, 200, 200]);
    const group = (id: string) =>
      finished().filter((s) => s.spanContext().traceId === id.repeat(32));
    assertEquals(group('1').length, group('4').length + 2);
    for (
      const name of [
        'find_procedure',
        'decode_input',
        'middleware.policy',
        'validate_input.0',
        'handler',
      ]
    ) {
      assert(group('1').some((s) => s.name === name), name);
      assert(!group('3').some((s) => s.name === name), name);
    }
    const caller = group('1').find((s) => s.name === 'orpc.nested')!;
    const inner = group('1').find((s) => s.attributes['netscript.http.service'] === 'inner-v')!;
    assertEquals(inner.parentSpanContext?.spanId, caller.spanContext().spanId);
    assertEquals(inner.attributes, group('4').find((s) => s.kind === SpanKind.SERVER)?.attributes);
    assertEquals(group('2').filter((s) => s.name === 'handler').length, 1);
    assertEquals(group('2').filter((s) => s.name === 'orpc.save').length, 1);
    assertEquals(group('3').length, 4);
    assertEquals(group('3').filter((s) => s.kind === SpanKind.SERVER).length, 2);
  });
});

Deno.test('compact iterator work stays under its procedure across pulls, error and cancellation', async () => {
  await record(async (finished, starts) => {
    const calls: string[] = [];
    const released = Promise.withResolvers<void>();
    const app = createService({
      stream: os.input(z.string()).output(eventIterator(z.string())).handler(
        async function* ({ input }) {
          try {
            for (const value of ['first', 'second']) {
              await Promise.resolve();
              trace.getTracer('user').startSpan('yield.' + value).end();
              calls.push(input + ':' + value);
              yield value;
              if (input === 'fail') throw new Error('private iterator error');
            }
            if (input === 'cancel') yield 'third';
          } finally {
            calls.push(input + ':finally');
            if (input === 'cancel') released.resolve();
          }
        },
      ),
    }, { name: 'feed' }).withRPC({ traceDetail: 'compact' }).build();
    createService(leaf, { name: 'other' }).withRPC().build();
    const response = await call(app, 'stream', remote('5'));
    const text = await response.text();
    assert(text.includes('first') && text.indexOf('first') < text.indexOf('second'));
    assertEquals(calls, ['ok:first', 'ok:second', 'ok:finally']);
    assertEquals(starts.filter((s) => s.includes('event_iterator')), []);
    const procedure = finished().find((s) => s.name === 'orpc.stream')!;
    assertExists(procedure);
    for (const item of finished().filter((s) => s.name.startsWith('yield.'))) {
      assertEquals(item.parentSpanContext?.spanId, procedure.spanContext().spanId);
    }
    const failure = await call(app, 'stream', remote('6'), 'fail');
    const failed = await failure.text();
    assert(failed.includes('event: error') || failed.includes('event:error'), failed);
    const error = finished().find((s) =>
      s.name === 'orpc.stream' && s.spanContext().traceId === '6'.repeat(32)
    )!;
    assertEquals(error.status, { code: SpanStatusCode.ERROR });
    assertEquals(error.events, []);
    const cancel = await call(app, 'stream', remote('7'), 'cancel');
    const reader = cancel.body!.getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    await released.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(calls.filter((c) => c === 'cancel:finally').length, 1);
    assertEquals(finished().filter((s) => s.name === 'orpc.stream').length, 3);
    assertEquals(starts.filter((s) => s.includes('event_iterator')), []);
    assertEquals(finished().filter((s) => !s.parentSpanContext).length, 0);
  });
});

Deno.test('delayed stream pulls retain the callee detail under the opposite reader', async () => {
  await record(async (finished) => {
    const feed = {
      events: os.output(eventIterator(z.string())).handler(async function* () {
        yield 'ready';
        await Promise.resolve();
        trace.getTracer('user').startSpan('later').end();
        yield 'done';
      }),
    };
    const compact = createService(feed, { name: 'compact' }).withRPC({ traceDetail: 'compact' })
      .build();
    const verbose = createService(feed, { name: 'verbose' }).withRPC().build();
    function reader(inner: ServiceApp, detail: 'compact' | 'verbose') {
      return createService({
        drain: os.handler(async () => {
          const active = trace.getActiveSpan();
          const response = await call(inner, 'events');
          const text = await response.text();
          assert(text.includes('ready') && text.indexOf('ready') < text.indexOf('done'));
          assert(trace.getActiveSpan() === active);
          return true;
        }),
      }, { name: 'reader' }).withRPC({ traceDetail: detail }).build();
    }
    const replies = await Promise.all([
      call(reader(verbose, 'compact'), 'drain', remote('8')),
      call(reader(compact, 'verbose'), 'drain', remote('9')),
    ]);
    assertEquals(replies.map((r) => r.status), [200, 200]);
    const group = (id: string) =>
      finished().filter((s) => s.spanContext().traceId === id.repeat(32));
    for (const name of ['consume_async_iterator_object_output']) {
      assertEquals(group('8').filter((s) => s.name === name).length, 1, name);
      assertEquals(group('9').filter((s) => s.name === name).length, 0, name);
    }
    const later = group('9').find((s) => s.name === 'later')!;
    const procedure = group('9').find((s) => s.name === 'orpc.events')!;
    assertEquals(later.parentSpanContext?.spanId, procedure.spanContext().spanId);
    assertEquals(finished().filter((s) => !s.parentSpanContext).map((s) => s.name), []);
  });
});
