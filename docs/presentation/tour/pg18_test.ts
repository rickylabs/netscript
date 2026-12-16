import { attachScreening, type TrialPair } from '../../../tools/docs-site/pg18-audit.ts';
import { capabilities, type CapabilityReport } from '../../../tools/docs-site/capabilities.ts';
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  embed,
  type Matrix,
  measurements,
  pendingRuns,
  sourceCounts,
  validateStat,
  verifyCheckpoint,
} from '../../../tools/docs-site/pg18-report.ts';

function sample(): Matrix {
  const workloads = { raw: 'crud/1.0.0', batteries: 'batteries/1.0.0' } as const;
  const stat = { median: 110, min: 110, max: 110, trials: 1, failedTrials: 0, invalidTrials: 0 };
  return {
    schemaVersion: '2.2.0',
    protocol: '2.2.0',
    database: 'PostgreSQL 18',
    cohorts: [{ id: 'cohort-a' }],
    workloads,
    targets: [{
      language: 'TypeScript',
      variants: [{
        id: 'sample',
        variant: 'default',
        label: 'Sample',
        runtime: 'Deno',
        dataLayer: { name: 'Prisma', kind: 'full-orm' },
        modes: {
          raw: { status: 'unsupported', workload: workloads.raw },
          batteries: {
            status: 'measured',
            workload: workloads.batteries,
            conformance: {
              passed: true,
              current: true,
              receipt: 'private/receipt',
              sourceSha256: 'source',
              imageId: 'image',
            },
            vcpu: {
              1: {
                status: 'measured',
                cohort: 'cohort-a',
                receipts: [{ path: 'private/a', status: 'complete', evidence: 'screening' }],
                metrics: {
                  throughput64Rps: stat,
                  p99MsAt64Connections: stat,
                  peakMemoryBytes: { total: stat },
                  idleMemoryBytes: { total: stat },
                  imageBytes: { deployment: stat },
                },
              },
            },
          },
        },
      }],
    }],
  };
}
const mode = (i: Matrix) => i.targets[0].variants[0].modes.batteries;

function addRepeat(index: Matrix) {
  const cpu = mode(index).vcpu![1];
  cpu.receipts.push({ ...cpu.receipts[0], path: 'private/b' });
  cpu.conditions = cpu.receipts.map((r) => ({ receipt: r.path }));
  const metric = { median: 110, min: 90, max: 130, trials: 2, failedTrials: 0, invalidTrials: 0 };
  cpu.metrics = { throughput64Rps: metric, p99MsAt64Connections: metric };
  const top = { ...metric, median: 130, min: 130, trials: 1 };
  cpu.bestRun = {
    of: 2,
    runs: 2,
    receipt: 'private/b',
    metrics: { throughput64Rps: top, p99MsAt64Connections: top },
  };
}

