// Run only against the disposable local PostgreSQL instance in README.md.
import { PrismaClient } from '../../tmp/trace-2941/.generated/client.ts';
import { PrismaPg } from 'npm:@prisma/adapter-pg@^7.10.1';
import {
  attachPrismaTracing,
  disablePrismaTracing,
  enablePrismaTracing,
} from '../../../packages/database/prisma-tracing.ts';
import { context, ROOT_CONTEXT, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BasicTracerProvider,
  InMemorySpanExporter,
  ParentBasedSampler,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { assert, assertEquals, assertRejects, assertStrictEquals } from 'jsr:@std/assert@1';

const socket = Deno.env.get('PRISMA_TRACE_SOCKET');
if (!socket?.startsWith('/')) {
  throw new Error('Set PRISMA_TRACE_SOCKET to the private socket directory');
}
const manager = new AsyncLocalStorageContextManager().enable();
context.setGlobalContextManager(manager);
const exporter = new InMemorySpanExporter();
const drop = Deno.args.includes('--drop-roots');
const provider = new BasicTracerProvider({
  sampler: new ParentBasedSampler({ root: drop ? new AlwaysOffSampler() : new AlwaysOnSampler() }),
  spanProcessors: [new SimpleSpanProcessor(exporter)],
});
trace.setGlobalTracerProvider(provider);
enablePrismaTracing({ traceDetail: 'compact' });
let onDelayedQuery: (() => void) | undefined;
const queries: { sql: string; traceId?: string; spanId?: string }[] = [];
function client() {
  const adapter = new PrismaPg({ host: socket, database: 'postgres', user: 'postgres' });
  const connect = adapter.connect.bind(adapter);
  adapter.connect = async () => {
    const pg = await connect();
    const query = pg.queryRaw.bind(pg);
    pg.queryRaw = (q) => {
      const span = trace.getActiveSpan()?.spanContext();
      queries.push({ sql: q.sql, traceId: span?.traceId, spanId: span?.spanId });
      const result = query(q);
      if (q.sql.includes('pg_sleep')) {
        onDelayedQuery?.();
        return result.finally(() => {
          onDelayedQuery = undefined;
        });
      }
      return result;
    };
    return pg;
  };
  return new PrismaClient({ adapter });
}
const a = client(), b = client();
const tracer = provider.getTracer('http');
function remote(i: number, sampled: boolean, siblings = false) {
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: (siblings ? 1 : i + 1).toString(16).padStart(32, '0'),
    spanId: (i + 1).toString(16).padStart(16, '0'),
    isRemote: true,
    traceFlags: sampled ? 1 : 0,
  });
}

async function burst(db: typeof a, sampled: (i: number) => boolean) {
  exporter.reset();
  queries.length = 0;
  const barrier = Promise.withResolvers<void>();
  let count = 0;
  const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen() {} }, (request) => {
    const i = Number(new URL(request.url).pathname.slice(1));
    return tracer.startActiveSpan('request', {}, remote(i, sampled(i)), async (span) => {
      try {
        if (++count === 50) barrier.resolve();
        await barrier.promise;
        const [rows] = await db.$transaction([db.$queryRawUnsafe('SELECT 1 AS request_' + i)]);
        assertEquals(rows, [{ ['request_' + i]: 1 }]);
        return Response.json(span.spanContext());
      } finally {
        span.end();
      }
    });
  });
  try {
    const expected = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
      const response = await fetch('http://127.0.0.1:' + server.addr.port + '/' + i, {
        signal: AbortSignal.timeout(10000),
      });
      assertEquals(response.status, 200);
      return await response.json() as { spanId: string; traceId: string };
    }));
    const spans = exporter.getFinishedSpans().filter((s) => s.name === 'prisma:client:db_query');
    assertEquals(queries.length, 50);
    assertEquals(spans.length, expected.filter((_, i) => sampled(i)).length);
    return expected.filter((p, i) => {
      const q = queries.find((q) => q.sql === 'SELECT 1 AS request_' + i);
      return sampled(i) && p.traceId === q?.traceId &&
        spans.some((s) =>
          s.spanContext().traceId === p.traceId && s.parentSpanContext?.spanId === p.spanId &&
          q.spanId === s.spanContext().spanId
        );
    }).length;
  } finally {
    barrier.resolve();
    await server.shutdown();
  }
}

try {
  await a.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, version INT DEFAULT 0, name TEXT UNIQUE)',
  );
  const all = () => true;
  console.log('drop roots', drop, 'before', await burst(a, all));
  const handle = attachPrismaTracing(a);
  const other = attachPrismaTracing(b);
  assertEquals(await burst(a, all), 50);
  for (const parity of [0, 1]) {
    assertEquals(await burst(b, (i) => i % 2 === parity), 25);
  }
  assertEquals(await burst(a, () => false), 0);
  console.log('A 50/50, B both mixed orders 25/25, unsampled 0/50');
  for (const flags of [[true, true], [true, false], [false, true], [false, false]]) {
    exporter.reset();
    queries.length = 0;
    const rows = await Promise.all(
      flags.map((f, i) =>
        context.with(
          remote(i, f, true),
          async () => await a.project.findUnique({ where: { id: 'missing-' + i } }),
        )
      ),
    );
    assertEquals(rows, [null, null]);
    assertEquals(queries.length, 2);
    const parents = exporter.getFinishedSpans().map((s) => s.parentSpanContext?.spanId).sort();
    assertEquals(parents, flags.flatMap((f, i) => f ? [(i + 1).toString().padStart(16, '0')] : []));
  }
  queries.length = 0;
  await context.with(remote(1, true), async () => {
    await Promise.all(['a', 'b'].map((id) => a.project.findUnique({ where: { id } })));
  });
  assertEquals(queries.length, 1);
  assert(queries[0].sql.includes(' IN '));
  console.log('same parent 1 statement, siblings 2 statements across all sampling orders');
  exporter.reset();
  await context.with(remote(1, true), async () => {
    await assertRejects(async () => await a.$queryRawUnsafe('SELECT 1/0'));
  });
  assertEquals(exporter.getFinishedSpans().map((s) => [s.status, s.attributes, s.events]), [[
    { code: 2 },
    {},
    [],
  ]]);
  const pair = await context.with(remote(1, true), async () =>
    await a.$transaction([
      a.$queryRawUnsafe('SELECT 1 AS first'),
      a.$queryRawUnsafe('SELECT 2 AS second'),
    ]));
  assertEquals(pair, [[{ first: 1 }], [{ second: 2 }]]);
  queries.length = 0;
  const entered = Promise.withResolvers<void>();
  onDelayedQuery = entered.resolve;
  const delayed = (async () => await a.$queryRawUnsafe('SELECT 1 AS done FROM pg_sleep(0.03)'))();
  await Promise.race([
    entered.promise,
    delayed.then(() => {
      throw new Error('No SQL driver call');
    }),
  ]);
  const drain = handle.dispose();
  assertStrictEquals(drain, handle.dispose());
  await drain;
  assertEquals(onDelayedQuery, undefined);
  assertEquals(await delayed, [{ done: 1 }]);
  const again = attachPrismaTracing(a);
  await handle.dispose();
  assertEquals(await burst(a, all), 50);
  console.log('redacted ERROR, delayed disposal, reattachment 50/50');
  await Promise.all([again.dispose(), other.dispose()]);
} finally {
  await Promise.all([a.$disconnect(), b.$disconnect()]);
  disablePrismaTracing();
  await provider.shutdown();
  manager.disable();
  context.disable();
  trace.disable();
}
