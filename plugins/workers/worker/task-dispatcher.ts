import { DEFAULT_TOPIC, type TaskMessage } from '@netscript/plugin-workers-core/runtime';
import { isQueueReceiptRetainedError, type MessageContext } from '@netscript/queue';
import {
  getMessageTraceHeaders,
  resolveSubprocessTraceHeaders,
  toSubprocessTraceOptions,
} from './subprocess-trace-context.ts';
import {
  createExecutionWithRetry,
  logPostEffectSettlementFailure,
  recordExecutionFailureBestEffort,
  releaseClaimWithRetry,
  settleExecutionCompletion,
  startExecutionWithVerification,
} from '../src/runtime/settlement-persistence.ts';
import {
  createDeliveryClaimState,
  createWorkerSettlementContext,
  settleOrRecoverPostEffect,
} from '../src/runtime/settlement-recovery.ts';
import { settleFailedRun } from '../src/runtime/accepted-run.ts';
import { admitDelivery } from '../src/runtime/delivery-admission.ts';
import { endedWithoutOutcome, normalizeTriggeredBy, requeueOrThrow } from './delivery-return.ts';
import { WorkerDeliveryLease } from './delivery-lease.ts';
import { workerJobLogger } from './job-logger.ts';
import { recordIdempotentSkip } from './worker-idempotency-events.ts';
import type { WorkerCreateExecutionOptions, WorkerDispatchContext } from './worker-options.ts';

/** Process a queued task message. */
export async function processWorkerTask(
  context: WorkerDispatchContext,
  message: TaskMessage,
  queueContext?: MessageContext,
): Promise<void> {
  const { taskId, payload, correlationId } = message;
  const traceHeaders = getMessageTraceHeaders(message, queueContext);
  const triggeredBy = normalizeTriggeredBy(message.triggeredBy);
  const record: WorkerCreateExecutionOptions = {
    id: message.executionId,
    concept: 'task',
    jobId: taskId,
    topic: message.topic ?? DEFAULT_TOPIC,
    triggeredBy,
    payload,
    correlationId,
    traceparent: traceHeaders['traceparent'],
    tracestate: traceHeaders['tracestate'],
  };
  let executionId: string | undefined;
  let executionSucceeded = false;
  let storingFailure = false;
  const claimState = createDeliveryClaimState();
  const markPreEffectFailure = (): void => {
    claimState.preEffectPersistenceFailure = true;
  };
  const lease = new WorkerDeliveryLease(queueContext, context.shutdownSignal);
  const settlement = createWorkerSettlementContext(
    context,
    'task',
    taskId,
    queueContext,
    lease,
    message,
  );

  try {
    await lease.start();
    let targetName = taskId;
    const admitted = await admitDelivery({
      context: settlement,
      label: 'Task',
      message,
      record,
      state: claimState,
      loadTarget: () => context.taskRegistry.get(taskId),
      onTarget: ({ name }) => {
        targetName = name ?? taskId;
        workerJobLogger.debug('Processing task {taskId}', {
          workerId: context.workerId,
          taskId,
          taskName: targetName,
          triggeredBy,
        });
      },
    });
    if (admitted.status === 'handled') return;
    if (admitted.status !== 'claimed') {
      recordIdempotentSkip(context, 'task', taskId, targetName, admitted.claim);
      if (admitted.status === 'skip') return;
      throw new Error(`Task '${taskId}' is already being processed`);
    }
    const { target: taskDef, resolvedKey, claim } = admitted;
    const execution = await createExecutionWithRetry(
      context.executionState,
      record,
      lease.signal,
      markPreEffectFailure,
    );

    executionId = execution.id;
    await startExecutionWithVerification(
      context.executionState,
      executionId,
      lease.signal,
      markPreEffectFailure,
    );

    const result = await context.taskExecutor.execute(taskDef, {
      env: {
        TASK_ID: taskId,
        ...(payload ? { TASK_PAYLOAD: JSON.stringify(payload) } : {}),
      },
      timeout: taskDef.timeout,
      signal: lease.signal,
      ...toSubprocessTraceOptions(resolveSubprocessTraceHeaders(traceHeaders), correlationId),
    });

    lease.assertOwned();
    if (result.success) {
      executionSucceeded = true;
      claimState.settlementRecoveryFault = true;
      const settled = await settleOrRecoverPostEffect(settlement, resolvedKey, claim, executionId, {
        status: 'completed',
        exitCode: result.exitCode ?? 0,
        result: result.result ?? undefined,
        error: result.error ?? undefined,
      });
      claimState.settlementRecoveryFault = false;
      if (settled.outcome !== 'completed') return;
      workerJobLogger.debug('Task {taskId} completed', {
        workerId: context.workerId,
        taskId,
        taskName: taskDef.name ?? taskId,
        duration: result.duration,
      });
      return;
    }

    const completion = {
      status: 'failed',
      exitCode: result.exitCode ?? 1,
      result: result.result ?? undefined,
      error: result.error ?? undefined,
    } as const;
    if (settlement.run) {
      storingFailure = true;
      await settleFailedRun(settlement, claim, record, true, completion);
    } else {
      const failed = await settleExecutionCompletion(
        context.executionState,
        executionId,
        completion,
      );
      if (!failed.settled) throw failed.error;
      await releaseClaimWithRetry(context.idempotency, claim.key, claim.token);
    }
    console.error(`[Worker ${context.workerId}] Task '${taskId}' failed in ${result.duration}ms`);
  } catch (error) {
    if (isQueueReceiptRetainedError(error) || claimState.settlementRecoveryFault) {
      throw error;
    }
    if (executionSucceeded) {
      logPostEffectSettlementFailure(context.workerId, 'Task', taskId, undefined, error);
      if (!queueContext) throw error;
      return;
    }

    const currentClaim = claimState.claim;
    const errorMessage = error instanceof Error ? error.message : String(error);
    const completion = { status: 'failed', exitCode: 1, error: errorMessage } as const;
    console.error(`[Worker ${context.workerId}] Task '${taskId}' failed:`, errorMessage);
    const requeue = storingFailure || lease.signal.aborted ||
      claimState.preEffectPersistenceFailure ||
      (claimState.claimAttempted && !currentClaim) ||
      (currentClaim && !currentClaim.claimed && !currentClaim.alreadyApplied) ||
      endedWithoutOutcome(settlement, executionId, error);
    try {
      if (settlement.run && !requeue) {
        const started = executionId !== undefined;
        await settleFailedRun(settlement, currentClaim!, record, started, completion);
      }
    } finally {
      if (currentClaim?.claimed) {
        await releaseClaimWithRetry(context.idempotency, currentClaim.key, currentClaim.token);
      }
    }
    // An accepted run got its one outcome above, or has none while its message comes back.
    if (!settlement.run) {
      await recordExecutionFailureBestEffort(
        context.workerId,
        'task failure',
        context.executionState,
        executionId,
        completion,
      );
    }
    if (requeue) await requeueOrThrow(queueContext, lease, error, false);
  } finally {
    await lease.stop();
  }
}
