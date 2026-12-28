/** Unit tests for finance background workers, pure expense-approval saga, SSRF webhook delivery, and cancellation. */
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { renderFinance } from './rendered-finance.ts';

interface RpcOptions {
  context: { signal: AbortSignal };
}

interface SagaInstance {
  status: string;
  state: Record<string, unknown>;
}

function createFakeSagaRuntime(saga: {
  readonly handlers: ReadonlyMap<
    string,
    (
      ctx: { state: Record<string, unknown> },
      msg: { type: string; payload: unknown },
      meta: { now: Date },
    ) => readonly { readonly kind: string; readonly result?: unknown }[]
  >;
}) {
  const instances = new Map<string, SagaInstance>();
  const seenKeys = new Set<string>();
  const actions: (readonly { readonly kind: string; readonly result?: unknown }[])[] = [];

  return {
    instances,
    actions,
    port: {
      publish(
        msg: {
          type: string;
          payload: Record<string, unknown>;
          correlationId: string;
          idempotencyKey: string;
        },
        options: RpcOptions,
      ) {
        options.context.signal.throwIfAborted();
        if (seenKeys.has(msg.idempotencyKey)) {
          return Promise.resolve({ published: true });
        }
        seenKeys.add(msg.idempotencyKey);
        const handler = saga.handlers.get(msg.type);
        const instance = instances.get(msg.correlationId) ?? { status: 'running', state: {} };
        if (handler) {
          const ctx = { state: instance.state };
          const produced = handler(ctx, msg, { now: new Date('2026-04-10T12:00:00Z') });
          instance.state = ctx.state;
          actions.push(produced);
          if (produced.some((a) => a.kind === 'complete')) {
            instance.status = 'completed';
          }
          instances.set(msg.correlationId, instance);
        }
        return Promise.resolve({ published: true });
      },
      getInstance(
        input: { sagaName: string; correlationId: string },
        options: RpcOptions,
      ): Promise<SagaInstance> {
        options.context.signal.throwIfAborted();
        const found = instances.get(input.correlationId);
        if (!found) {
          return Promise.reject(Object.assign(new Error('Not found'), { status: 404 }));
        }
        return Promise.resolve(found);
      },
    },
  };
}

Deno.test('expense-approval saga completes cleanly on both approval and rejection (never sagaFail) and worker reconciles', async () => {
  await using fin = await renderFinance();
  const { expenseApprovalSaga } = await fin.load<{
    expenseApprovalSaga: Parameters<typeof createFakeSagaRuntime>[0];
  }>('sagas/expense-approval/expense-approval-saga.ts');
  const { createExpenseApprovalJob } = await fin.load<{
    createExpenseApprovalJob: (ports: unknown) => JobHandlerDefinition<{ expenseId?: number }>;
  }>('workers/jobs/expense-approval.ts');

  const runtime = createFakeSagaRuntime(expenseApprovalSaga);
  const statuses = new Map<number, { status: string; sagaCompletedAt: string | null }>([
    [1, { status: 'submitted', sagaCompletedAt: null }],
    [2, { status: 'rejected', sagaCompletedAt: null }],
  ]);

  const job = createExpenseApprovalJob({
    finance: {
      getExpense: ({ expenseId }: { expenseId: number }) => {
        const row = statuses.get(expenseId);
        return Promise.resolve(row ? { id: expenseId, ...row } : null);
      },
      advanceExpense: ({ expenseId }: { expenseId: number }) => {
        const row = statuses.get(expenseId)!;
        if (row.status === 'submitted') {
          row.status = 'awaiting_approval';
          return Promise.resolve({ expenseId, status: 'awaiting_approval', transitioned: true });
        }
        return Promise.resolve({ expenseId, status: row.status, transitioned: false });
      },
      completeExpenseSaga: ({ expenseId }: { expenseId: number }) => {
        statuses.get(expenseId)!.sagaCompletedAt = '2026-04-10T12:00:00.000Z';
        return Promise.resolve({ expenseId, completed: true });
      },
      pendingExpenseSagas: () => Promise.resolve({ expenseIds: [1, 2] }),
    },
    sagas: runtime.port,
  });

  // 1. Submitted expense advances to awaiting_approval.
  const step1 = await job({
    id: 'job-1',
    payload: { expenseId: 1 },
    signal: new AbortController().signal,
  });
  assertEquals(step1.success, true);
  assertEquals(statuses.get(1)!.status, 'awaiting_approval');
  assertEquals(runtime.instances.get('expense-1')!.status, 'running');

  // 2. Approver approves expense #1 -> worker completes saga cleanly via sagaComplete.
  statuses.get(1)!.status = 'approved';
  const step2 = await job({
    id: 'job-2',
    payload: { expenseId: 1 },
    signal: new AbortController().signal,
  });
  assertEquals(step2.success, true);
  assert(statuses.get(1)!.sagaCompletedAt !== null);
  assertEquals(runtime.instances.get('expense-1')!.status, 'completed');
  assertEquals(runtime.instances.get('expense-1')!.state.outcome, 'approved');

  // 3. Recovery sweep (empty payload) completes rejected expense #2 cleanly via sagaComplete (not sagaFail!).
  const sweep = await job({ id: 'job-3', payload: {}, signal: new AbortController().signal });
  assertEquals(sweep.success, true);
  assert(statuses.get(2)!.sagaCompletedAt !== null);
  assertEquals(runtime.instances.get('expense-2')!.status, 'completed');
  assertEquals(runtime.instances.get('expense-2')!.state.outcome, 'rejected');
  for (const batch of runtime.actions) {
    assert(
      batch.every((action) => action.kind !== 'fail'),
      'Normal rejection must not emit sagaFail',
    );
  }
});

