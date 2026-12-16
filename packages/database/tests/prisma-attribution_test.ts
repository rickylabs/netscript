import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { context, ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { getGlobalTracingHelper } from '@prisma/instrumentation-contract';
import {
  attachPrismaTracing,
  disablePrismaTracing,
  enablePrismaTracing,
} from '../prisma-tracing.ts';

function job(spanId: string, traceFlags = 1) {
  return {
    otelParentCtx: trace.setSpanContext(ROOT_CONTEXT, {
      traceId: 'a'.repeat(32),
      spanId: spanId.repeat(16),
      traceFlags,
    }),
  };
}

class Loader {
  options = {
    batchBy: (_job: ReturnType<typeof job>) => 'lookup',
    singleLoader: (_job: ReturnType<typeof job>) => Promise.resolve(context.active()),
    batchLoader: (jobs: ReturnType<typeof job>[]) =>
      Promise.resolve(jobs.map(() => context.active())),
  };
  async request(value: ReturnType<typeof job>) {
    await Promise.resolve();
    return this.options.singleLoader(value);
  }
}

function client(loader = new Loader()) {
  return { _clientVersion: '7.10.1', _requestHandler: { dataloader: loader } };
}

Deno.test('attachment checks compatibility before mutation and retains later replacements', async () => {
  const loader = new Loader();
  const original = { ...loader.options };
  const target = client(loader);
  enablePrismaTracing();
  try {
    assertThrows(
      () => attachPrismaTracing({ ...target, _clientVersion: '8.0.0' }),
      Error,
      '7.10.1',
    );
    assertThrows(() => attachPrismaTracing({}), Error, 'loader shape');
    Object.defineProperty(loader.options, 'batchLoader', { writable: false });
    assertThrows(() => attachPrismaTracing(target), Error, 'loader shape');
    assertEquals(loader.options, original);
    assert(!Object.hasOwn(loader, 'request'));
    Object.defineProperty(loader.options, 'batchLoader', { writable: true });
    const handle = attachPrismaTracing(target);
    assertThrows(() => attachPrismaTracing(target), Error, 'already attached');
    const replacement = () => Promise.resolve(ROOT_CONTEXT);
    loader.options.singleLoader = replacement;
    await handle.dispose();
    assertStrictEquals(loader.options.singleLoader, replacement);
    assertStrictEquals(loader.options.batchLoader, original.batchLoader);
    assertStrictEquals(loader.request, Loader.prototype.request);
    const again = attachPrismaTracing(target);
    await handle.dispose();
    assertThrows(() => attachPrismaTracing(target), Error, 'already attached');
    await again.dispose();
  } finally {
    disablePrismaTracing();
  }
});

Deno.test('attachment drains enqueue and execution and never splits a transaction', async () => {
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  enablePrismaTracing();
  const loader = new Loader();
  const options = loader.options;
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const original = options.singleLoader = async () => {
    started.resolve();
    await gate.promise;
    return context.active();
  };
  const handle = attachPrismaTracing(client(loader));
  try {
    const a = job('1'), b = job('2');
    const key = options.batchBy(a);
    assertEquals(key, options.batchBy(job('1')));
    assert(key !== options.batchBy(b));
    assert(key !== options.batchBy(job('1', 0)));
    const tx = [a, b].map((value) => ({ ...value, transaction: {} }));
    assertEquals(tx.map((j) => options.batchBy(j)), ['lookup', 'lookup']);
    await assertRejects(() => options.batchLoader(tx), Error, 'multiple trace parents');
    await assertRejects(
      () => options.singleLoader({ ...a, otelParentCtx: undefined! }),
      Error,
      'captured',
    );
    assertEquals(await options.batchLoader([b, b]), [b.otelParentCtx, b.otelParentCtx]);
    const result = loader.request(a);
    const drain = handle.dispose();
    assertStrictEquals(drain, handle.dispose());
    await started.promise;
    assert(options.singleLoader !== original);
    gate.resolve();
    assertStrictEquals(await result, a.otelParentCtx);
    await drain;
    assertStrictEquals(options.singleLoader, original);
  } finally {
    gate.resolve();
    await handle.dispose();
    disablePrismaTracing();
    manager.disable();
    context.disable();
  }
});

Deno.test('compact Prisma creates SQL only, redacts literals and preserves failure and sampling', async () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  trace.setGlobalTracerProvider(provider);
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  try {
    const query = { name: 'db_query', attributes: { 'db.query.text': 'SELECT secret' } };
    for (const traceDetail of [undefined, 'verbose', 'compact'] as const) {
      enablePrismaTracing({ traceDetail });
      const helper = getGlobalTracingHelper()!;
      for (const parent of [job('1'), job('2', 0)]) {
        const reason = new Error('sensitive');
        const error = assertThrows(() =>
          context.with(parent.otelParentCtx, () =>
            helper.runInChildSpan('operation', () => {
              helper.runInChildSpan('serialize', () => {});
              helper.runInChildSpan(query, () => {
                throw reason;
              });
            }))
        );
        assertStrictEquals(error, reason);
      }
      const spans = exporter.getFinishedSpans();
      const sql = spans.find((s) => s.name.endsWith(':db_query'))!;
      assertEquals(sql.status, { code: SpanStatusCode.ERROR });
      assertEquals(spans.length, traceDetail === 'compact' ? 1 : 3);
      if (traceDetail === 'compact') {
        assertEquals(sql.attributes, {});
        assertEquals(sql.events, []);
        assertEquals(sql.parentSpanContext?.spanId, '1'.repeat(16));
      } else {
        assertEquals(sql.attributes['db.query.text'], 'SELECT secret');
      }
      exporter.reset();
    }
  } finally {
    disablePrismaTracing();
    trace.disable();
    context.disable();
    manager.disable();
    await provider.shutdown();
  }
});
