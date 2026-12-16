import { PrismaClient } from '../../tmp/trace-2941/.generated/client.ts';
import { PrismaPg } from 'npm:@prisma/adapter-pg@^7.10.1';
import {
  disablePrismaTracing,
  enablePrismaTracing,
} from '../../../packages/database/prisma-tracing.ts';
import { context, ROOT_CONTEXT, trace, TraceFlags } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BasicTracerProvider,
  InMemorySpanExporter,
  ParentBasedSampler,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { attach } from './loader.ts';
import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
const manager = new AsyncLocalStorageContextManager().enable();
context.setGlobalContextManager(manager);
const exporter = new InMemorySpanExporter();
const sampleRoots = !Deno.args.includes('--drop-roots');
const provider = new BasicTracerProvider({
  sampler: new ParentBasedSampler({
    root: sampleRoots ? new AlwaysOnSampler() : new AlwaysOffSampler(),
  }),
  spanProcessors: [new SimpleSpanProcessor(exporter)],
});
trace.setGlobalTracerProvider(provider);
const tracer = provider.getTracer('probe');
enablePrismaTracing();
const client = () =>
  new PrismaClient({
    adapter: new PrismaPg({
      host: Deno.env.get('COMMAND_POSTGRES_SOCKET'),
      port: Number(Deno.env.get('PGPORT')),
      database: 'postgres',
      user: 'postgres',
    }),
  });
const a = client(), b = client();
// Supply remote parents so a root sampling policy can vary independently.
function parent(sampled: boolean) {
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: crypto.randomUUID().replaceAll('-', ''),
    spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
    traceFlags: sampled ? TraceFlags.SAMPLED : TraceFlags.NONE,
    isRemote: true,
  });
}
async function load(root: typeof a, sampled = (_i: number) => true) {
  exporter.reset();
  const expected = await Promise.all(
    Array.from(
      { length: 50 },
      (_, i) =>
        tracer.startActiveSpan('HTTP-' + i, {}, parent(sampled(i)), async (span) => {
          try {
            const sql = 'SELECT 1 AS request_' + i;
            const [row] = await root.$transaction([root.$queryRawUnsafe(sql)]);
            assertEquals(row, [{ ['request_' + i]: 1 }]);
            return span.spanContext().traceId;
          } finally {
            span.end();
          }
        }),
    ),
  );
  const spans = exporter.getFinishedSpans();
  const sql = spans.filter((s) => s.name.includes('db_query'));
  assertEquals(sql.length, expected.filter((_, i) => sampled(i)).length);
  return expected.filter((id, i) =>
    sampled(i) && sql.some((s) =>
      s.spanContext().traceId === id &&
      Object.values(s.attributes).includes('SELECT 1 AS request_' + i)
    )
  ).length;
}
async function physicalBatches() {
  const [result] = await b.$queryRawUnsafe<{ calls: number }[]>(
    `SELECT COALESCE(sum(calls),0)::int AS calls FROM pg_stat_statements
      WHERE query LIKE 'SELECT %FROM "public"."project" WHERE % IN (%'`,
  );
  return result.calls;
}
async function batchProbe(flags: boolean[]) {
  const before = await physicalBatches();
  exporter.reset();
  const parents = await Promise.all(
    flags.map((flag, i) =>
      tracer.startActiveSpan('read-' + i, {}, parent(flag), async (span) => {
        try {
          assertEquals(await a.project.findUnique({ where: { id: 'missing-' + i } }), null);
          return span.spanContext();
        } finally {
          span.end();
        }
      })
    ),
  );
  const spans = exporter.getFinishedSpans();
  const sql = spans.filter((s) => s.name.endsWith(':db_query'));
  const batch = spans.find((s) => s.name === 'shared batch');
  assertEquals(await physicalBatches() - before, 1);
  assertEquals(sql.length, sampleRoots ? 1 : 0);
  assertEquals(batch !== undefined, sampleRoots);
  console.log('batch', {
    flags,
    sampleRoots,
    calls: 1,
    exported: sql.length,
    links: batch?.links.length ?? 0,
  });
  if (!sampleRoots) return;
  assertEquals(sql[0].spanContext().traceId, batch?.spanContext().traceId);
  assertEquals(parents.some((p) => p.traceId === sql[0].spanContext().traceId), false);
  assertEquals(
    batch?.links.map(({ context: c }) => [c.traceId, c.traceFlags]).sort(),
    parents.map((p) => [p.traceId, p.traceFlags]).sort(),
  );
}
try {
  assertThrows(() => attach({}), Error, 'Unsupported Prisma 7');
  console.log('baseline', await load(a));
  const dispose = attach(a);
  assertEquals(attach(a), dispose);
  assertEquals(await load(a), 50);
  console.log('client A', 50);
  const detach = attach(b);
  assertEquals(await load(b), 50);
  console.log('client B', 50);
  dispose();
  console.log('disposed', await load(a));
  const restore = attach(a);
  dispose();
  assertEquals(await load(a), 50);
  console.log('reattached', 50);
  for (const parity of [0, 1]) {
    assertEquals(await load(a, (i) => i % 2 === parity), 25);
    console.log('mixed sampled parity', parity, 25);
  }
  assertEquals(await load(a, () => false), 0);
  for (const flags of [[true, true], [true, false], [false, true], [false, false]]) {
    await batchProbe(flags);
  }
  restore();
  detach();
} finally {
  await Promise.all([a.$disconnect(), b.$disconnect()]);
  disablePrismaTracing();
  await provider.shutdown();
  manager.disable();
  context.disable();
  trace.disable();
}
