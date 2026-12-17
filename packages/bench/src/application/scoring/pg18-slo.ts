/** Compare complete, consecutive PG18 blocks with explicit performance budgets. */
import { z } from 'zod';
import { pg18Analysis, type Pg18Trial, pg18Trial } from '../../domain/pg18-trial.ts';

const budgets = z.object({
  blocks: z.int().min(2),
  minCapacity: z.number().positive(),
  minThroughput: z.number().positive(),
  maxP99: z.number().positive(),
  screening: z.boolean().default(false),
});

type Step = Pg18Trial['closed64'];
const fixed = ['closed64', 'equal50', 'equal200'] as const;

function validateLoad(step: Step, kind: Step['kind']) {
  const { load, rate, connections } = step;
  if (step.kind !== kind || load.targetRps !== rate) throw new Error('Wrong profile or rate');
  if (kind === 'closed64') {
    if (
      rate !== null || load.mode !== 'closed' || load.connectionCap !== 64 ||
      load.unsent !== undefined || load.scheduled !== undefined
    ) {
      throw new Error('Invalid closed64 step');
    }
  } else if (
    !rate || load.mode !== 'open' || load.connectionCap !== 512 ||
    (kind === 'equal200' && rate !== 200) || (kind === 'equal50' && rate !== 50) ||
    load.scheduled !== Math.trunc(rate * load.durationSec) ||
    load.unsent === undefined || load.requests + load.unsent !== load.scheduled
  ) throw new Error('Invalid ' + kind + ' open-loop rate or schedule');

  // Last answer and worker teardown are different clocks. Open loop can end
  // one send interval early. Dropped sends require the generator's 2 s grace.
  const elapsed = load.endedUnixMs - load.startedUnixMs;
  const minimum = rate ? (load.requests - 1) * 1000 / rate - 0.002 : load.durationSec * 1000;
  if (
    step.window.from !== load.startedUnixMs || step.window.to !== load.endedUnixMs ||
    elapsed < minimum || elapsed > load.elapsedSec * 1000 + 0.002 ||
    (load.unsent && load.elapsedSec < load.durationSec + 2) ||
    load.peakConnections > load.connectionCap || load.peakConnections > load.connectionsOpened ||
    (!load.peakConnections && load.requests !== load.networkErrors) ||
    (connections.max > 32) !== (connections.longestOver > 0) ||
    connections.longestOver > connections.samples
  ) throw new Error('Contradictory ' + kind + ' window or connections');

  const ops = Object.values(load.perOperation);
  if (
    ops.some((op) => op.ok + op.networkErrors > op.requests) ||
    (['requests', 'ok', 'networkErrors'] as const).some((key) =>
      ops.reduce((n, op) => n + op[key], 0) !== load[key]
    ) ||
    load.requests !== load.ok + load.bad || load.networkErrors > load.bad ||
    load.okInWindow > load.ok || load.over100Ms > load.requests ||
    load.networkErrors > load.over100Ms || load.throughputRps !== load.okInWindow / load.durationSec
  ) throw new Error('Inconsistent ' + kind + ' counts');

  if (load.generatorCpuPct > 85) throw new Error(kind + ' generator saturated');
  if (load.disposableExhausted) throw new Error(kind + ' disposable rows exhausted');
  if (connections.samples < Math.max(10, elapsed / 2000)) {
    throw new Error(kind + ' lacks connection readings');
  }
  if (step.verdict === 'invalid') throw new Error('Invalid measurement for ' + kind);
  const busy = step.foreign.loadBusyPct;
  const flags = new Set<string>();
  if (step.flags.includes('restarted-before-step')) flags.add('restarted-before-step');
  if (connections.longestOver === 1) flags.add('connections-' + connections.max + '-once');
  if (step.infraCpuPct > 85) flags.add('infra-limited');
  if (busy > 85) flags.add('load-cores-busy');
  if (
    Math.abs(step.foreign.loadCpuPct - Math.max(0, busy - load.generatorCpuPct)) > 1e-6 ||
    step.flags.some((f) => !flags.delete(f)) || flags.size
  ) {
    throw new Error('Contradictory ' + kind + ' flags or load CPU');
  }
}