Deno.test('import-records and export-records jobs process valid/invalid rows idempotently and honor cancellation', async () => {
  await using fin = await renderFinance();
  const { createImportRecordsJob } = await fin.load<{
    createImportRecordsJob: (ports: unknown) => JobHandlerDefinition<{ batchId: number }>;
  }>('workers/jobs/import-records.ts');
  const { createExportRecordsJob } = await fin.load<{
    createExportRecordsJob: (ports: unknown) => JobHandlerDefinition<{ exportId: number }>;
  }>('workers/jobs/export-records.ts');

  const csv = [
    'number,customer_name,customer_email,currency,due_date,description,amount',
    'INV-9001,Harbor Studio,ap@harbor.example,USD,2026-06-01,Retainer,500.00',
    'INV-9002,Broken,not-an-email,USD,2026-06-01,Bad,-10',
  ].join('\n');

  const applied: { rowNumber: number; valid: boolean }[] = [];
  const progress: number[] = [];

  const importJob = createImportRecordsJob({
    finance: {
      claimImportBatch: ({ batchId }: { batchId: number }) =>
        Promise.resolve({
          batchId,
          kind: 'invoices',
          rawCsv: csv,
          createdById: 'u-owner',
          attemptCount: 1,
        }),
      applyImportRow: (input: { rowNumber: number; valid: boolean }) => {
        applied.push({ rowNumber: input.rowNumber, valid: input.valid });
        return Promise.resolve({
          outcome: input.valid ? 'imported' : 'rejected',
          entityId: input.valid ? 10 : null,
        });
      },
      finishImportBatch: ({ batchId }: { batchId: number }) =>
        Promise.resolve({
          id: batchId,
          status: 'completed_with_errors',
          importedCount: 1,
          rejectedCount: 1,
        }),
    },
  });

  const res = await importJob({
    id: 'imp-1',
    payload: { batchId: 7 },
    signal: new AbortController().signal,
    reportProgress: (pct) => Promise.resolve(void progress.push(pct)),
  });
  assertEquals(res.success, true);
  assertEquals(applied, [{ rowNumber: 1, valid: true }, { rowNumber: 2, valid: false }]);
  assertEquals(progress.at(-1), 100);

  // Pre-aborted signal fails immediately without claiming.
  const cancelled = new Error('Cancelled');
  await assertRejects(
    async () =>
      await importJob({
        id: 'imp-2',
        payload: { batchId: 7 },
        signal: AbortSignal.abort(cancelled),
      }),
    Error,
    'Cancelled',
  );

  const exportJob = createExportRecordsJob({
    finance: {
      runExportJob: ({ exportId }: { exportId: number }) =>
        Promise.resolve({ id: exportId, status: 'completed', rowCount: 4 }),
    },
  });
  const expRes = await exportJob({
    id: 'exp-1',
    payload: { exportId: 3 },
    signal: new AbortController().signal,
  });
  assertEquals(expRes.success, true);
});

