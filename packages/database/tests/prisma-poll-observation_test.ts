import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { context, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { getGlobalTracingHelper, type TracingHelper } from '@prisma/instrumentation-contract';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { disablePrismaTracing, enablePrismaTracing } from '../prisma-tracing.ts';
import type { observeNextDue } from '../src/adapters/prisma-poll-observation.ts';

const sql = 'WITH sensitive AS (SELECT 1) SELECT * FROM sensitive';
const safe = { 'db.system.name': 'postgresql', 'db.operation.name': 'WITH' };
const query = {
  name: 'db_query',
  attributes: {
    'db.query.text': sql,
    'db.system.name': 'postgresql',
    'db.query.parameter.0': 'secret',
  },
};
function parent(id: string, traceFlags = 1) {
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: 'a'.repeat(32),
    spanId: id.repeat(16),
    traceFlags,
  });
}

function setup() {
  const manager = new AsyncLocalStorageContextManager().enable();
  assert(context.setGlobalContextManager(manager));
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  enablePrismaTracing({ traceDetail: 'compact', tracerProvider: provider });
  const helper: TracingHelper & { netscriptObserveNextDue?: typeof observeNextDue } =
    getGlobalTracingHelper()!;
  const observe = helper.netscriptObserveNextDue;
  assert(observe);
  return {
    helper,
    observe,
    spans: () => exporter.getFinishedSpans(),
    async [Symbol.asyncDispose]() {
      disablePrismaTracing();
      context.disable();
      manager.disable();
      await provider.shutdown();
    },
  };
}

Deno.test('only the compact helper offers the private nextDue capability', () => {
  try {
    for (const traceDetail of [undefined, 'verbose'] as const) {
      enablePrismaTracing({ traceDetail });
      assertEquals(Reflect.get(getGlobalTracingHelper()!, 'netscriptObserveNextDue'), undefined);
    }
  } finally {
    disablePrismaTracing();
  }
});

Deno.test('overlapping polls preserve the SQL interval, sibling parent and sampling', async () => {
  await using fixture = setup();
  const { helper, observe, spans } = fixture;
  const delayed = Promise.withResolvers<number>();
  const validated = Promise.withResolvers<void>();
  const queried = Promise.withResolvers<void>();
  const now = () => performance.timeOrigin + performance.now();
  const before = now();
  const nonempty = context.with(parent('1'), () =>
    observe(sql, async () => {
      const value = await helper.runInChildSpan(query, () => delayed.promise);
      queried.resolve();
      await validated.promise;
      return value;
    }));
  const started = now();
  await context.with(parent('2'), () =>
    observe(sql, async (empty) => {
      await helper.runInChildSpan(query, () => Promise.resolve(null));
      helper.runInChildSpan({ ...query, attributes: { 'db.query.text': 'other' } }, () => 1);
      empty();
    }));
  await context.with(
    parent('3', 0),
    () => observe(sql, async () => await helper.runInChildSpan(query, () => Promise.resolve(1))),
  );
  // An identical SQL statement outside the poll scope must also survive.
  context.with(parent('4'), () => helper.runInChildSpan(query, () => 1));
  const resolving = now();
  delayed.resolve(5000);
  await queried.promise;
  const resolved = now();
  assertEquals(spans().map((s) => s.parentSpanContext?.spanId), ['2'.repeat(16), '4'.repeat(16)]);
  validated.resolve();
  assertEquals(await nonempty, 5000);
  assertEquals(spans().length, 3);
  const retained = spans()[2];
  assertEquals(retained.parentSpanContext?.spanId, '1'.repeat(16));
  assertEquals(retained.name, 'prisma:client:db_query');
  assertEquals(retained.kind, SpanKind.CLIENT);
  assertEquals(retained.status.code, SpanStatusCode.UNSET);
  assertEquals(retained.attributes, safe);
  const millis = ([s, ns]: [number, number]) => s * 1000 + ns / 1e6;
  assert(
    millis(retained.startTime) >= before - 0.001 && millis(retained.startTime) <= started + 0.001,
  );
  assert(
    millis(retained.endTime) >= resolving - 0.001 && millis(retained.endTime) <= resolved + 0.001,
  );
});

Deno.test('query failures retain one redacted ERROR and preserve the original exception', async () => {
  await using fixture = setup();
  const { helper, observe, spans } = fixture;
  const reason = new Error('sensitive');
  for (
    const fail of [() => Promise.reject(reason), () => {
      throw reason;
    }]
  ) {
    const error = await assertRejects(() =>
      observe(sql, async () => await helper.runInChildSpan(query, fail))
    );
    assertStrictEquals(error, reason);
  }
  assertEquals(spans().length, 2);
  for (const span of spans()) {
    assertEquals(span.status, { code: SpanStatusCode.ERROR });
    assertEquals(span.attributes, safe);
    assertEquals(span.events, []);
  }
});

Deno.test('rejection after SQL and ambiguous hooks preserve every real statement', async () => {
  await using fixture = setup();
  const { helper, observe, spans } = fixture;
  await assertRejects(() =>
    observe(sql, async (empty) => {
      await helper.runInChildSpan(query, () => Promise.resolve(null));
      empty();
      throw new Error('cancelled');
    })
  );
  await observe(sql, async (empty) => {
    await helper.runInChildSpan(query, () => Promise.resolve(null));
    helper.runInChildSpan(query, () => 1);
    empty();
  });
  await observe(sql, async (empty) => {
    await Promise.resolve();
    empty();
  });
  assertEquals(spans().map((s) => s.status.code), [0, 0, 0]);
});