// A failed write that timed out may have committed. Other bad responses
// do not widen the allowed range. Derive diagnostics without echoing samples.
function reconcile({ load, ledger }: Step) {
  const { create, update, delete: remove } = load.perOperation;
  const wrong: string[] = [];
  function check(n: number, op: typeof create, what: string, verb: string) {
    if (n < op.ok || n > op.ok + op.networkErrors) {
      wrong.push(n + ' ' + what + ' for ' + op.ok + ' ' + verb);
    }
  }
  check(ledger.created, create, 'rows', 'creates');
  check(ledger.deleted, remove, 'rows gone', 'deletes');
  check(ledger.audited.created, create, 'events', 'creates');
  check(ledger.audited.updated, update, 'events', 'updates');
  check(ledger.audited.deleted, remove, 'events', 'deletes');
  for (
    const k of [
      'pending',
      'missing',
      'extra',
      'duplicates',
      'untraced',
      'sharedTraces',
      'dead',
    ] as const
  ) {
    if (ledger[k]) wrong.push(k + ' ' + ledger[k]);
  }
  return wrong;
}

function assess(step: Step, kind: Step['kind']) {
  validateLoad(step, kind);
  const { drainMs, load, connections, rate, verdict, flags } = step;
  const reasons: string[] = [];
  // The harness rounds age after its final pending query. At the exact
  // boundary only the pending observation distinguishes a late drain.
  const pending = /^([1-9]\d*) events pending after (\d+) ms$/.exec(step.reasons[0] ?? '');
  if (pending && drainMs >= 15000) {
    reasons.push(pending[1] + ' events pending after ' + drainMs + ' ms');
  } else if (drainMs > 15000) reasons.push('the queue took ' + drainMs + ' ms');
  if (load.bad) reasons.push(load.bad + ' bad responses');
  if (load.unsent) reasons.push(load.unsent + ' requests never sent');
  const wrong = reconcile(step);
  if (wrong.length) reasons.push('writes do not reconcile: ' + wrong.join(', '));
  if (connections.longestOver > 1) {
    reasons.push(
      connections.max + ' database connections for ' + connections.longestOver + ' s, limit 32',
    );
  }
  const correct = !reasons.length && load.ok > 0;
  if (rate && load.over100Ms > 0.01 * load.requests) {
    reasons.push((100 * load.over100Ms / load.requests).toFixed(1) + '% of requests over 100 ms');
  }
  if (
    step.correct !== correct || (verdict === 'pass') !== (reasons.length === 0) ||
    reasons.length !== step.reasons.length ||
    reasons.some((r, i) =>
      r.endsWith(' bad responses') ? !step.reasons[i].startsWith(r + ' ') : step.reasons[i] !== r
    )
  ) {
    throw new Error('Inconsistent ' + kind + ' verdict, correctness or failure reasons');
  }
  if (load.networkErrors) {
    const index = reasons.indexOf(load.bad + ' bad responses');
    reasons[index] += ' (' + load.networkErrors + ' network errors)';
  }
  return { rate, verdict, correct, reasons, flags };
}

// Parse the diagnostic fields separately so a malformed counter or omitted
// profile cannot hide caveats in the other measurements.
const flagged = pg18Trial.shape.closed64.pick({ flags: true });
const notes = z.object({
  warmup: z.array(flagged).catch([]),
  closed64: flagged.catch({ flags: [] }),
  equal50: flagged.catch({ flags: [] }),
  equal200: flagged.catch({ flags: [] }),
  capacity: z.object({ steps: z.array(pg18Trial.shape.closed64.pick({ flags: true, rate: true })) })
    .catch({ steps: [] }),
});

function caveats(trial: z.output<typeof notes>) {
  const describe = (name: string, s: { flags: string[] }) => s.flags.map((f) => name + ': ' + f);
  return [
    ...trial.warmup.flatMap((w, i) => describe('warmup ' + (i + 1), w)),
    ...fixed.flatMap((k) => describe(k, trial[k])),
    ...trial.capacity.steps.flatMap((s) => describe('capacity ' + s.rate, s)),
  ];
}

