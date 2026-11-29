import { assert, assertEquals } from '@std/assert';
import {
  type AtomicCheck,
  type AtomicMutation,
  type AtomicResult,
  DenoKvAdapter,
  type KvKey,
} from '@netscript/kv';
import { isQueueReceiptRetainedError, type MessageContext } from '@netscript/queue';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { getWorkerSettlementHealth } from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

type Nack = { requeue?: boolean; preserveDeliveryCount?: boolean };
const HANDBACK: Nack = { requeue: true, preserveDeliveryCount: true };
const isIdempotency = (key: KvKey, kind?: string) =>
  key[0] === 'workers' && key[1] === 'idempotency' && (kind === undefined || key[2] === kind);

/** Durable KV with switchable settlement faults. */
class Round10FaultKv extends DenoKvAdapter {
  appliedFails = false;
  quarantineFails = false;
  completeFails = false;
  cleanupFails = false;

  override set(key: KvKey, value: unknown, options?: { expireIn?: number }): Promise<void> {
    const status = typeof value === 'object' && value !== null && 'status' in value
      ? value.status
      : undefined;
    if (key[1] === 'executions') {
      if (this.quarantineFails && status === 'quarantined') {
        return Promise.reject(new Error('quarantine row write refused'));
      }
      if (this.completeFails && status === 'completed') {
        return Promise.reject(new Error('execution completion refused'));
      }
    }
    return super.set(key, value, options);
  }

  override atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    const touches = (type: 'set' | 'delete', kind: string) =>
      mutations.some((m) => m.type === type && isIdempotency(m.key, kind));
    if (this.appliedFails && touches('set', 'pending-complete')) {
      return Promise.reject(new Error('applied mark refused'));
    }
    if (this.quarantineFails && touches('set', 'quarantined')) {
      return Promise.reject(new Error('quarantine refused'));
    }
    if (this.cleanupFails && touches('delete', 'pending-complete')) {
      return Promise.reject(new Error('guard cleanup refused'));
    }
    return super.atomic(checks, mutations);
  }
}

async function withKv(
  run: (raw: Deno.Kv, adapters: () => Round10FaultKv, other: Round10FaultKv) => Promise<void>,
) {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r10-' });
  const raw = await Deno.openKv(`${dir}/kv.sqlite`);
  const otherRaw = await Deno.openKv(`${dir}/other.sqlite`);
  const shared = new Round10FaultKv(raw);
  try {
    await run(raw, () => shared, new Round10FaultKv(otherRaw));
  } finally {
    raw.close();
    otherRaw.close();
    await Deno.remove(dir, { recursive: true });
  }
}

function receipt(messageId: string, nacks: Nack[]): MessageContext {
  return {
    messageId,
    deliveryCount: 1,
    enqueuedAt: new Date(),
    headers: {},
    ack: () => Promise.resolve(),
    nack: (opts = {}) => {
      nacks.push(opts);
      return Promise.resolve();
    },
  };
}

/** Execution store whose row disappears after the next read, or inside the next completion. */
class VanishingExecutionState extends KvExecutionState {
  vanishAfterRead = false;
  vanishOnComplete = false;
  failReads = false;
  /** Runs once after the next read, e.g. to expire a marker at exactly that point. */
  afterRead?: () => Promise<void>;

  override async get(executionId: string) {
    if (this.failReads) throw new Error('execution read refused');
    const row = await super.get(executionId);
    const afterRead = this.afterRead;
    this.afterRead = undefined;
    await afterRead?.();
    if (row && this.vanishAfterRead) {
      this.vanishAfterRead = false;
      await this.delete(executionId);
    }
    return row;
  }

  override async complete(...args: Parameters<KvExecutionState['complete']>) {
    if (this.vanishOnComplete) {
      this.vanishOnComplete = false;
      await this.delete(args[0]);
    }
    return await super.complete(...args);
  }
}

/** Collect structured settlement log lines written at `level` while `run` executes. */
async function captureLogs(level: 'warn' | 'error', run: () => Promise<unknown>) {
  const original = console[level];
  const lines: string[] = [];
  console[level] = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  try {
    await run();
  } finally {
    console[level] = original;
  }
  return lines;
}

