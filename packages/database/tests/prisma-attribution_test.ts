import { assert, assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { type Attributes, context, ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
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

Deno.test('single dispatch preserves operation scope and survives disable and re-enable', async () => {
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  enablePrismaTracing();
  const loader = new Loader();
  const handle = attachPrismaTracing(client(loader));
  try {
    const caller = job('1');
    const child = job('2').otelParentCtx;
    const operation = { ...caller, otelChildCtx: child };
    assertEquals(loader.options.batchBy(caller), loader.options.batchBy(operation));
    assertStrictEquals(await loader.request(operation), child);
    disablePrismaTracing();
    assertStrictEquals(await loader.request({ otelParentCtx: undefined! }), ROOT_CONTEXT);
    enablePrismaTracing({ traceDetail: 'compact' });
    assertStrictEquals(await loader.request(caller), caller.otelParentCtx);
  } finally {
    await handle.dispose();
    disablePrismaTracing();
    manager.disable();
    context.disable();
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
    const mixed = await context.with(a.otelParentCtx, () => options.batchLoader(tx));
    assertEquals(mixed, [ROOT_CONTEXT, ROOT_CONTEXT]);
    assertStrictEquals(mixed[0], ROOT_CONTEXT);
    assertStrictEquals(mixed[1], ROOT_CONTEXT);
    const off = { ...a, otelParentCtx: undefined! };
    assert(key !== options.batchBy(off));
    disablePrismaTracing();
    assertEquals(await options.batchLoader([off, off]), [ROOT_CONTEXT, ROOT_CONTEXT]);
    enablePrismaTracing();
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
    const query = {
      name: 'db_query',
      attributes: { 'db.query.text': 'SELECT secret', 'db.system.name': 'postgresql' },
    };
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
        assertEquals(sql.attributes, {
          'db.system.name': 'postgresql',
          'db.operation.name': 'SELECT',
        });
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

Deno.test('compact SQL uses only a proven PostgreSQL system and bounded leading keyword', async () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  const pg = { 'db.system.name': 'postgresql' };
  const systemAnd = (keyword: string) => ({ ...pg, 'db.operation.name': keyword });
  try {
    enablePrismaTracing({ traceDetail: 'compact', tracerProvider: provider });
    const helper = getGlobalTracingHelper()!;
    const inputs: [Attributes, Record<string, string>][] = [
      ...['SELECT', 'INSERT', 'DELETE', 'UPDATE', 'WITH', 'SET', 'BEGIN', 'COMMIT', 'ROLLBACK']
        .map((op): [Attributes, Record<string, string>] => [
          { ...pg, 'db.query.text': ' \n' + op.toLowerCase() + ' secret' },
          systemAnd(op),
        ]),
      [{ ...pg, 'db.query.text': 'client_secret(value)' }, pg],
      [{ ...pg, 'db.query.text': 'SELECT$secret' }, pg],
      [{ ...pg, 'db.query.text': 'SELECTé' }, pg],
      [{ ...pg, 'db.query.text': '/* secret */ SELECT 1' }, pg],
      [{ ...pg, 'db.query.text': ['SELECT secret'] }, pg],
      [{ ...pg }, pg],
      [{
        ...pg,
        get 'db.query.text'(): string {
          throw new Error('sensitive');
        },
      }, pg],
      [{ 'db.system.name': 'mysql', 'db.query.text': 'SELECT secret' }, {}],
      [{ 'db.system.name': 'postgresql-secret', 'db.query.text': 'SELECT 1' }, {}],
      [{ 'db.system.name': ['postgresql'], 'db.query.text': 'SELECT 1' }, {}],
      [{ 'db.system': 'postgresql', 'db.query.text': 'SELECT 1' }, {}],
      [Object.create(pg), {}],
    ];
    for (const [input, expected] of inputs) {
      const attributes = Object.assign(input, {
        'db.operation.name': 'secret',
        'db.query.parameter.0': 'secret',
        'db.statement': 'secret',
      });
      for (const active of [true, false]) {
        const query = { name: 'db_query', active, attributes };
        assertEquals(helper.runInChildSpan(query, () => 7), 7);
      }
      helper.dispatchEngineSpans(
        [{
          id: '1',
          parentId: null,
          name: 'prisma:engine:db_query',
          kind: 'client',
          startTime: [1, 0],
          endTime: [2, 0],
          attributes,
        }],
        [],
        () => {},
      );
      assertEquals(exporter.getFinishedSpans().map((s) => s.attributes), [
        expected,
        expected,
        expected,
      ]);
      exporter.reset();
    }
  } finally {
    disablePrismaTracing();
    await provider.shutdown();
  }
});
