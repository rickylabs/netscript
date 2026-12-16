// Run only on a disposable command-store fixture. This is not a production adapter.
import { PrismaClient } from '../../tmp/trace-2941/.generated/client.ts';
import { transactionClient } from '../../tmp/trace-2941/command-store.ts';
import { PrismaPg } from 'npm:@prisma/adapter-pg@^7.10.1';
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { cpuUsage } from 'node:process';
import { getHeapStatistics } from 'node:v8';
import { context, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import {
  disablePrismaTracing,
  enablePrismaTracing,
} from '../../../packages/database/prisma-tracing.ts';
import { createPostgresCommandOutboxRelayStore } from '../../../packages/database/commands-postgres.ts';
import type { ClaimedCommandOutboxRow } from '../../../packages/database/commands.ts';

const mode = Deno.args[0];
assert(['full', 'sql', 'off'].includes(mode));
const host = Deno.env.get('COMMAND_POSTGRES_SOCKET');
const port = Number(Deno.env.get('PGPORT'));
assert(host && port && Deno.env.get('DISPOSABLE_COMMAND_FIXTURE') === '1');
const manager = new AsyncLocalStorageContextManager().enable();
context.setGlobalContextManager(manager);
const exporter = new InMemorySpanExporter();
const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
trace.setGlobalTracerProvider(provider);
if (mode !== 'off') {
  enablePrismaTracing({ ignoreSpanTypes: mode === 'sql' ? [/^(?!.*:db_query$)/] : [] });
}
const db = new PrismaClient({
  adapter: new PrismaPg({ host, port, user: 'postgres', database: 'postgres', max: 1 }),
});
const root = transactionClient(db);
const store = createPostgresCommandOutboxRelayStore(root, { transactionTimeoutMs: 5000 });
const id = crypto.randomUUID();
function claim(leaseMs = 30000) {
  return store.claim({ limit: 64, leaseMs, now: new Date(), claimToken: crypto.randomUUID() });
}
async function seed(count: number) {
  await db.$executeRawUnsafe(
    `INSERT INTO netscript_command_outbox
(id, execution_id, command_name, command_version, destination, topic, payload_json, dedupe_key, correlation_id, available_at)
SELECT $1 || '-' || i, $2, 'save', 1, 'worker', 'job', '{}', $1 || '-' || i, $2, now() - interval '1 minute'
FROM generate_series(1, $3::int) AS i`,
    crypto.randomUUID(),
    id,
    count,
  );
}
async function counts() {
  const [result] = await db.$queryRawUnsafe<{ calls: number; commits: number }[]>(`
    SELECT coalesce(sum(calls),0)::int calls, coalesce(sum(calls) FILTER (WHERE query='COMMIT'),0)::int commits
    FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND userid=(SELECT usesysid FROM pg_user WHERE usename=current_user) AND query NOT LIKE '%pg_stat_statements%'`);
  return result;
}
async function measure(test: string, work: () => Promise<void>) {
  const initial = await counts();
  exporter.reset();
  const mem = getHeapStatistics().total_allocated_bytes;
  const start = performance.now();
  const cpu = cpuUsage();
  await work();
  const elapsed = cpuUsage(cpu);
  const ms = performance.now() - start;
  const bytes = getHeapStatistics().total_allocated_bytes - mem;
  const spans = exporter.getFinishedSpans().slice();
  const byName: Record<string, number> = {};
  for (const span of spans) byName[span.name] = (byName[span.name] ?? 0) + 1;
  const end = await counts();
  const transactions = test === 'single64'
    ? 64
    : test === 'group64'
    ? 1
    : test === 'idle20'
    ? 20
    : 0;
  assertEquals(end.commits - initial.commits, transactions);
  assertEquals(end.calls - initial.calls, transactions ? 4 * transactions : 20);
  assertEquals(spans.length, Object.values(byName).reduce((a, b) => a + b, 0));
  if (mode === 'off') assertEquals(spans.length, 0);
  else assertEquals(byName['prisma:client:db_query'], transactions ? 2 * transactions : 20);
  console.log(
    JSON.stringify({
      mode,
      test,
      ms,
      cpuUs: elapsed.user + elapsed.system,
      bytes,
      calls: end.calls - initial.calls,
      commits: end.commits - initial.commits,
      spans: spans.length,
      byName,
    }),
  );
}
// Trial only. One row per unique id, checked token, paired acknowledgement and
// fence evaluated after acquiring the row lock. No scheduling or external sink.
async function batch(rows: readonly ClaimedCommandOutboxRow[], acceptedAt = new Date()) {
  assert(
    rows.length > 0 && rows.length <= 64 && new Set(rows.map((r) => r.id)).size === rows.length,
  );
  const input = JSON.stringify(
    rows.map(({ id, claimToken }) => ({ id, token: claimToken, ack: 'ack-' + id })),
  );
  const result = await root.$transaction((tx) =>
    tx.$queryRawUnsafe<{ id: string }[]>(
      `
WITH locked AS MATERIALIZED (
 SELECT m.id, m.claim_until, i.ack
 FROM jsonb_to_recordset($1::jsonb) AS i(id text, token text, ack text)
 JOIN netscript_command_outbox AS m ON m.id=i.id AND m.claim_token=i.token
 WHERE m.published_at IS NULL AND m.terminal_at IS NULL
 ORDER BY m.id FOR UPDATE OF m
)
UPDATE netscript_command_outbox AS m SET published_at=$2, accepted_at=$2,
 acceptance_identity=locked.ack, claim_token=NULL, claim_until=NULL
FROM locked WHERE m.id=locked.id AND locked.claim_until > $2 AND locked.claim_until > clock_timestamp()
RETURNING m.id`,
      input,
      acceptedAt,
    ), { timeout: 5000, isolationLevel: 'ReadCommitted' });
  return result.map((r) => r.id).sort();
}
async function verify(count: number) {
  const [record] = await db.$queryRawUnsafe<{ n: number }[]>(
    `SELECT count(*)::int n FROM netscript_command_outbox
WHERE execution_id=$1 AND published_at=accepted_at AND acceptance_identity='ack-'||id
 AND claim_token IS NULL AND claim_until IS NULL`,
    id,
  );
  assertEquals(record.n, count);
}
try {
  assertEquals(await db.netScriptCommandOutbox.count(), 0);
  assertEquals(await claim(), []);
  await measure('idle20', async () => {
    for (let i = 0; i < 20; i++) assertEquals(await claim(), []);
  });
  await measure('preflight20', async () => {
    for (let i = 0; i < 20; i++) {
      const [row] = await db.$queryRawUnsafe<{ due: boolean }[]>(
        `SELECT EXISTS(SELECT 1 FROM netscript_command_outbox
WHERE published_at IS NULL AND terminal_at IS NULL AND available_at<=now()
 AND (claim_until IS NULL OR claim_until<=now())) AS due`,
      );
      assertEquals(row.due, false);
    }
  });
  for (const grouped of [false, true]) {
    await seed(64);
    const rows = await claim();
    assertEquals(rows.length, 64);
    const now = new Date();
    await measure(grouped ? 'group64' : 'single64', async () => {
      if (grouped) {
        assertEquals(await batch(rows, now), rows.map((r) => r.id).sort());
      } else {
        for (const row of rows) {
          assert(
            await store.markPublished({
              id: row.id,
              claimToken: row.claimToken,
              publishedAt: now,
              acceptance: { identity: 'ack-' + row.id, acceptedAt: now },
            }),
          );
        }
      }
    });
    await verify(grouped ? 128 : 64);
  }
  await seed(2);
  const abandoned = await claim(50);
  assertEquals(abandoned.length, 2);
  const beforeExpiry = new Date(abandoned[0].claimUntil.getTime() - 1);
  await new Promise((r) => setTimeout(r, 80));
  assertEquals(await batch(abandoned, beforeExpiry), []);
  const recovered = await claim();
  assertEquals(
    recovered.map((r) => [r.id, r.dedupeKey]).sort(),
    abandoned.map((r) => [r.id, r.dedupeKey]).sort(),
  );
  assert(recovered.every((r) => r.attemptCount === 2));
  assertEquals(await batch([abandoned.find((r) => r.id === recovered[0].id)!, recovered[1]]), [
    recovered[1].id,
  ]);
  assertEquals(await batch(recovered), [recovered[0].id]);
  assertEquals(await batch(recovered), []);
  await verify(130);
  exporter.reset();
  await assertRejects(() => db.$queryRawUnsafe('SELECT 1/0'));
  console.log(
    JSON.stringify({
      mode,
      test: 'division-by-zero',
      codes: exporter.getFinishedSpans().map((s) => [s.name, s.status.code]),
    }),
  );
} finally {
  await db.netScriptCommandOutbox.deleteMany({ where: { executionId: id } });
  await db.$disconnect();
  disablePrismaTracing();
  await provider.shutdown();
  manager.disable();
  context.disable();
  trace.disable();
}