Deno.test('Reject withdrawn protocols even when workload names have stayed the same', () => {
  for (const bad of ['1.0.0', '2.0.0', '2.1.0', '']) {
    assertThrows(() => measurements({ ...sample(), protocol: bad }));
    assertThrows(() => measurements({ ...sample(), schemaVersion: bad }));
  }
  assertThrows(() => measurements({ ...sample(), database: 'MySQL' }));
});
Deno.test('Conformance, evidence, matching workload and source are all required', () => {
  for (
    const edit of [
      (i: Matrix) => mode(i).conformance!.current = false,
      (i: Matrix) => mode(i).conformance!.passed = false,
      (i: Matrix) => mode(i).conformance!.imageId = '',
      (i: Matrix) => mode(i).conformance!.sourceSha256 = '',
      (i: Matrix) => mode(i).workload = 'obsolete',
      (i: Matrix) => mode(i).vcpu![1].receipts[0].status = 'partially-invalid',
      (i: Matrix) => mode(i).vcpu![1].status = 'accepted',
      (i: Matrix) => mode(i).vcpu![1].receipts = [],
      (i: Matrix) => mode(i).vcpu![1].cohort = null,
      (i: Matrix) => mode(i).vcpu![1].cohort = 'unknown',
      (i: Matrix) => mode(i).vcpu![1].metrics = null,
    ]
  ) {
    const input = sample();
    edit(input);
    assertEquals(measurements(input), []);
  }
});
Deno.test('Preserve screening status, nested deployment costs and range, without local paths', () => {
  const result = measurements(sample());
  assertEquals(result[0].stage, 'screening');
  assertEquals(result[0].count, 1);
  assertEquals(result[0].values['imageBytes.deployment'], [110, 110, 110]);
  assert(!/memory/i.test(JSON.stringify(result)));
  assert(!JSON.stringify(result).includes('private/'));
});
Deno.test('Faults withhold all load measurements in released and preview exports', () => {
  for (const marker of ['cell', 'receipt']) {
    const input = sample();
    const app = input.targets[0].variants[0];
    const cpu = mode(input).vcpu![1];
    const receipt = cpu.receipts[0];
    const stat = { median: 2, min: 2, max: 2, trials: 1, failedTrials: 0, invalidTrials: 0 };
    Object.assign(cpu.metrics!, {
      coldReadyMs: stat,
      imageBytes: { deployment: stat },
      p50MsAt50Rps: stat,
      cpuMsPerRequestAt200Rps: { deployment: stat },
      idleCpuPctOfOneCore: stat,
      answersInWindowAt64Connections: stat,
      capacityBounds: [{ resolved: true }],
      capacityRps: stat,
    });
    if (marker === 'cell') cpu.faults = [{ receipt: receipt.path, reason: 'Private note' }];
    if (marker === 'receipt') {
      receipt.fault = 'Private note';
      app.variant = 'preview';
      app.id = 'netscript-preview';
    }
    const read = () => measurements(input, marker === 'receipt' ? 'preview' : 'released')[0];
    const held = read();
    assert(held.retesting);
    assertEquals(held.values, { coldReadyMs: [2, 2, 2], 'imageBytes.deployment': [2, 2, 2] });
    assert(!JSON.stringify(held).includes('Private note'));
    cpu.faults = [];
    receipt.fault = null;
    receipt.warmupSec = 300;
    assert(!read().retesting);
    assertEquals(read().values.throughput64Rps, [110, 110, 110]);
  }
});

Deno.test('A failed fixed rate has a reason and does not invalidate the closed load', () => {
  const input = sample();
  const metrics = mode(input).vcpu![1].metrics!;
  const failed = { median: 101, min: 101, max: 101, trials: 1, failedTrials: 1, invalidTrials: 0 };
  metrics.p99MsAt200Rps = failed;
  const [cell] = measurements(input);
  assertEquals(cell.issues, { 200: 'latency-limit' });
  assert(!('p99MsAt200Rps' in cell.values));
  assertEquals(cell.values.throughput64Rps, [110, 110, 110]);
  metrics.p99MsAt200Rps = { ...failed, median: null, trials: 0 };
  assertEquals(measurements(input)[0].issues, { 200: 'failed' });
  metrics.p99MsAt200Rps = { ...failed, invalidTrials: 1 };
  assertEquals(measurements(input)[0].issues, { 200: 'invalid' });
});
Deno.test('Exclude incomplete, non-finite or ill-ordered samples and unresolved capacity', () => {
  for (
    const s of [
      { min: 10, max: 13, median: 12, trials: 1, failedTrials: 1, invalidTrials: 0 },
      { min: 0, max: 1, median: 2, trials: 1, failedTrials: 0, invalidTrials: 0 },
      { min: 0, max: Infinity, median: 1, trials: 1, failedTrials: 0, invalidTrials: 0 },
      { min: 1, max: 2, median: 2, trials: 2, failedTrials: 0, invalidTrials: 0 },
    ]
  ) assertEquals(validateStat(s, 1), null);
  const index = sample();
  const values = mode(index).vcpu![1].metrics!;
  values.capacityRps = values.throughput64Rps;
  assert(!('capacityRps' in measurements(index)[0].values));
});
Deno.test('Confirmation requires an analysed plan and independent receipt paths', () => {
  const input = sample(), cpu = mode(input).vcpu![1];
  cpu.status = 'accepted';
  cpu.plans = [{ blocks: 8, planSha256: 'hash' }];
  cpu.receipts = Array.from(
    { length: 8 },
    (_, i) => ({ evidence: 'confirmation', status: 'complete', path: 'trial-' + i }),
  );
  cpu.metrics = {
    p99MsAt50Rps: { median: 4, min: 3, max: 8, trials: 8, failedTrials: 0, invalidTrials: 0 },
  };
  assertEquals(measurements(input)[0].stage, 'confirmation');
  cpu.receipts[0].path = 'trial-1';
  assertEquals(measurements(input), []);
});
Deno.test('Imported strings cannot break out of the JSON element', () => {
  const marker = '<script id="report" type="application/json">{}</script>';
  const page = embed(marker, { value: '</script><script>alert(1)</script>' });
  assertEquals(page.split('</script>').length, 2);
  assert(page.includes('\\u003c'));
});

