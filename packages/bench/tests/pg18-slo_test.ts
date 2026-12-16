import { assertEquals, assertRejects } from '@std/assert';
import { checkPg18Slo } from '../src/application/scoring/pg18-slo.ts';

const limits = { blocks: 2, minCapacity: 500, minThroughput: 600, maxP99: 60, screening: true };
const digest = 'a'.repeat(64);
const image = 'sha256:' + digest;

// Synthetic contract fixtures. These rates are deliberately on the budget boundaries.
function fixture(block: number, confirmation = false) {
  const start = Date.UTC(2026, 0, 1, block);
  let cursor = start;
  function step(kind: string, rate: number | null, pass = true) {
    const requests = (rate ?? 600) * 20;
    const op = (n: number) => ({ ok: n, requests: n, networkErrors: 0 });
    const load = {
      mode: rate ? 'open' : 'closed',
      seed: 20261215,
      durationSec: 20,
      targetRps: rate,
      elapsedSec: 20.001,
      peakConnections: 64,
      connectionsOpened: 64,
      connectionCap: rate ? 512 : 64,
      startedUnixMs: cursor,
      endedUnixMs: cursor + 20000,
      ...(rate ? { scheduled: requests, unsent: 0 } : {}),
      requests,
      ok: requests,
      okInWindow: requests,
      networkErrors: 0,
      bad: 0,
      disposableExhausted: false,
      over100Ms: pass ? requests / 100 : requests / 100 + 1,
      generatorCpuPct: 30,
      throughputRps: requests / 20,
      latencyMs: { P99: pass ? 60 : 101 },
      perOperation: {
        list: op(requests * .4),
        detail: op(requests * .3),
        create: op(requests / 10),
        update: op(requests / 10),
        delete: op(requests / 10),
      },
    };
    cursor += 30000;
    const count = requests / 10;
    return {
      kind,
      rate,
      correct: true,
      window: { from: load.startedUnixMs, to: load.endedUnixMs },
      foreign: { loadBusyPct: 32, loadCpuPct: 2 },
      reasons: pass ? [] : ['1.0% of requests over 100 ms'],
      flags: [] as string[],
      verdict: pass ? 'pass' : 'fail',
      connections: { max: 32, samples: 20, longestOver: 0 },
      drainMs: 200,
      infraCpuPct: 20,
      load,
      ledger: {
        created: count,
        deleted: count,
        audited: { created: count, updated: count, deleted: count },
        missing: 0,
        extra: 0,
        duplicates: 0,
        untraced: 0,
        sharedTraces: 0,
        dead: 0,
        pending: 0,
      },
    };
  }
  return {
    schemaVersion: '2.2.0',
    run: 'fixture',
    block,
    startedAt: new Date(start).toISOString(),
    finishedAt: new Date(start + 180000).toISOString(),
    status: 'complete',
    evidence: confirmation ? 'confirmation' : 'screening',
    planSha256: confirmation ? digest : null,
    app: 'fixture',
    mode: 'batteries',
    workload: 'batteries/1.0.0',
    preview: false,
    variant: 'default',
    dataLayer: 'full-orm',
    frameworkVersion: 'fixture',
    vcpu: 1,
    appCpus: '2',
    provenance: {
      revision: 'fixture',
      dirty: false,
      sourceSha256: digest,
      suiteSha256: digest,
      imageId: image,
      loadgenImageId: image,
      infraImages: { db: { id: image }, redis: { id: image }, otel: { id: image } },
      cpu: 'fixture',
      governor: 'performance',
      kernel: 'fixture',
      docker: 'fixture',
      denoHarness: 'fixture',
    },
    profileOrder: ['closed64', 'equal50', 'equal200', 'capacity'],
    warmup: Array.from(
      { length: confirmation ? 12 : 4 },
      () => ({ verdict: 'pass', bad: 0, flags: [] as string[], reasons: [] as string[] }),
    ),
    closed64: step('closed64', null),
    equal50: step('equal50', 50),
    equal200: step('equal200', 200),
    capacity: {
      resolved: true,
      limitedBy: 'app',
      resolution: confirmation ? 1.05 : 1.1,
      capacityRps: 500,
      passingRps: 500,
      failingRps: 525,
      steps: [step('capacity', 500), step('capacity', 525, false)],
    },
  };
}

