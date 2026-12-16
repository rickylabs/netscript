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

function validateStep(step: Pg18Trial['closed64'], kind: typeof step.kind, seed: number) {
  const { load, ledger, rate } = step;
  // Go's last response timestamp excludes worker teardown. In open loop the
  // last scheduled send is one interval before the nominal end. UnixMicro
  // conversion plus floating-point subtraction can cost up to two microseconds.
  const toleranceMs = 0.002;
  const elapsed = load.endedUnixMs - load.startedUnixMs;
  const minimum = load.durationSec * 1000 - (rate ? 1000 / rate + toleranceMs : 0);
  const busy = step.foreign.loadBusyPct;
  if (
    step.window.from !== load.startedUnixMs || step.window.to !== load.endedUnixMs ||
    elapsed < minimum || elapsed > load.elapsedSec * 1000 + toleranceMs ||
    load.peakConnections > load.connectionCap || load.peakConnections > load.connectionsOpened ||
    Math.abs(step.foreign.loadCpuPct - Math.max(0, busy - load.generatorCpuPct)) > 1e-6 ||
    (step.verdict === 'pass' ? step.reasons.length !== 0 : step.reasons.length !== 1 ||
      !step.reasons[0].endsWith('% of requests over 100 ms'))
  ) throw new Error('Contradictory ' + kind + ' window, connections, flags or load CPU');
  const writes = load.perOperation;
  if (
    Object.values(writes).some((op) => op.requests !== op.ok) ||
    Object.values(writes).reduce((n, op) => n + op.ok, 0) !== load.ok ||
    step.kind !== kind || load.seed !== seed || load.requests !== load.ok ||
    load.okInWindow > load.ok || load.over100Ms > load.ok ||
    load.throughputRps !== load.okInWindow / load.durationSec ||
    ledger.created !== writes.create.ok || ledger.deleted !== writes.delete.ok ||
    ledger.audited.created !== writes.create.ok || ledger.audited.updated !== writes.update.ok ||
    ledger.audited.deleted !== writes.delete.ok
  ) throw new Error(`Inconsistent ${kind} counts`);
  if (kind === 'closed64') {
    if (
      step.verdict !== 'pass' || load.mode !== 'closed' || load.connectionCap !== 64 ||
      rate !== null || load.targetRps !== null
    ) {
      throw new Error('Invalid closed64 step');
    }
    return;
  }
  const passed = load.over100Ms * 100 <= load.requests;
  if (
    !rate || load.connectionCap !== 512 || load.mode !== 'open' || load.targetRps !== rate ||
    load.unsent !== 0 ||
    load.scheduled !== rate * load.durationSec || load.requests !== load.scheduled ||
    (kind === 'equal200' && rate !== 200) || (kind === 'equal50' && rate !== 50) ||
    (step.verdict === 'pass') !== passed || (kind !== 'capacity' && !passed)
  ) {
    throw new Error(`Invalid ${kind} open-loop rate or SLO`);
  }
}

function measure(trial: Pg18Trial) {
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
  const seed = trial.equal200.load.seed;
  for (const kind of ['closed64', 'equal50', 'equal200'] as const) {
    validateStep(trial[kind], kind, seed);
  }
  const c = trial.capacity;
  let lower = 0, upper = Infinity;
  for (const step of c.steps) {
    validateStep(step, 'capacity', seed);
    const rate = step.rate!;
    if (rate <= lower || rate >= upper) {
      throw new Error('Capacity search did not narrow the bracket');
    }
    if (step.verdict === 'pass') lower = rate;
    else upper = rate;
  }
  if (
    lower !== c.passingRps || upper !== c.failingRps || lower !== c.capacityRps ||
    upper / lower > c.resolution * 1.001
  ) {
    throw new Error('Unproven capacity bracket');
  }
  return {
    block: trial.block,
    capacity: lower,
    failing: upper,
    throughput: trial.closed64.load.throughputRps,
    p99Ms: trial.equal200.load.latencyMs.P99,
  };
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
  let previousEnd = 0;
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
    const start = Date.parse(trial.startedAt), end = Date.parse(trial.finishedAt);
    if (trial.block !== index + 1 || start < previousEnd || end <= start) {
      throw new Error('Missing, duplicate or overlapping blocks');
    }
    previousEnd = end;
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
    const sample = measure(trial);
    const passed = sample.capacity >= limits.minCapacity &&
      sample.throughput >= limits.minThroughput && sample.p99Ms <= limits.maxP99;
    return { ...sample, passed };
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