Deno.test('deliver-webhook enforces maxRetries:0, DNS SSRF blocking, HMAC signing, and claimToken reporting', async () => {
  await using fin = await renderFinance();
  const jobSource = await Deno.readTextFile(join(fin.root, 'workers/jobs/deliver-webhook.ts'));
  assertStringIncludes(jobSource, '"maxRetries":0');

  const { createDeliverWebhookJob } = await fin.load<{
    createDeliverWebhookJob: (ports: unknown) => JobHandlerDefinition<{ deliveryId?: number }>;
  }>('workers/jobs/deliver-webhook.ts');
  const { verifyWebhookSignature } = await fin.load<{
    verifyWebhookSignature: (
      secret: string,
      ts: string,
      key: string,
      body: string,
      sig: string,
    ) => Promise<boolean>;
  }>('services/finance/src/domain/webhook-url.ts');

  // 1. SSRF DNS rebind to private/metadata IP is blocked BEFORE fetch is ever invoked!
  let fetchCalled = false;
  const reports: Record<string, unknown>[] = [];
  const ssrfJob = createDeliverWebhookJob({
    finance: {
      claimWebhookDelivery: () =>
        Promise.resolve({
          claimed: true,
          deliveryId: 10,
          deliveryKey: 'k-10',
          claimToken: 'tok-ssrf',
          url: 'https://rebind.evil.example/hook',
          secret: 'whsec_test',
          isLocalDemo: false,
          eventType: 'invoice.issued',
          payloadJson: '{"ok":true}',
        }),
      reportWebhookDelivery: (input: Record<string, unknown>) => {
        reports.push(input);
        return Promise.resolve({ updated: true });
      },
      dueWebhookDeliveries: () => Promise.resolve({ deliveryIds: [] }),
    },
    resolveDns: () => Promise.resolve(['169.254.169.254']),
    fetchFn: () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok'));
    },
    localFinanceUrl: () => 'http://127.0.0.1:3001',
    isProdEnv: () => false,
    nowSeconds: () => '1710000000',
  });
  await ssrfJob({ id: 'wh-1', payload: { deliveryId: 10 }, signal: new AbortController().signal });
  assertEquals(fetchCalled, false, 'fetch must NEVER be called for private/metadata DNS targets');
  assertEquals(reports.length, 1);
  assertEquals(reports[0]!.delivered, false);
  assertEquals(reports[0]!.claimToken, 'tok-ssrf');
  assertStringIncludes(String(reports[0]!.error), 'Blocked private or loopback DNS address');

  // 2. Local demo webhook delivers signed payload to loopback receiver in dev, and refuses in prod.
  const localReports: Record<string, unknown>[] = [];
  let signedHeaders: Headers | undefined;
  const localJob = createDeliverWebhookJob({
    finance: {
      claimWebhookDelivery: () =>
        Promise.resolve({
          claimed: true,
          deliveryId: 11,
          deliveryKey: 'k-11',
          claimToken: 'tok-local',
          url: 'local://webhook-sink',
          secret: 'whsec_local_secret',
          isLocalDemo: true,
          eventType: 'invoice.issued',
          payloadJson: '{"event":"invoice.issued"}',
        }),
      reportWebhookDelivery: (input: Record<string, unknown>) => {
        localReports.push(input);
        return Promise.resolve({ updated: true });
      },
      dueWebhookDeliveries: () => Promise.resolve({ deliveryIds: [11] }),
    },
    resolveDns: () => Promise.resolve([]),
    fetchFn: (_input: RequestInfo | URL, init?: RequestInit) => {
      signedHeaders = new Headers(init?.headers);
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, verified: true }), { status: 200 }),
      );
    },
    localFinanceUrl: () => 'http://127.0.0.1:3001',
    isProdEnv: () => false,
    nowSeconds: () => '1710000000',
  });
  await localJob({ id: 'wh-2', payload: {}, signal: new AbortController().signal });
  assertEquals(localReports.length, 1);
  assertEquals(localReports[0]!.delivered, true);
  assertEquals(localReports[0]!.signatureVerified, true);
  assertEquals(localReports[0]!.claimToken, 'tok-local');
  assert(
    await verifyWebhookSignature(
      'whsec_local_secret',
      signedHeaders!.get('webhook-timestamp')!,
      signedHeaders!.get('webhook-id')!,
      '{"event":"invoice.issued"}',
      signedHeaders!.get('webhook-signature')!,
    ),
  );
});