Deno.test('Preview timings stay outside the released comparison', () => {
  const input = sample();
  input.targets[0].variants[0].variant = 'preview';
  assertEquals(measurements(input), []);
});

Deno.test('The closed-load rate requires matching p99 evidence, including for previews', () => {
  const data = sample();
  const cpu = mode(data).vcpu![1];
  const metrics = cpu.metrics!;
  metrics.p99MsAt64Connections = null;
  const [release] = measurements(data);
  assert(!('throughput64Rps' in release.values));
  assert('imageBytes.deployment' in release.values);
  assert(!('peakMemoryBytes.total' in release.values));
  const app = data.targets[0].variants[0];
  app.id = 'netscript-preview';
  app.variant = 'preview';
  assert(!('throughput64Rps' in measurements(data, 'preview')[0].values));
});

Deno.test('Data access and startup conditions follow the measured implementation and cohort', () => {
  const data = sample();
  const app = data.targets[0].variants[0];
  app.dataLayer = { name: 'pgx 5.13', kind: 'driver' };
  const [driver] = measurements(data);
  assertEquals(driver.dataLayer, 'pgx 5.13');
  assert(driver.driverOnly);
  assertEquals(measurements(data).length, 1);
  app.id = 'spring';
  app.dataLayer = { name: 'Spring Data JPA (Hibernate)', kind: 'full-orm' };
  assertEquals(measurements(data)[0].startupNote, undefined);
  mode(data).vcpu![1].cohort = data.cohorts[0].id = 'cohort-20261215T2003';
  mode(data).vcpu![1].receipts[0].warmupSec = 300;
  addRepeat(data);
  const [spring] = measurements(data);
  assert(!spring.driverOnly);
  assert(spring.startupNote?.includes('JAR'));
  app.dataLayer.name = '';
  assertThrows(() => measurements(data), Error, 'Missing data layer');
});

Deno.test('Only complete, in-cohort observations with a numeric median can be plotted', () => {
  const index = sample();
  const cell = mode(index).vcpu![1];
  const valid = { median: 0, min: 0, max: 0, trials: 1, failedTrials: 0, invalidTrials: 0 };
  assertEquals(validateStat(valid, 1), [0, 0, 0]);
  assertEquals(validateStat({ ...valid, invalidTrials: 1 }, 1), null);
  assertEquals(validateStat({ ...valid, median: null }, 1), null);
  assertEquals(validateStat({ ...valid, median: null, min: null, max: null, trials: 0 }, 0), null);
  cell.metrics = {
    throughput64Rps: { ...valid, median: null, min: null, max: null, trials: 0 },
    cpuMsPerRequestOverLatencyLimit: { total: valid },
    cpuMsPerRequestAt200Rps: { db: valid },
  };
  const [result] = measurements(index);
  assertEquals(result.cohort, 'cohort-a');
  assertEquals(result.values, { 'cpuMsPerRequestAt200Rps.db': [0, 0, 0] });
  index.cohorts.push({ id: 'cohort-a' });
  assertThrows(() => measurements(index));
});

