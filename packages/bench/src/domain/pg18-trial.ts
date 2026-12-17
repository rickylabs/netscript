/** Fields read from a PG18 matrix 2.2.0 Batteries receipt. */
import { z } from 'zod';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const image = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const nonempty = z.string().min(1);
const rate = z.int().positive();
const count = z.int().nonnegative();
const offered = z.number().positive();
const flag = z.union([
  z.enum(['restarted-before-step', 'infra-limited', 'load-cores-busy']),
  z.string().regex(/^connections-(?:3[3-9]|[4-9]\d|[1-9]\d{2,})-once$/),
]);
const outcome = z.object({
  verdict: z.enum(['pass', 'fail', 'invalid']),
  flags: z.array(flag),
  reasons: z.array(nonempty),
});
const operation = z.object({ requests: count, ok: count, networkErrors: count });
const profile = z.enum(['closed64', 'equal50', 'equal200', 'capacity']);
const step = outcome.extend({
  kind: profile,
  rate: offered.nullable(),
  correct: z.boolean(),
  window: z.object({ from: z.number(), to: z.number() }),
  foreign: z.object({
    loadBusyPct: z.number().nonnegative(),
    loadCpuPct: z.number().nonnegative(),
  }),
  drainMs: count,
  connections: z.object({ max: count, samples: count, longestOver: count }),
  infraCpuPct: z.number().nonnegative(),
  load: z.object({
    mode: z.enum(['open', 'closed']),
    startedUnixMs: z.number().positive(),
    endedUnixMs: z.number().positive(),
    seed: z.literal(20261215),
    durationSec: z.literal(20),
    targetRps: offered.nullable(),
    scheduled: rate.optional(),
    requests: rate,
    ok: count,
    okInWindow: count,
    networkErrors: count,
    bad: count,
    unsent: count.optional(),
    over100Ms: z.int().nonnegative(),
    disposableExhausted: z.boolean(),
    generatorCpuPct: z.number().nonnegative(),
    elapsedSec: z.number().positive(),
    connectionCap: rate,
    peakConnections: count,
    connectionsOpened: count,
    throughputRps: z.number().nonnegative(),
    latencyMs: z.object({ P99: z.number().positive() }),
    perOperation: z.strictObject({
      list: operation,
      detail: operation,
      create: operation,
      update: operation,
      delete: operation,
    }),
  }),
  ledger: z.object({
    created: count,
    deleted: count,
    audited: z.object({ created: count, updated: count, deleted: count }),
    missing: count,
    extra: count,
    duplicates: count,
    untraced: count,
    sharedTraces: count,
    dead: count,
    pending: count,
  }),
});

/** Parse the consumed fields only. Keep all thresholds explicit at the CLI boundary. */
export const pg18Trial = z.object({
  schemaVersion: z.literal('2.2.0'),
  run: nonempty,
  block: rate,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  status: z.enum(['complete', 'partially-invalid']),
  evidence: z.enum(['screening', 'confirmation']),
  planSha256: digest.nullable(),
  app: nonempty,
  mode: z.literal('batteries'),
  workload: z.literal('batteries/1.0.0'),
  preview: z.literal(false),
  variant: z.literal('default'),
  dataLayer: z.literal('full-orm'),
  frameworkVersion: nonempty,
  vcpu: z.union([z.literal(1), z.literal(2), z.literal(4)]),
  appCpus: nonempty,
  provenance: z.object({
    revision: nonempty,
    dirty: z.boolean(),
    sourceSha256: digest,
    suiteSha256: digest,
    imageId: image,
    loadgenImageId: image,
    infraImages: z.object({
      db: z.object({ id: image }),
      redis: z.object({ id: image }),
      otel: z.object({ id: image }),
    }),
    cpu: nonempty,
    governor: nonempty,
    kernel: nonempty,
    docker: nonempty,
    denoHarness: nonempty,
  }),
  profileOrder: z.array(profile).length(4),
  warmup: z.array(outcome.extend({ rps: z.number().nonnegative(), bad: count })),
  warmupDriftPct: z.number().nullable(),
  closed64: step,
  equal50: step,
  equal200: step,
  capacity: z.object({
    resolved: z.boolean(),
    limitedBy: z.enum(['app', 'infra', 'unknown']),
    resolution: z.number().gt(1).max(1.1),
    passingRps: offered.nullable(),
    failingRps: offered.nullable(),
    capacityRps: offered.nullable(),
    steps: z.array(step).min(1).max(12),
  }),
});

/** Validated trial with the matrix's build, hardware and workload pins. */
export type Pg18Trial = z.infer<typeof pg18Trial>;

/** Confirmation runs are selected by the matrix harness after fault adjudication. */
export const pg18Analysis = z.object({
  run: nonempty,
  planSha256: digest,
  complete: z.literal(true),
  problems: z.array(z.string()).length(0),
  selected: z.array(z.object({ cell: nonempty, block: rate, sha256: digest })),
});