function measure(trial: Pg18Trial, limits: z.output<typeof budgets>) {
  const cpus = { 1: '2', 2: '2,3', 4: '2,3,10,11' };
  if (trial.appCpus !== cpus[trial.vcpu]) throw new Error('Incorrect PG18 app CPU set');
  if (new Set(trial.profileOrder).size !== 4) throw new Error('Duplicate profile');
  let previous = Date.parse(trial.startedAt);
  const end = Date.parse(trial.finishedAt);
  for (const profile of trial.profileOrder) {
    const steps = profile === 'capacity' ? trial.capacity.steps : [trial[profile]];
    for (const { load } of steps) {
      if (
        load.startedUnixMs < previous || load.endedUnixMs <= load.startedUnixMs ||
        load.endedUnixMs > end
      ) {
        throw new Error('Overlapping or out-of-block load windows');
      }
      previous = Math.max(load.endedUnixMs, load.startedUnixMs + load.elapsedSec * 1000);
      if (previous > end) throw new Error('Generator ran beyond the trial');
    }
  }
  const reasons: string[] = [];
  const { warmup, warmupDriftPct } = trial;
  const prev = warmup.at(-2)!.rps;
  const drift = prev ? 100 * (warmup.at(-1)!.rps / prev - 1) : null;
  if (
    drift === null
      ? warmupDriftPct !== null
      : warmupDriftPct === null || Math.abs(drift - warmupDriftPct) > 1e-6
  ) {
    throw new Error('Inconsistent warm-up drift');
  }
  for (const [i, w] of warmup.entries()) {
    if (
      w.verdict === 'invalid' || (w.verdict === 'pass') !== (!w.reasons.length) ||
      (w.bad > 0 && !w.reasons.some((r) => r.startsWith(w.bad + ' bad responses '))) ||
      new Set(w.flags).size !== w.flags.length
    ) {
      throw new Error('Invalid warm-up measurement');
    }
    if (w.verdict === 'fail') reasons.push('warmup ' + (i + 1) + ' failed');
  }
  for (const kind of fixed) {
    for (const reason of assess(trial[kind], kind).reasons) reasons.push(kind + ': ' + reason);
  }
  const c = trial.capacity;
  let lower = 0, upper = Infinity;
  const probes = c.steps.map((step) => {
    const probe = assess(step, 'capacity');
    const rate = step.rate!;
    if (rate <= lower || rate >= upper || upper / lower <= c.resolution) {
      throw new Error('Capacity search did not narrow the bracket');
    }
    if (step.verdict === 'pass') lower = rate;
    else upper = rate;
    return probe;
  });
  if (trial.status !== 'complete') throw new Error('Incomplete or invalid trial');
  const resolved = lower > 0 && upper / lower <= c.resolution * 1.001;
  const infra = probes.some((p) =>
    (p.rate === lower || p.rate === upper) && p.flags.includes('infra-limited')
  );
  const limitedBy = !resolved ? 'unknown' : infra ? 'infra' : 'app';
  if (
    (lower || null) !== c.passingRps || (upper === Infinity ? null : upper) !== c.failingRps ||
    resolved !== c.resolved || (resolved ? lower : null) !== c.capacityRps ||
    limitedBy !== c.limitedBy
  ) {
    throw new Error('Unproven capacity bracket');
  }
  if (!resolved) {
    // run.ts stops after 12 probes or when rounding makes the next probe
    // unusable. Missing the rest of a search is different from hitting a bound.
    const next = upper === Infinity
      ? lower * 1.25
      : !lower
      ? upper * 0.6
      : Math.sqrt(lower * upper);
    const rounded = next < 20 ? Math.round(next * 10) / 10 : Math.round(next);
    if (probes.length < 12 && rounded >= 1 && rounded !== lower && rounded !== upper) {
      throw new Error('Truncated capacity search');
    }
    reasons.push('Capacity search unresolved');
  } else if (infra) reasons.push('Capacity is infrastructure-limited');
  else if (lower < limits.minCapacity) reasons.push('Capacity below minimum');
  const throughput = trial.closed64.verdict === 'pass' ? trial.closed64.load.throughputRps : null;
  const p99Ms = trial.equal200.correct ? trial.equal200.load.latencyMs.P99 : null;
  if (throughput !== null && throughput < limits.minThroughput) {
    reasons.push('closed64 throughput below minimum');
  }
  if (p99Ms !== null && p99Ms > limits.maxP99) reasons.push('equal200 p99 above maximum');
  return {
    block: trial.block,
    capacity: c.capacityRps,
    passing: c.passingRps,
    failing: c.failingRps,
    limitedBy,
    probes,
    throughput,
    p99Ms,
    warmupDriftPct,
    caveats: caveats(trial),
    reasons,
    passed: !reasons.length,
  };
}

// Keep the identity of a rejected input even when a step could not be parsed.
// Do not print raw JSON, harness logs, bad response samples or error strings.
const header = pg18Trial.pick({
  run: true,
  app: true,
  block: true,
  evidence: true,
  planSha256: true,
  frameworkVersion: true,
  vcpu: true,
  appCpus: true,
  provenance: true,
  warmupDriftPct: true,
}).partial().extend({ status: z.enum(['complete', 'partially-invalid', 'error']).optional() });