Deno.test('Preview identity and repeated start samples are checked independently', () => {
  const data = sample();
  const app = data.targets[0].variants[0];
  app.variant = 'preview';
  assertEquals(measurements(data, 'preview'), []);
  app.id = 'netscript-preview';
  const cpu = mode(data).vcpu![1];
  const stat = { median: 5, min: 4, max: 9, trials: 30 };
  cpu.repeatedStarts = { coldMs: stat, warmMs: stat, failedBlocks: 0, receipts: ['starts'] };
  assertEquals(measurements(data), []);
  const reads = () => measurements(data, 'preview')[0].values;
  assertEquals(reads()['starts.coldMs'], [5, 4, 9]);
  assertEquals(reads()['starts.warmMs'], [5, 4, 9]);
  cpu.repeatedStarts.failedBlocks++;
  assertEquals(reads()['starts.coldMs'], undefined);
  cpu.repeatedStarts.failedBlocks = 0;
  stat.trials = 29;
  assertEquals(reads()['starts.warmMs'], undefined);
});

Deno.test('The capability review preserves version boundaries, sources and unknowns separately from timings', async () => {
  const file = new URL('../../site/comparisons/_pg18.json', import.meta.url);
  const { comparison } = JSON.parse(await Deno.readTextFile(file));
  assert(comparison.frameworks.length >= 2);
  const [ns] = comparison.frameworks;
  const push = comparison.items.findIndex((item: { id: string }) =>
    item.id === 'push.notifications'
  );
  assertEquals(ns.version, '0.0.11');
  assertEquals(ns.cells[push].upcoming.version, '0.0.12');
  assert(!ns.cells[push].timed);
  for (const f of comparison.frameworks) {
    assertEquals(f.cells.length, comparison.items.length);
    for (const cell of f.cells) {
      assert(!('quote' in cell));
      if (cell.level === 'unverified') assertEquals(cell.verification, 'none');
      for (const url of cell.sources) assertEquals(new URL(url).protocol, 'https:');
    }
  }
});

Deno.test('Unreviewed peers and failed conformance are excluded from capability evidence', () => {
  const cell = {
    level: 'integration',
    packages: [],
    evidence: [{ url: 'https://example.org/reference' }],
    timedPath: { what: 'test', by: 'custom', passed: false, checks: [] },
  };
  const report: CapabilityReport = {
    schemaVersion: 'capability-matrix/1.1.0',
    generatedAt: '2026-12-16T00:00:00Z',
    groups: { api: 'API' },
    capabilities: [{
      id: 'validation',
      title: 'Validation',
      group: 'api',
      question: 'What validates the input?',
    }],
    frameworks: ['netscript', 'checked', 'pending'].map((id) => ({
      id,
      label: id,
      version: '1',
      checked: id !== 'pending',
      cells: { validation: cell },
    })),
  };
  const result = capabilities(report);
  assertEquals(result.frameworks.map((f) => f.id), ['netscript', 'checked']);
  assertEquals(result.frameworks[1].cells[0].timed, undefined);
  cell.evidence[0].url = 'file:///private/local-report';
  assertThrows(() => capabilities(report), Error, 'Invalid evidence link');
});