function worker(
  concept: 'job' | 'task',
  idempotencyKv: Round10FaultKv,
  executionKv: Round10FaultKv,
  calls: string[],
  appliedTtlMs = 0,
) {
  const id = `r10-${concept}`;
  const idempotency = new KvWorkerIdempotencyStore({ kv: idempotencyKv, appliedTtlMs });
  const executionState = new VanishingExecutionState({ kv: executionKv, workerId: id });
  const ctx: WorkerDispatchContext = {
    ...recoveryContext(idempotency, {
      execute: (_def, opts) => {
        const env = opts.env as Record<string, string> | undefined;
        const encoded = env?.TASK_PAYLOAD ?? env?.JOB_PAYLOAD;
        calls.push(encoded ? (JSON.parse(encoded) as { marker: string }).marker : '?');
        return Promise.resolve({ success: true, duration: 1, result: {} });
      },
    }),
    executionState,
  };
  /** Deliver through the queue with `messageId`, or invoke directly (no receipt) when `nacks` is null. */
  const deliver = (messageId: string, nacks: Nack[] | null = []) => {
    const common = {
      topic: `${concept}s`,
      triggeredBy: 'queue',
      idempotencyKey: `reusable-${concept}`,
      payload: { marker: messageId },
    } as const;
    const queued = nacks ? receipt(messageId, nacks) : undefined;
    return concept === 'job'
      ? processWorkerJob(ctx, { ...common, jobId: id }, queued)
      : processWorkerTask(ctx, { ...common, taskId: id }, queued);
  };
  const rows = (status: 'running' | 'completed') =>
    executionState.listByStatus(status, { concept });
  return { idempotency, executionState, deliver, rows };
}

async function list(raw: Deno.Kv, kind: string): Promise<Deno.KvEntry<unknown>[]> {
  const rows: Deno.KvEntry<unknown>[] = [];
  for await (const row of raw.list({ prefix: ['workers', 'idempotency', kind] })) rows.push(row);
  return rows;
}

/** Message ids that hold a settled-receipt record (the key part is `JSON.stringify([key, id])`). */
async function receiptOwners(raw: Deno.Kv): Promise<string[]> {
  return (await list(raw, 'settled-receipt')).map((r) => JSON.parse(String(r.key.at(-1)))[1]);
}