const raw = (block: number) => JSON.stringify(fixture(block));

Deno.test('PG18 applies all three budgets to every block and preserves a failed block', async () => {
  const receipts = [raw(2), raw(1)];
  const result = await checkPg18Slo(receipts, limits);
  assertEquals(result.passed, true);
  assertEquals(result.blocks.map((b) => b.block), [1, 2]);
  for (const override of [{ minCapacity: 501 }, { minThroughput: 601 }, { maxP99: 59 }]) {
    assertEquals((await checkPg18Slo(receipts, { ...limits, ...override })).passed, false);
  }
  const slower = fixture(2);
  slower.equal200.load.latencyMs.P99 = 61;
  const failed = await checkPg18Slo([raw(1), JSON.stringify(slower)], limits);
  assertEquals(failed.blocks.map((b) => b.passed), [true, false]);
  assertEquals(failed.passed, false);
});

Deno.test('PG18 rejects incomplete, duplicate or inconsistent receipts', async () => {
  await assertRejects(() => checkPg18Slo([raw(1)], limits), Error, 'one receipt');
  await assertRejects(() => checkPg18Slo([raw(1), raw(1)], limits), Error, 'duplicate');
  const invalid: ((r: ReturnType<typeof fixture>) => void)[] = [
    (r) => r.app = 'other',
    (r) => r.provenance.imageId = 'sha256:' + 'b'.repeat(64),
    (r) => r.preview = true,
    (r) => r.equal50.load.unsent = 1,
    (r) => r.closed64.correct = false,
    (r) => r.closed64.load.perOperation.detail.ok--,
    (r) => r.equal200.load.seed++,
    (r) => r.equal200.load.okInWindow--,
    (r) => r.equal200.load.over100Ms++,
    (r) => r.equal200.ledger.audited.updated++,
    (r) => r.equal50.ledger.dead++,
    (r) => r.equal50.ledger.sharedTraces++,
    (r) => r.equal50.drainMs = 15001,
    (r) => r.equal50.connections.max++,
    (r) => r.equal50.flags.push('infra-limited'),
    (r) => r.closed64.load.startedUnixMs = 1,
    (r) => r.profileOrder.reverse(),
    (r) => r.warmup.pop(),
    (r) => r.capacity.resolved = false,
    (r) => r.capacity.steps.reverse().forEach((s) => s.rate = 500),
    (r) => r.capacity.failingRps++,
    (r) => r.capacity.steps[1].load.over100Ms--,
    (r) => r.capacity.limitedBy = 'infra',
  ];
  for (const change of invalid) {
    const trial = fixture(2);
    change(trial);
    await assertRejects(() => checkPg18Slo([raw(1), JSON.stringify(trial)], limits), Error);
  }
});

Deno.test('confirmation requires eight selected receipts with matching content hashes and plan', async () => {
  const receipts = Array.from({ length: 8 }, (_, i) => JSON.stringify(fixture(i + 1, true)));
  const selected = await Promise.all(receipts.map(async (raw, i) => ({
    cell: 'fixture/batteries/1',
    block: i + 1,
    sha256: new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))
      .toHex(),
  })));
  const analysis = { run: 'fixture', complete: true, problems: [], planSha256: digest, selected };
  const options = { ...limits, blocks: 8, screening: false };
  assertEquals((await checkPg18Slo(receipts, options, analysis)).passed, true);
  await assertRejects(
    () => checkPg18Slo(receipts.slice(0, 2), { ...options, blocks: 2 }, analysis),
    Error,
    'eight',
  );
  await assertRejects(() => checkPg18Slo(receipts, options), Error);
  await assertRejects(
    () => checkPg18Slo(receipts, options, { ...analysis, complete: false }),
    Error,
  );
  await assertRejects(
    () => checkPg18Slo(receipts, options, { ...analysis, planSha256: 'b'.repeat(64) }),
    Error,
    'analysis',
  );
  await assertRejects(() => checkPg18Slo(receipts, { ...options, screening: true }), Error, 'tier');
  receipts[0] += ' ';
  await assertRejects(() => checkPg18Slo(receipts, options, analysis), Error, 'selection');
});