Deno.test('Only explicitly counted receipts can contribute a screening measurement', () => {
  const i = sample(), app = i.targets[0].variants[0];
  const cpu = mode(i).vcpu![1];
  cpu.cohort = i.cohorts[0].id = 'cohort-20261215T2003';
  app.id = 'netscript';
  const counted = cpu.receipts[0];
  cpu.conditions = [{ receipt: counted.path }];
  assertEquals(measurements(i), []);
  addRepeat(i);
  assertEquals(measurements(i), []);
  cpu.receipts.unshift({ ...counted, path: 'smoke', smokeTest: true });
  assertEquals(measurements(i)[0].count, 2);
  assertEquals(measurements(i)[0].runtime, 'Deno');
  for (
    const paths of [
      ['smoke', 'private/b'],
      ['unknown', 'private/b'],
      [counted.path, counted.path],
      [],
    ]
  ) {
    cpu.conditions = paths.map((receipt) => ({ receipt }));
    assertEquals(measurements(i), []);
  }
});

Deno.test('December screening pairs throughput with latency from the same counted run', () => {
  for (
    const id of ['nextjs', 'netscript-preview', 'spring', 'dotnet-minimal', 'express', 'go-gin']
  ) {
    const i = sample(), app = i.targets[0].variants[0], c = mode(i).vcpu![1];
    app.id = id;
    c.cohort = i.cohorts[0].id = 'cohort-20261215T2003';
    c.receipts[0].warmupSec = 300;
    const preview = id === 'netscript-preview';
    if (preview) app.variant = 'preview';
    const read = () => measurements(i, preview ? 'preview' : 'released');
    c.conditions = [{ receipt: c.receipts[0].path }];
    const first = structuredClone(c);
    addRepeat(i);
    if (preview) {
      const smoke = { ...c.receipts[0], path: 'smoke', smokeTest: true };
      first.receipts.unshift(smoke);
      c.receipts.unshift(smoke);
    }
    const best = c.bestRun!;
    first.bestRun = { ...best, receipt: 'private/a', of: 1, runs: 1 };
    mode(i).vcpu![1] = first;
    assertEquals(read(), []);
    mode(i).vcpu![1] = c;
    const [result] = read();
    assertEquals(result.selected, { throughput64Rps: 130, p99MsAt64Connections: 130 });
    assertEquals(result.values.p99MsAt64Connections, [110, 90, 130]);
    assert(!JSON.stringify(result).includes('private/'));
    best.receipt = 'smoke';
    assertEquals(read(), []);
    best.receipt = 'private/b';
    best.metrics.throughput64Rps = {
      min: 90,
      max: 90,
      median: 90,
      trials: 1,
      failedTrials: 0,
      invalidTrials: 0,
    };
    assertEquals(read(), []);
  }
});

Deno.test('Checkpoint rejects stale data and mismatched selected receipts', async () => {
  const i = sample(), app = i.targets[0].variants[0];
  const cpu = mode(i).vcpu![1];
  app.id = 'nextjs';
  cpu.cohort = i.cohorts[0].id = 'cohort-20261215T2003';
  i.generatedAt = '2026-12-16T12:13:38.297Z';
  addRepeat(i);
  const source = JSON.stringify(i);
  const sha = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)),
  ).toHex();
  const row = {
    app: app.id,
    mode: 'batteries' as const,
    vcpu: 1,
    counted: [{ receipt: 'private/a', flags: ['infra-limited'] }, {
      receipt: 'private/b',
      flags: [],
    }],
    bestRun: { receipt: 'private/b', indexThroughput64Rps: 130, indexP99Ms: 130 },
  };
  const checkpoint = {
    protocol: i.protocol,
    indexGeneratedAt: i.generatedAt,
    indexSha256: sha,
    rows: [row],
    supplementalWithoutOrm: [],
  };
  const cells = measurements(i);
  await verifyCheckpoint(source, checkpoint, cells);
  assertEquals(cells[0].infrastructureLimited, 1);
  await assertRejects(() => verifyCheckpoint(source + ' ', checkpoint, cells));
  row.counted[0].receipt = 'b';
  await assertRejects(() => verifyCheckpoint(source, checkpoint, cells));
  row.counted[0].receipt = 'private/a';
  row.bestRun.receipt = 'private/a';
  await assertRejects(() => verifyCheckpoint(source, checkpoint, cells));
});