for (const concept of ['job', 'task'] as const) {
  Deno.test(`Round-10 Finding 3: a latch whose execution row vanished is quarantined, never settled (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls);
      kv().appliedFails = true;
      kv().quarantineFails = true;
      const error = await w.deliver('M').then(() => undefined, (e: unknown) => e);
      assert(isQueueReceiptRetainedError(error));
      const [running] = await w.rows('running');
      assert(running, 'M is latched with a running row');
      await w.executionState.delete(running.id); // an operator removes the row
      kv().appliedFails = false;
      kv().quarantineFails = false;

      const logged = await captureLogs('error', () => w.deliver('M'));
      const event = logged.find((line) => line.includes('"worker.settlement.quarantined"'));
      assert(event?.includes('"reason":"post_effect_execution_missing"'), `${concept}: ${event}`);
      assertEquals(getWorkerSettlementHealth(w.idempotency).unpersistedEffectLatches, 0);
      assertEquals((await list(raw, 'settled-receipt')).length, 0, `${concept}: never settled`);
      const quarantines = await list(raw, 'quarantined');
      assertEquals(quarantines.map((q) => (q.value as { reason: string }).reason), [
        'post_effect_execution_missing',
      ]);
      await w.deliver('M');
      assertEquals(calls, ['M'], `${concept}: M never runs again`);
      // Round 12: a status-read failure on a later delivery reports the stored reason.
      w.executionState.failReads = true;
      const retained = await w.deliver('M').then(() => undefined, (e: unknown) => e);
      assert(isQueueReceiptRetainedError(retained));
      const context = (retained as { context?: Record<string, unknown> }).context;
      assertEquals(context?.reason, 'post_effect_execution_missing');
    });
  });

  Deno.test(`Round-10 Finding 4: an orphaned guard left by retention never blocks new work (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls);
      kv().cleanupFails = true;
      await w.deliver('M'); // completes, but the guard survives the failed cleanup
      kv().cleanupFails = false;
      assertEquals((await list(raw, 'pending-complete')).length, 1);
      const [completed] = await w.rows('completed');
      await w.executionState.delete(completed.id); // retention removes the terminal row

      const nacks: Nack[] = [];
      await w.deliver('N', nacks);
      assertEquals(nacks, [], `${concept}: N must not be handed back`);
      assertEquals(calls, ['M', 'N']);
      assertEquals((await list(raw, 'pending-complete')).length, 0);
      // Round 11: the retired guard fences M's own receipt; it never blocks N.
      assertEquals(await receiptOwners(raw), ['M']);
    });
  });

  Deno.test(`Round-10 Finding 5: a warm cached pending completion yields to durable receipt proof (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const a = worker(concept, kv(), kv(), calls);
      // Case (a): A's applied mark is durable but its completion fails, so A caches M as pending.
      kv().completeFails = true;
      const first: Nack[] = [];
      await a.deliver('M', first);
      assertEquals(first, [HANDBACK]);
      kv().completeFails = false;

      // A peer over another handle to the same database settles M durably.
      const peerKv = new Round10FaultKv(raw); // same data, separate recovery scope and tracker
      const peer = worker(concept, peerKv, kv(), calls);
      await peer.deliver('M');
      const [completed] = await a.rows('completed');
      assert(completed, 'the peer completed M');
      await a.executionState.delete(completed.id); // retention later removes the terminal row

      const again: Nack[] = [];
      await a.deliver('M', again);
      assertEquals(again, [], `${concept}: A must accept the durably settled receipt`);
      assertEquals(calls, ['M']);
    });
  });

  Deno.test(`Round-11 Finding 1: retiring an orphan guard keeps the outstanding receipt fenced (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls);
      kv().completeFails = true;
      const first: Nack[] = [];
      await w.deliver('M', first);
      assertEquals(first, [HANDBACK], 'Case (a): M stays outstanding');
      kv().completeFails = false;
      kv().cleanupFails = true;
      const helper: Nack[] = [];
      await w.deliver('N', helper); // N completes M's row, but cannot retire M's guard
      assertEquals(helper, [HANDBACK]);
      kv().cleanupFails = false;
      const [completed] = await w.rows('completed');
      assert(completed, "N completed M's row");
      await w.executionState.delete(completed.id); // retention removes the terminal row

      const warned = await captureLogs('warn', () => w.deliver('N'));
      assert(warned.some((line) => line.includes('"worker.settlement.execution_missing"')));
      assertEquals(calls, ['M', 'N'], `${concept}: the released key runs N`);
      await w.deliver('M'); // the original receipt is redelivered later
      assertEquals(calls, ['M', 'N'], `${concept}: M never runs again`);
      assertEquals(await receiptOwners(raw), ['M']);
    });
  });

  Deno.test(`Round-11 Finding 2: a Case (a) row deleted before redelivery fences its receipt (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls);
      kv().completeFails = true;
      await w.deliver('M');
      kv().completeFails = false;
      const [running] = await w.rows('running');
      await w.executionState.delete(running.id); // an operator removes the running row

      const again: Nack[] = [];
      const warned = await captureLogs('warn', () => w.deliver('M', again));
      assertEquals(again, [], `${concept}: nothing left to repair, so no handback`);
      assert(warned.some((line) => line.includes('"worker.settlement.execution_missing"')));
      const health = getWorkerSettlementHealth(w.idempotency);
      assertEquals(health.lastIncident?.failureClass, 'execution_missing');
      assertEquals((await list(raw, 'pending-complete')).length, 0);
      await w.deliver('M');
      await w.deliver('N');
      assertEquals(calls, ['M', 'N'], `${concept}: M is fenced and the key stays open`);
    });
  });

  Deno.test(`Round-11 Finding 2: a row that vanishes during repair is never reported repaired (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls);
      kv().completeFails = true;
      await w.deliver('M');
      kv().completeFails = false;
      w.executionState.vanishAfterRead = true; // gone after the status read, before complete()

      const warned = await captureLogs('warn', () => w.deliver('M'));
      assert(warned.some((line) => line.includes('"worker.settlement.execution_missing"')));
      const health = getWorkerSettlementHealth(w.idempotency);
      assertEquals(health.repairedCompletions, 0, `${concept}: nothing was completed`);
      assertEquals(health.lastIncident?.failureClass, 'execution_missing');
      assertEquals((await w.rows('completed')).length, 0);
      await w.deliver('M');
      assertEquals(calls, ['M']);
      assertEquals(await receiptOwners(raw), ['M']);
    });
  });

  Deno.test(`Round-11 Finding 2: a row deleted during initial completion fences the receipt (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls);
      w.executionState.vanishOnComplete = true;

      const warned = await captureLogs('warn', () => w.deliver('M'));
      assert(warned.some((line) => line.includes('"worker.settlement.execution_missing"')));
      assertEquals(await receiptOwners(raw), ['M']);
      assertEquals((await list(raw, 'pending-complete')).length, 0);
      await w.deliver('M'); // a duplicate native delivery of the same receipt
      await w.deliver('N');
      assertEquals(calls, ['M', 'N'], `${concept}: M never runs again; N is new work`);
    });
  });

  Deno.test(`Round-12 Finding 1: a live applied marker fences its receipt when the guard is gone (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls, 60_000);
      await w.deliver('M'); // completes and clears its guard; the applied marker stays live
      const [completed] = await w.rows('completed');
      await w.executionState.delete(completed.id); // retention removes the terminal row

      const warned = await captureLogs('warn', () => w.deliver('N'));
      assert(warned.some((line) => line.includes('"worker.settlement.execution_missing"')));
      assertEquals(
        await receiptOwners(raw),
        ['M'],
        `${concept}: the warning is backed by a record`,
      );
      for (const marker of await list(raw, 'applied')) await raw.delete(marker.key); // TTL expiry
      await w.deliver('M'); // the original receipt is delivered again
      assertEquals(calls, ['M'], `${concept}: M never runs again`);
    });
  });

  Deno.test(`Round-12 Finding 4: a restarted direct invocation never re-runs a missing row's effect (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const first = worker(concept, kv(), kv(), calls);
      kv().completeFails = true;
      const failed = await first.deliver('M', null).then(() => undefined, (e: unknown) => e);
      assert(failed instanceof Error, 'the direct completion error reaches the caller');
      kv().completeFails = false;
      const [running] = await first.rows('running');
      await first.executionState.delete(running.id); // removed before the retry's repair read

      // A new process: fresh handles to the same database, so no in-process state survives.
      const restarted = worker(concept, new Round10FaultKv(raw), new Round10FaultKv(raw), calls);
      await restarted.deliver('M', null);
      assertEquals(calls, ['M'], `${concept}: the identical direct retry never re-runs M`);
      assertEquals((await list(raw, 'pending-complete')).length, 0);
    });
  });

  Deno.test(`Round-13: the receipt fence holds when the applied marker expires during repair (${concept})`, async () => {
    await withKv(async (raw, kv) => {
      const calls: string[] = [];
      const w = worker(concept, kv(), kv(), calls, 60_000);
      await w.deliver('M'); // completes and clears its guard; the applied marker stays live
      const [completed] = await w.rows('completed');
      await w.executionState.delete(completed.id); // retention removes the terminal row
      // N's claim sees M's marker; the marker then expires right after N's repair read.
      w.executionState.afterRead = async () => {
        for (const marker of await list(raw, 'applied')) await raw.delete(marker.key);
      };

      await w.deliver('N');
      assertEquals(await receiptOwners(raw), ['M'], `${concept}: the claim's owner is fenced`);
      await w.deliver('M'); // the original receipt is delivered again
      assertEquals(calls, ['M'], `${concept}: M never runs again`);
    });
  });
}
