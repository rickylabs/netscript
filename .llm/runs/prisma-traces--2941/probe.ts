import { PrismaClient } from '../../tmp/trace-2941/.generated/client.ts';
import { PrismaPg } from 'npm:@prisma/adapter-pg@^7.10.1';
import {
  disablePrismaTracing,
  enablePrismaTracing,
} from '../../../packages/database/prisma-tracing.ts';
import { context, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { attach } from './loader.ts';
import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
const manager = new AsyncLocalStorageContextManager().enable();
context.setGlobalContextManager(manager);
const exporter = new InMemorySpanExporter();
const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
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
async function load(root: typeof a) {
  exporter.reset();
  const expected = await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      tracer.startActiveSpan('HTTP-' + i, async (span) => {
        try {
          const sql = 'SELECT 1 AS request_' + i;
          const [row] = await root.$transaction([root.$queryRawUnsafe(sql)]);
          assertEquals(row, [{ ['request_' + i]: 1 }]);
          return span.spanContext().traceId;
        } finally {
          span.end();
        }
      })),
  );
  const spans = exporter.getFinishedSpans();
  const sql = spans.filter((s) => s.name.includes('db_query'));
  assertEquals(sql.length, 50);
  return expected.filter((id, i) =>
    sql.some((s) =>
      s.spanContext().traceId === id &&
      Object.values(s.attributes).includes('SELECT 1 AS request_' + i)
    )
  ).length;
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
  exporter.reset();
  const parents = await Promise.all(
    [1, 2].map((i) =>
      tracer.startActiveSpan('read-' + i, async (span) => {
        try {
          assertEquals(await a.project.findUnique({ where: { id: 'missing-' + i } }), null);
          return span.spanContext().traceId;
        } finally {
          span.end();
        }
      })
    ),
  );
  const spans = exporter.getFinishedSpans();
  const sql = spans.filter((s) => s.name.endsWith(':db_query'));
  const batch = spans.find((s) => s.name === 'shared batch');
  console.log('batch', sql.length, batch?.links.length, sql.map((s) => s.attributes));
  assertEquals(sql.length, 1);
  assertEquals(sql[0].spanContext().traceId, batch?.spanContext().traceId);
  assertEquals(parents.includes(sql[0].spanContext().traceId), false);
  assertEquals(batch?.links.map((link) => link.context.traceId).sort(), parents.sort());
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