/** A diagnostic is not a scored observation. */
export function describePg18Receipt(raw: string) {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return { diagnostic: 'Unreadable JSON' };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { diagnostic: 'Expected a receipt object' };
  }
  const details = Object.fromEntries(
    Object.entries(header.shape).map(([key, schema]) => [
      key,
      schema.safeParse(Reflect.get(input, key))
        .data,
    ]),
  );
  const parsed = pg18Trial.safeParse(input);
  if (!parsed.success) {
    return {
      ...details,
      caveats: caveats(notes.parse(input)),
      invalidFields: parsed.error.issues.slice(0, 8).map((i) => i.path.join('.')),
    };
  }
  return { ...details, caveats: caveats(parsed.data) };
}

/** Every block must pass. Malformed, mismatched or missing evidence is an error. */
export async function checkPg18Slo(
  receipts: readonly string[],
  options: z.input<typeof budgets>,
  analysis?: unknown,
) {
  const limits = budgets.parse(options);
  if (receipts.length !== limits.blocks) {
    throw new Error('Expected one receipt for each planned block');
  }
  if (!limits.screening && limits.blocks < 8) {
    throw new Error('Confirmation requires at least eight blocks');
  }
  if (limits.screening && analysis !== undefined) {
    throw new Error('Screening cannot use confirmation analysis');
  }
  const verified = limits.screening ? undefined : pg18Analysis.parse(analysis);
  const trials = receipts.map((raw) => ({ raw, trial: pg18Trial.parse(JSON.parse(raw)) })).sort((
    a,
    b,
  ) => a.trial.block - b.trial.block);
  if (verified) {
    const first = trials[0].trial;
    const selected = verified.selected.filter((s) =>
      s.cell === first.app + '/batteries/' + first.vcpu
    );
    if (
      verified.run !== first.run || verified.planSha256 !== first.planSha256 ||
      selected.length !== limits.blocks
    ) throw new Error('Mismatched confirmation analysis');
    for (const { trial, raw } of trials) {
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)),
      ).toHex();
      if (!selected.some((s) => s.block === trial.block && s.sha256 === digest)) {
        throw new Error('Receipt absent from confirmed selection');
      }
    }
  }
  // A selected replacement can have run after later-numbered blocks.
  // Check the physical intervals and logical block numbers independently.
  let previousEnd = 0;
  for (
    const { trial } of trials.toSorted((a, b) =>
      Date.parse(a.trial.startedAt) - Date.parse(b.trial.startedAt)
    )
  ) {
    const start = Date.parse(trial.startedAt), end = Date.parse(trial.finishedAt);
    if (start < previousEnd || end <= start) {
      throw new Error('Missing, duplicate or overlapping blocks');
    }
    previousEnd = end;
  }
  let identity: string | undefined;
  const blocks = trials.map(({ trial }, index) => {
    const {
      run,
      app,
      frameworkVersion,
      vcpu,
      appCpus,
      provenance,
      evidence,
      planSha256,
      capacity,
    } = trial;
    if (trial.block !== index + 1) throw new Error('Missing or duplicate blocks');
    if (
      limits.screening
        ? evidence !== 'screening' || planSha256 !== null || trial.warmup.length !== 4 ||
          capacity.resolution !== 1.10
        : evidence !== 'confirmation' || !planSha256 || capacity.resolution !== 1.05 ||
          trial.warmup.length !== 12
    ) {
      throw new Error('Unexpected evidence tier, plan or resolution');
    }
    const pins = JSON.stringify({
      run,
      app,
      frameworkVersion,
      vcpu,
      appCpus,
      provenance,
      planSha256,
      seed: trial.equal200.load.seed,
      resolution: capacity.resolution,
    });
    if (identity !== undefined && pins !== identity) throw new Error('Mismatched trial pins');
    identity = pins;
    try {
      return measure(trial, limits);
    } catch (error) {
      if (error instanceof Error) throw new Error('Block ' + trial.block + ': ' + error.message);
      throw error;
    }
  });
  const { run, app, frameworkVersion, vcpu, evidence, planSha256, provenance } = trials[0].trial;
  return {
    run,
    app,
    frameworkVersion,
    vcpu,
    evidence,
    planSha256,
    provenance,
    limits,
    blocks,
    passed: blocks.every((b) => b.passed),
  };
}