Deno.test('Spring waits for two counted warm runs per workload and CPU budget', () => {
  const i = sample(), app = i.targets[0].variants[0];
  app.id = 'spring';
  const cpu = mode(i).vcpu![1];
  cpu.cohort = i.cohorts[0].id = 'cohort-20261215T2003';
  const first = cpu.receipts[0];
  first.warmupSec = 300;
  cpu.conditions = [{ receipt: first.path }];
  mode(i).vcpu![2] = structuredClone(cpu);
  app.modes.raw = { ...structuredClone(mode(i)), workload: i.workloads.raw };
  assertEquals(measurements(i), []);
  assertEquals(pendingRuns(i, []).length, 4);

  addRepeat(i);
  const second = cpu.receipts[1];
  // Even an older index without fault annotations must exclude short warm-ups.
  for (const duration of [60, 299, undefined]) {
    second.warmupSec = duration;
    assertEquals(measurements(i), []);
  }
  second.warmupSec = 300;
  const selected = cpu.conditions;
  delete cpu.conditions;
  assertEquals(measurements(i), []);
  cpu.conditions = selected;
  cpu.receipts.unshift({ ...first, path: 'withdrawn', fault: 'warm-up', warmupSec: 60 });
  cpu.faults = [{ receipt: 'withdrawn', reason: 'warm-up' }];
  const cells = measurements(i);
  assertEquals(cells.map((c) => [c.mode, c.cpu, c.count]), [['batteries', '1', 2]]);
  assertEquals(cells[0].values.throughput64Rps, [110, 90, 130]);
  assertEquals(pendingRuns(i, cells).length, 3);
  second.fault = 'new failure';
  assertEquals(measurements(i), []);
});

Deno.test('The Express and Gin ORM rows wait for both counted runs at each CPU budget', () => {
  for (const id of ['go-gin-gorm', 'express-prisma']) {
    const i = sample();
    i.targets[0].variants[0].id = id;
    mode(i).vcpu![1].cohort = i.cohorts[0].id = 'cohort-20261215T2003';
    assertEquals(measurements(i), []);
    assertEquals(pendingRuns(i, []).map((c) => c.id), [id]);
    addRepeat(i);
    const cells = measurements(i);
    assertEquals(cells[0].values.throughput64Rps, [110, 90, 130]);
    assertEquals(pendingRuns(i, cells), []);
  }
});

Deno.test('Source counts preserve separate line categories and omit source paths', () => {
  const file = { lines: 2, tokens: 7, files: ['private/path'] };
  const app = {
    id: 'sample',
    label: 'Example',
    generated: 'prisma',
    code: file,
    config: { ...file, lines: 3 },
    build: { ...file, lines: 4 },
    scaffold: { ...file, lines: 0 },
  };
  const [row] = sourceCounts({ apps: [app] }, sample());
  assertEquals(row.lines, [2, 3, 4, 0]);
  assertEquals(row.tokens, 7);
  assert(!JSON.stringify(row).includes('private'));
  assertThrows(() => sourceCounts({ apps: [app, app] }, sample()));
  file.lines = -1;
  assertThrows(() => sourceCounts({ apps: [app] }, sample()));
});

Deno.test('Publication rejects an unverified or moving input', async () => {
  await assertRejects(
    () => attachScreening('{}', '{}', '{}', []),
    Error,
    'Unverified screening input: index',
  );
});

