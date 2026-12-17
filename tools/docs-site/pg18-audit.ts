// This is the closed December screening cohort. Require a new selection and
// review before replacing any of its three sources. Keep all inputs private.
const digests = {
  index: '0c0e478d6e0cb1c4215b91996e3a3d0c351b4211c6cc6a7cdd107c0e706b11c7',
  checkpoint: 'f7af13335aa24f6d07372bdc884c7850d7a4ce3209147439e44f906708f19ee2',
  audit: '36adb3d065c794590effcbbd9bb5d538c32bf73e38f10fa6ccce1d99aff87501',
};

type Flag = 'infra-limited' | 'load-cores-busy';
type Observation = { receipt: string; sha256: string; closed64Rps: number; p99Ms: number };
type Step = {
  kind: 'closed64' | 'equal50' | 'equal200' | 'capacity';
  rate: number | null;
  verdict: 'fail' | 'pass';
  flags: Flag[];
  reasons: string[];
  networkErrors: number;
};
type Trial = Observation & {
  selected: boolean;
  resolved: boolean;
  steps: Step[];
  warmupFlags: Flag[][];
  warmupNonPass: number;
};
type Range = { min: number; median: number; max: number };
type AuditRow = {
  cell: string;
  group: string;
  bothRuns: { closed64Rps: Range; p99Ms: Range };
  trials: Trial[];
};
type Verified = {
  app: string;
  mode: string;
  vcpu: number;
  counted: (Observation & { flags: Flag[]; capacityBoundsRps: number[]; warmupSec: number })[];
  bestRun: { receipt: string };
};

function sameRange(r: Range, values: number[]) {
  return r.median === values[0] && r.min === values[1] && r.max === values[2];
}

// Never serialize unstructured reasons, receipt names, hashes or whole metrics.
function publicStep(s: Step) {
  const over = s.reasons.find((v) => v.endsWith('% of requests over 100 ms'));
  const backlog = s.reasons.map((reason) => reason.match(/^(\d+) events pending after (\d+) ms$/))
    .find(Boolean);
  const unsent = s.reasons.find((v) => v.endsWith(' requests never sent'));
  return {
    kind: s.kind,
    rate: s.rate,
    passed: s.verdict === 'pass',
    flags: s.flags,
    overPct: over ? Number.parseFloat(over) : undefined,
    unsent: unsent ? Number.parseInt(unsent) : undefined,
    timeouts: s.networkErrors || undefined,
    backlog: backlog ? { events: Number(backlog[1]), elapsedMs: Number(backlog[2]) } : undefined,
    unreconciled: s.reasons.some((reason) => reason.startsWith('writes do not reconcile')) ||
      undefined,
  };
}

export type TrialPair = {
  selected: boolean;
  rps: number;
  p99: number;
  flags: Flag[];
  warmupSec: number;
  warmupFlags: Flag[][];
  capacity: number[];
  steps: {
    kind: Step['kind'];
    rate: number | null;
    passed: boolean;
    flags: Flag[];
    overPct?: number;
    unsent?: number;
    timeouts?: number;
    backlog?: { events: number; elapsedMs: number };
    unreconciled?: boolean;
  }[];
}[];

function observations(row: Verified, audit: AuditRow): TrialPair {
  if (audit.trials.length !== 2 || audit.trials.filter((t) => t.selected).length !== 1) {
    throw Error('Expected one selected trial in a pair');
  }
  return row.counted.map((t) => {
    const trial = audit.trials.find((x) => x.receipt === t.receipt);
    if (
      !trial?.resolved || trial.warmupNonPass || trial.sha256 !== t.sha256 ||
      trial.closed64Rps !== t.closed64Rps ||
      trial.p99Ms !== t.p99Ms || trial.selected !== (t.receipt === row.bestRun.receipt) ||
      trial.steps.some((s) => s.kind === 'closed64' && s.verdict !== 'pass')
    ) {
      throw Error('Mismatched counted observation for ' + audit.cell);
    }
    return {
      selected: trial.selected,
      rps: trial.closed64Rps,
      p99: trial.p99Ms,
      flags: t.flags,
      warmupSec: t.warmupSec,
      warmupFlags: trial.warmupFlags,
      capacity: t.capacityBoundsRps,
      steps: trial.steps.filter((s) => s.kind !== 'closed64').map(publicStep),
    };
  });
}

type PublicCell = {
  id: string;
  mode: string;
  cpu: string;
  driverOnly: boolean;
  values: Record<string, number[]>;
  failures?: Record<string, number>;
  runs?: TrialPair;
};

export async function attachScreening(
  index: string,
  checkpoint: string,
  audit: string,
  cells: PublicCell[],
): Promise<void> {
  for (const [key, input] of Object.entries({ index, checkpoint, audit })) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    if (new Uint8Array(hash).toHex() !== digests[key as keyof typeof digests]) {
      throw Error('Unverified screening input: ' + key);
    }
  }
  const verified = JSON.parse(checkpoint);
  const details = JSON.parse(audit);
  const rows: Verified[] = [...verified.rows, ...verified.supplementalWithoutOrm];
  const byId = new Map<string, AuditRow>(details.cells.map((c: AuditRow) => [c.cell, c]));
  if (
    details.snapshotSha256 !== digests.checkpoint || details.indexSha256 !== digests.index ||
    details.receipts !== 180 || verified.rows.length !== 78 ||
    verified.supplementalWithoutOrm.length !== 12 ||
    verified.pending.length || cells.length !== rows.length || byId.size !== rows.length
  ) {
    throw Error('Incomplete screening audit');
  }
  for (const c of cells) {
    const id = [c.id, c.mode, c.cpu].join('/');
    const row = rows.find((r) => r.app === c.id && r.mode === c.mode && String(r.vcpu) === c.cpu);
    const entry = byId.get(id);
    if (
      !row || !entry || entry.group !== (c.driverOnly ? 'supplemental' : 'main') ||
      !sameRange(entry.bothRuns.closed64Rps, c.values.throughput64Rps) ||
      !sameRange(entry.bothRuns.p99Ms, c.values.p99MsAt64Connections)
    ) {
      throw Error('Unverified range for ' + id);
    }
    byId.delete(id);
    c.runs = observations(row, entry);
    for (const rate of [50, 200]) {
      const misses = c.runs.filter((t) =>
        t.steps.some((s) => s.kind === 'equal' + rate && !s.passed)
      );
      // The audit records exceptions. A clean step needs the corresponding
      // measured two-run latency range before we can call it a pass.
      if (
        (!misses.length && !c.values['p99MsAt' + rate + 'Rps']) ||
        misses.length !== (c.failures?.[rate] ?? 0)
      ) {
        throw Error('Fixed-rate evidence disagrees for ' + id);
      }
    }
  }
}
