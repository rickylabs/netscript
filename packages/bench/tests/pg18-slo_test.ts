import { assertEquals, assertRejects } from '@std/assert';
import { checkPg18Slo, describePg18Receipt } from '../src/application/scoring/pg18-slo.ts';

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
      () => ({
        rps: 625,
        p99Ms: 20,
        verdict: 'pass',
        bad: 0,
        flags: [] as string[],
        reasons: [] as string[],
      }),
    ),
    warmupDriftPct: 0,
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
  // The harness selected a replacement for block 1 after block 8.
  const receipts = Array.from(
    { length: 8 },
    (_, i) => JSON.stringify({ ...fixture(i === 0 ? 9 : i + 1, true), block: i + 1 }),
  );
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
    const cases = [
      [60, 0, 'clean'],
      [59, 1, 'budget'],
      [60, 1, 'app'],
      [60, 2, 'generator'],
      [60, 2, 'duplicate'],
    ] as const;
    for (const [budget, status, mode] of cases) {
      const trial = fixture(2);
      if (mode === 'app') failWrites(trial.equal50);
      if (mode === 'generator') {
        trial.status = 'partially-invalid';
        trial.equal200.verdict = 'invalid';
        trial.equal200.reasons = ['generator at 99%'];
        trial.equal200.load.generatorCpuPct = 99;
        trial.equal200.foreign.loadCpuPct = 0;
        trial.closed64.flags.push('restarted-before-step');
      }
      await Deno.writeTextFile(paths[1], JSON.stringify(trial));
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
          mode === 'duplicate' ? paths[0] : paths[1],
        ],
      }).output();
      assertEquals(proc.code, status, new TextDecoder().decode(proc.stderr));
      if (status !== 2) {
        const report = JSON.parse(new TextDecoder().decode(proc.stdout));
        assertEquals(report.passed, status === 0);
        if (mode === 'app') {
          assertEquals(report.blocks[1].reasons.some((s: string) => s.includes('equal50')), true);
        }
      } else {
        const report = JSON.parse(new TextDecoder().decode(proc.stderr));
        assertEquals(report.receipts[1].provenance.sourceSha256, digest);
        assertEquals(report.receipts[1].warmupDriftPct, 0);
        if (mode === 'generator') {
          assertEquals(
            report.receipts[1].caveats.includes('closed64: restarted-before-step'),
            true,
          );
          assertEquals(report.diagnostic.includes('generator'), true);
        }
      }
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('PG18 verifies actual load windows, placement, warmup and generator flags', async () => {
  const invalid: ((r: ReturnType<typeof fixture>) => void)[] = [
    (r) => r.appCpus = '6,7,14,15',
    (r) => r.warmup[0].flags.push('unknown'),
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

type Step = ReturnType<typeof fixture>['equal50'];
function failWrites(step: Step) {
  step.ledger.missing = 1;
  step.correct = false;
  step.verdict = 'fail';
  step.reasons.push('writes do not reconcile: missing 1');
}

// One request was never sent. Of two failed writes, one timed out and
// committed. A timeout widens the allowed ledger interval by exactly one.
function overloaded(step: Step) {
  const { load, ledger } = step;
  step.correct = false;
  step.verdict = 'fail';
  step.drainMs = 15100;
  load.unsent = 1;
  load.requests--;
  load.perOperation.list.requests--;
  load.perOperation.list.ok--;
  load.bad = 2;
  load.ok -= 3;
  load.okInWindow = load.ok;
  load.throughputRps = load.ok / 20;
  load.perOperation.create.ok -= 2;
  load.networkErrors = load.perOperation.create.networkErrors = 1;
  ledger.created = --ledger.audited.created;
  load.elapsedSec = 22.5;
  load.endedUnixMs = step.window.to = load.startedUnixMs + 22400;
  load.over100Ms = 1;
  step.reasons = [
    'the queue took 15100 ms',
    '2 bad responses {"synthetic-private-sample":1,"net:timeout":1}',
    '1 requests never sent',
  ];
}

Deno.test('an overloaded upper bound is a real observation, not a failed fixed profile', async () => {
  const trial = fixture(2);
  overloaded(trial.capacity.steps[1]);
  const report = await checkPg18Slo([raw(1), JSON.stringify(trial)], limits);
  assertEquals(report.passed, true);
  const block = report.blocks[1];
  assertEquals(block.reasons, []);
  assertEquals(block.probes[1].correct, false);
  assertEquals(block.probes[1].reasons.length, 3);
  assertEquals(block.probes[1].reasons[1].includes('network errors'), true);
  assertEquals(JSON.stringify(report).includes('synthetic-private-sample'), false);
  const bad = trial.capacity.steps[1];
  bad.ledger.created++;
  await assertRejects(() => checkPg18Slo([raw(1), JSON.stringify(trial)], limits), Error);
});

Deno.test('fixed-profile responses, latency, writes and sustained connection overruns fail their block', async () => {
  const t = fixture(2);
  overloaded(t.equal200);
  failWrites(t.closed64);
  t.closed64.connections = { max: 35, longestOver: 2, samples: 20 };
  t.closed64.reasons.push('35 database connections for 2 s, limit 32');
  t.equal50.load.over100Ms = 11;
  t.equal50.verdict = 'fail';
  t.equal50.reasons = ['1.1% of requests over 100 ms'];
  const report = await checkPg18Slo([raw(1), JSON.stringify(t)], limits);
  assertEquals(report.blocks.map((b) => b.passed), [true, false]);
  const b = report.blocks[1];
  assertEquals(b.throughput, null);
  assertEquals(b.p99Ms, null);
  for (
    const fragment of [
      'equal50',
      'equal200',
      'connections',
      'writes',
      'never sent',
      'bad responses',
      'queue',
    ]
  ) {
    assertEquals(b.reasons.some((reason) => reason.includes(fragment)), true, fragment);
  }
  const slow = fixture(2);
  slow.equal200.load.over100Ms = 41;
  slow.equal200.load.latencyMs.P99 = 101;
  slow.equal200.verdict = 'fail';
  slow.equal200.reasons = ['1.0% of requests over 100 ms'];
  const block =
    (await checkPg18Slo([raw(1), JSON.stringify(slow)], { ...limits, maxP99: 200 })).blocks[1];
  assertEquals([block.passed, block.p99Ms], [false, 101]);
});

Deno.test('flags and warmup drift survive reporting, with infrastructure attribution at either bound', async () => {
  const t = fixture(2);
  t.warmup[0].flags = ['load-cores-busy'];
  t.warmup[3].rps = 500;
  t.warmupDriftPct = 100 * (500 / 625 - 1);
  t.equal50.foreign = { loadBusyPct: 87, loadCpuPct: 57 };
  t.equal50.flags = ['restarted-before-step', 'connections-33-once', 'load-cores-busy'];
  t.equal50.connections = { max: 33, longestOver: 1, samples: 20 };
  const report = async () => (await checkPg18Slo([raw(1), JSON.stringify(t)], limits)).blocks[1];
  const block = await report();
  assertEquals(block.warmupDriftPct, t.warmupDriftPct);
  assertEquals(block.caveats.length, 4);
  assertEquals(block.passed, true);
  for (const step of t.capacity.steps) {
    step.infraCpuPct = 88;
    step.flags = ['infra-limited'];
    t.capacity.limitedBy = 'infra';
    const infra = await report();
    assertEquals([infra.limitedBy, infra.passed], ['infra', false]);
    assertEquals(infra.reasons.some((s) => s.includes('infrastructure')), true);
    step.infraCpuPct = 30;
    step.flags = [];
  }
});

Deno.test('invalid or internally inconsistent probes do not count as application misses', async () => {
  const mutations: ((s: Step) => void)[] = [
    (s) => s.load.perOperation.create.networkErrors--,
    (s) => s.load.over100Ms = 0,
    (s) => s.load.unsent = 2,
    (s) => s.load.elapsedSec = 20,
    (s) => s.load.disposableExhausted = true,
    (s) => s.load.generatorCpuPct = 86,
    (s) => s.connections.samples = 9,
    (s) => s.verdict = 'invalid',
    (s) => s.reasons.pop(),
    (s) => s.correct = true,
    (s) => s.flags.push('connections-33-once'),
  ];
  for (const mutate of mutations) {
    const t = fixture(2), step = t.capacity.steps[1];
    overloaded(step);
    mutate(step);
    await assertRejects(() => checkPg18Slo([raw(1), JSON.stringify(t)], limits), Error);
  }
  const t = fixture(2);
  t.warmupDriftPct = 5;
  await assertRejects(() => checkPg18Slo([raw(1), JSON.stringify(t)], limits), Error);
  const overlap = { ...fixture(1), block: 2 };
  await assertRejects(
    () => checkPg18Slo([raw(1), JSON.stringify(overlap)], limits),
    Error,
    'overlap',
  );
});

Deno.test('zero successes and exhausted capacity search give bounds without fabricating a score', async () => {
  const trial = fixture(2);
  for (const w of trial.warmup) w.rps = 6.25;
  const probes = [5, 3, 1.8, 1.1].map((rate, i) => {
    const step = structuredClone(trial.capacity.steps[0]);
    const n = rate * 20;
    const l = step.load;
    step.window.from = l.startedUnixMs += i * 30000;
    step.window.to = l.endedUnixMs += i * 30000;
    step.rate = l.targetRps = rate;
    for (const op of Object.values(l.perOperation)) op.ok = op.requests = op.networkErrors = 0;
    l.perOperation.list.requests = l.perOperation.list.networkErrors = n;
    l.requests =
      l.bad =
      l.networkErrors =
      l.over100Ms =
      l.scheduled =
        n;
    l.ok =
      l.okInWindow =
      l.throughputRps =
      l.peakConnections =
      l.connectionsOpened =
        0;
    l.latencyMs.P99 = 10000;
    step.ledger.created = step.ledger.deleted = 0;
    step.ledger.audited = { created: 0, updated: 0, deleted: 0 };
    step.correct = false;
    step.verdict = 'fail';
    step.reasons = [
      n + ' bad responses {"net:refused":' + n + '}',
      '100.0% of requests over 100 ms',
    ];
    return step;
  });
  trial.finishedAt = new Date(probes.at(-1)!.window.to + 20000).toISOString();
  Object.assign(trial.capacity, {
    steps: probes,
    passingRps: null,
    capacityRps: null,
    failingRps: 1.1,
    resolved: false,
    limitedBy: 'unknown',
  });
  const run = () => checkPg18Slo([raw(1), JSON.stringify(trial)], limits);
  const b = (await run()).blocks[1];
  assertEquals([b.passed, b.capacity, b.passing, b.failing, b.limitedBy], [
    false,
    null,
    null,
    1.1,
    'unknown',
  ]);
  probes.pop();
  trial.capacity.failingRps = 1.8;
  await assertRejects(run, Error, 'Truncated');
});

Deno.test('pending at the rounded drain deadline and ledger failure are distinct', async () => {
  const t = fixture(2);
  const step = t.capacity.steps[1];
  step.drainMs = 15000;
  step.ledger.pending = 2;
  step.correct = false;
  step.reasons.unshift('2 events pending after 15000 ms', 'writes do not reconcile: pending 2');
  const run = () => checkPg18Slo([raw(1), JSON.stringify(t)], limits);
  assertEquals((await run()).passed, true);
  step.drainMs = 14999;
  await assertRejects(run, Error);
});

Deno.test('invalid selection, inputs and warm-up results stay distinguishable', async () => {
  const t = fixture(2);
  await assertRejects(() => checkPg18Slo([raw(1), raw(2)], limits, {}), Error, 'Screening');
  const w = t.warmup[0];
  w.verdict = 'fail';
  w.bad = 1;
  w.reasons = ['1 bad responses {"sample":1}'];
  const run = () => checkPg18Slo([raw(1), JSON.stringify(t)], limits);
  assertEquals((await run()).passed, false);
  w.verdict = 'invalid';
  await assertRejects(run, Error, 'warm-up');
  t.closed64.flags.push('restarted-before-step');
  const malformed = describePg18Receipt(
    JSON.stringify({ ...t, preview: true, planSha256: 'wrong', logs: 'synthetic-private-sample' }),
  );
  const diagnostics = JSON.stringify(malformed);
  assertEquals(diagnostics.includes(digest), true);
  assertEquals(diagnostics.includes('preview'), true);
  assertEquals(diagnostics.includes('restarted-before-step'), true);
  assertEquals(diagnostics.includes('synthetic-private-sample'), false);
  assertEquals(describePg18Receipt('{synthetic-private-sample'), { diagnostic: 'Unreadable JSON' });
});