Deno.test('PG18 CLI exit codes distinguish a miss from invalid evidence', async () => {
  const dir = await Deno.makeTempDir();
  try {
    const paths = [dir + '/one.json', dir + '/two.json'];
    for (const [i, path] of paths.entries()) await Deno.writeTextFile(path, raw(i + 1));
    for (const [budget, status] of [[60, 0], [59, 1], [60, 2]]) {
      const proc = await new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--cached-only',
          '--frozen',
          '--allow-read',
          '--allow-env',
          new URL('../cli.ts', import.meta.url).href,
          'pg18-slo',
          '--screening',
          '--blocks',
          '2',
          '--min-capacity',
          '500',
          '--min-throughput',
          '600',
          '--max-p99',
          String(budget),
          paths[0],
          status === 2 ? paths[0] : paths[1],
        ],
      }).output();
      assertEquals(proc.code, status, new TextDecoder().decode(proc.stderr));
      if (status !== 2) {
        assertEquals(JSON.parse(new TextDecoder().decode(proc.stdout)).passed, status === 0);
      }
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('PG18 verifies actual load windows, placement, warmup and generator flags', async () => {
  const invalid: ((r: ReturnType<typeof fixture>) => void)[] = [
    (r) => r.appCpus = '6,7,14,15',
    (r) => r.warmup[0].flags.push('load-cores-busy'),
    (r) => r.warmup[0].reasons.push('bad response'),
    (r) => r.closed64.load.peakConnections = 120,
    (r) => r.closed64.load.connectionsOpened = 63,
    (r) => r.closed64.connections.longestOver = 1,
    (r) => r.equal50.foreign.loadBusyPct = 99,
    (r) => r.equal200.foreign.loadCpuPct = 0,
    (r) => r.equal50.window.from++,
    (r) => r.equal50.window.to--,
    (r) => r.equal200.load.elapsedSec = .001,
    (r) => r.equal200.load.elapsedSec = 45,
    (r) => r.equal50.load.endedUnixMs = r.equal50.window.to -= 21,
    (r) => r.closed64.load.endedUnixMs = --r.closed64.window.to,
    (r) => {
      const s = r.equal200;
      s.window.to = s.load.endedUnixMs = s.window.from + 1;
      s.load.elapsedSec = .001;
    },
  ];
  for (const change of invalid) {
    const receipts = [fixture(1), fixture(2)];
    for (const trial of receipts) change(trial);
    await assertRejects(() => checkPg18Slo(receipts.map((t) => JSON.stringify(t)), limits), Error);
  }
  const changed = fixture(2);
  changed.provenance.governor = 'powersave';
  await assertRejects(() => checkPg18Slo([raw(1), JSON.stringify(changed)], limits), Error, 'pins');
  for (const [vcpu, appCpus] of [[1, '2'], [2, '2,3'], [4, '2,3,10,11']] as const) {
    const receipts = [fixture(1), fixture(2)].map((r) => {
      r.vcpu = vcpu;
      r.appCpus = appCpus;
      r.equal50.load.endedUnixMs = r.equal50.window.to -= 20;
      r.equal50.load.elapsedSec = 19.98;
      r.closed64.load.endedUnixMs = r.closed64.window.to += 400;
      r.closed64.load.elapsedSec = 20.41;
      return JSON.stringify(r);
    });
    assertEquals((await checkPg18Slo(receipts, limits)).passed, true);
  }
});

Deno.test('the PG18 operation set is closed while operation metrics remain extensible', async () => {
  const receipts = [fixture(1), fixture(2)];
  for (const trial of receipts) {
    Object.assign(trial.closed64.load.perOperation.create, { latencyMs: { P99: 20 } });
  }
  const texts = () => receipts.map((trial) => JSON.stringify(trial));
  assertEquals((await checkPg18Slo(texts(), limits)).passed, true);
  for (const trial of receipts) {
    Object.assign(trial.closed64.load.perOperation, {
      extra: { requests: 1000, ok: 0, networkErrors: 500 },
    });
  }
  await assertRejects(() => checkPg18Slo(texts(), limits), Error, 'extra');
});