Deno.test('The frozen PG18 report retains the paired observations and only public metrics', async () => {
  const json = await Deno.readTextFile(
    new URL('../../site/comparisons/_pg18.json', import.meta.url),
  );
  assert(!/memoryBytes|ramMiB|\/home\/|"receipt[s]?"|sha256|[a-f\d]{64}/i.test(json));
  type Measured = ReturnType<typeof measurements>[number] & { runs: TrialPair };
  const report: {
    cells: Measured[];
    preview: Measured[];
    generatedAt: string;
    pending: unknown[];
  } = JSON.parse(json);
  assertEquals(report.generatedAt, '2026-12-16T20:30:15.805Z');
  assertEquals(report.pending, []);
  assertEquals(report.preview.length, 6);
  const cells = [...report.cells, ...report.preview];
  assertEquals(cells.filter((c) => !c.driverOnly).length, 78);
  assertEquals(cells.filter((c) => c.driverOnly).length, 12);
  const misses: Record<string, number> = {};
  const limited: string[] = [];
  const timeouts: string[] = [];
  const seen = new Set<string>();
  for (const c of cells) {
    const key = [c.id, c.mode, c.cpu].join('/');
    assert(!seen.has(key));
    seen.add(key);
    assertEquals(c.stage, 'screening');
    assertEquals(c.cohort, 'cohort-20261215T2003');
    assertEquals(c.count, 2);
    assert(c.values.p99MsAt50Rps);
    assertEquals(c.runs.length, 2);
    assertEquals(c.driverOnly, ['express', 'go-gin'].includes(c.id));
    if (c.id.startsWith('netscript')) assertEquals(c.runtime, 'Deno 2.9.8');
    if (['nextjs', 'nestjs', 'express', 'express-prisma'].includes(c.id)) {
      assertEquals(c.runtime, 'Node.js 26');
    }
    const chosen = c.runs.filter((r) => r.selected);
    assertEquals(chosen.length, 1);
    const [best] = chosen;
    assertEquals(best.rps, Math.max(...c.runs.map((r) => r.rps)));
    // The protocol index reports five significant digits. Trial evidence
    // retains the original precision, including ties at the rounding boundary.
    for (
      const [name, k] of [['throughput64Rps', 'rps'], ['p99MsAt64Connections', 'p99']] as const
    ) {
      const [lo, hi] = c.runs.map((r) => r[k]).sort((a, b) => a - b);
      const expected = [best[k], (lo + hi) / 2, lo, hi];
      [c.selected![name], ...c.values[name]].forEach((v, i) => {
        assert(Math.abs(v - expected[i]) <= expected[i] * 0.00005, key + ' ' + name);
      });
    }
    if (best.flags.includes('infra-limited')) limited.push(key);
    for (const r of c.runs) {
      assertEquals(r.warmupSec, c.id === 'spring' ? 300 : 60);
      assert(r.capacity[0] < r.capacity[1]);
      for (const s of r.steps) {
        if (s.kind === 'equal50') assert(s.passed);
        if (s.backlog) {
          assertEquals(key, 'go-gin-gorm/batteries/4');
          assert(s.kind === 'capacity' && !s.passed && s.unreconciled);
        }
        if (s.timeouts) {
          assert(s.kind === 'capacity' && !s.passed);
          timeouts.push(c.id);
        }
        if (s.kind === 'equal200' && !s.passed) {
          assert(!c.driverOnly);
          misses[c.id] = (misses[c.id] ?? 0) + 1;
          if (c.id === 'netscript') {
            assertEquals(key, 'netscript/batteries/2');
            assert(r.selected);
            assertEquals(s.overPct, 2.4);
            assertEquals(s.flags, ['infra-limited', 'load-cores-busy']);
          }
        }
      }
    }
  }
  assertEquals(cells.flatMap((c) => c.warmupGainPct ?? []), [24.86, 31.43]);
  assertEquals(misses, { 'laravel-fpm': 11, nextjs: 2, 'django-drf': 1, fastapi: 2, netscript: 1 });
  assertEquals(timeouts, ['fastapi', 'fastapi']);
  assertEquals(
    limited.sort(),
    [
      'dotnet-minimal/raw/2',
      'dotnet-minimal/raw/4',
      'dotnet-minimal/batteries/4',
      'netscript-preview/raw/4',
      'go-gin-gorm/raw/4',
      'spring/raw/4',
      'express/raw/2',
      'express/raw/4',
      'go-gin/raw/2',
      'go-gin/raw/4',
    ].sort(),
  );
});
