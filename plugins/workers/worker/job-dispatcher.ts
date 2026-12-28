import { createDefaultJobDeadLetterStore, recordJobDeadLetter } from './job-dead-letters.ts';
import {
  DEFAULT_TOPIC,
  type JobMessage,
  resolveJobRetryPolicy,
} from '@netscript/plugin-workers-core/runtime';
import { isQueueReceiptRetainedError, type MessageContext } from '@netscript/queue';
import {
  addJobStepEvent,
  recordSharedWorkerMetrics,
  type TracedMessageContext,
  traceJobExecution,
} from '@netscript/telemetry/instrumentation';
import { getParentContextFromHeaders } from '@netscript/telemetry/context';
import { WorkerAttributes } from '@netscript/telemetry/attributes';
import {
  createExecutionWithRetry,
  failureCompletion,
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
import { workerJobLogger } from './job-logger.ts';
import { executeWorkerJob } from './job-execution.ts';
import type {
  JobExecutionContext,
  WorkerCreateExecutionOptions,
  WorkerDispatchContext,
} from './worker-options.ts';
import { recordIdempotentSkip } from './worker-idempotency-events.ts';
import { WorkerDeliveryLease } from './delivery-lease.ts';
import {
  getMessageTraceHeaders,
  resolveSubprocessTraceHeaders,
} from './subprocess-trace-context.ts';
import { endedWithoutOutcome, normalizeTriggeredBy, requeueOrThrow } from './delivery-return.ts';

export { processWorkerTask } from './task-dispatcher.ts';

/** Process a queued job message. */
export async function processWorkerJob(
  context: WorkerDispatchContext,
  message: JobMessage,
  queueContext?: MessageContext,
  tracedContext?: TracedMessageContext,
): Promise<void> {
  const { jobId, payload, correlationId } = message;
  const traceHeaders = getMessageTraceHeaders(message, tracedContext);
  const parentContext = tracedContext?.parentContext ?? getParentContextFromHeaders(traceHeaders);
  const triggeredBy = normalizeTriggeredBy(message.triggeredBy);

  let executionId: string | undefined;
  const claimState = createDeliveryClaimState();
  const markPreEffectFailure = (): void => {
    claimState.preEffectPersistenceFailure = true;
  };
  const lease = new WorkerDeliveryLease(queueContext, context.shutdownSignal);
  const settlement = createWorkerSettlementContext(
    context,
    'job',
    jobId,
    queueContext,
    lease,
    message,
  );
  const record: WorkerCreateExecutionOptions = {
    id: message.executionId,
    jobId,
    topic: message.topic ?? DEFAULT_TOPIC,
    triggeredBy,
    payload,
    correlationId,
    traceparent: traceHeaders['traceparent'],
    tracestate: traceHeaders['tracestate'],
  };
  let attempts = 0;
  let attemptFailed = false;
  let writingDeadLetter = false;
  let terminalRecorded = false;
  let executionSucceeded = false;
  const deadLetter = async (error: string, errorCode?: string): Promise<void> => {
    writingDeadLetter = true;
    await recordJobDeadLetter(
      context.deadLetters ?? createDefaultJobDeadLetterStore(context.queueName),
      message,
      {
        queueName: context.queueName ?? 'jobs',
        executionId,
        attempts,
        error,
        errorCode,
        queueContext,
      },
    );
    terminalRecorded = true;
    writingDeadLetter = false;
  };

  try {
    await lease.start();
    let targetName = jobId;
    const admitted = await admitDelivery({
      context: settlement,
      label: 'Job',
      message,
      record,
      state: claimState,
      loadTarget: () => context.registry.get(jobId),
      onTarget: ({ name }) => {
        targetName = name ?? jobId;
        workerJobLogger.debug('Processing job {jobId}', {
          workerId: context.workerId,
          jobId,
          jobName: targetName,
          triggeredBy,
        });
      },
    });
    if (admitted.status === 'handled') return;
    if (admitted.status !== 'claimed') {
      recordIdempotentSkip(context, 'job', jobId, targetName, admitted.claim, tracedContext);
      if (admitted.status === 'skip') return;
      throw new Error(`Job '${jobId}' is already being processed`);
    }
    const { target: jobDef, resolvedKey, claim } = admitted;
    const topic = jobDef.topic ?? message.topic ?? DEFAULT_TOPIC;
    const execution = await createExecutionWithRetry(
      context.executionState,
      {
        ...record,
        topic,
        maxAttempts: 1 + resolveJobRetryPolicy(jobDef, jobDef.handler).maxRetries,
      },
      lease.signal,
      markPreEffectFailure,
    );

    executionId = execution.id;
    const abortController = lease.controller;

    await traceJobExecution(
      {
        job: {
          id: jobDef.id,
          name: jobDef.name,
          entrypoint: jobDef.entrypoint,
          timeout: jobDef.timeout,
          maxRetries: jobDef.maxRetries,
          tags: jobDef.tags,
          timezone: jobDef.timezone,
        },
        execution: { executionId, jobId, triggeredBy: message.triggeredBy, correlationId },
        parentContext,
      },
      async (span) => {
        span.setAttribute(WorkerAttributes.WORKER_CONCURRENCY, context.concurrency);
        const active: JobExecutionContext = {
          jobId,
          topic,
          executionId: executionId!,
          startTime: new Date(),
          abortController,
          span,
        };
        context.activeJobs.set(executionId!, active);
        context.workerSpan?.setAttribute(
          WorkerAttributes.WORKER_ACTIVE_JOBS,
          context.activeJobs.size,
        );
        recordSharedWorkerMetrics(
          { activeJobs: context.activeJobs.size },
          { [WorkerAttributes.WORKER_ID]: context.workerId },
        );

        addJobStepEvent('state_update', { status: 'running' });
        await startExecutionWithVerification(
          context.executionState,
          executionId!,
          lease.signal,
          markPreEffectFailure,
        );

        const subprocessHeaders = resolveSubprocessTraceHeaders(traceHeaders);
        addJobStepEvent('spawn_subprocess');
        const result = await executeWorkerJob(
          context,
          jobDef,
          executionId!,
          payload,
          abortController.signal,
          subprocessHeaders,
          correlationId,
          (attempt) => {
            attempts = attempt;
          },
          () => {
            attemptFailed = true;
          },
        );

        lease.assertOwned();
        if (result.success) {
          executionSucceeded = true;
          claimState.settlementRecoveryFault = true;
          const settled = await settleOrRecoverPostEffect(
            settlement,
            resolvedKey,
            claim,
            executionId!,
            {
              status: 'completed',
              exitCode: result.exitCode ?? 0,
              result: result.result ?? undefined,
              error: result.error ?? undefined,
            },
          );
          claimState.settlementRecoveryFault = false;
          if (settled.outcome !== 'completed') return result;
          addJobStepEvent('state_update', { status: 'completed' });
          recordSharedWorkerMetrics(
            { activeJobs: context.activeJobs.size, processedJobs: 1, failedJobs: 0 },
            { [WorkerAttributes.WORKER_ID]: context.workerId },
          );
          return result;
        }

        addJobStepEvent('state_update', { status: 'failed' });

        await deadLetter(
          result.error ?? 'Job failed after exhausting retries',
          'job.retries_exhausted',
        );
        const completion = {
          status: 'failed',
          exitCode: result.exitCode ?? 1,
          result: result.result ?? undefined,
          error: result.error ?? undefined,
        } as const;
        if (settlement.run) await settleFailedRun(settlement, claim, record, true, completion);
        else await releaseClaimWithRetry(context.idempotency, claim.key, claim.token);
        recordSharedWorkerMetrics(
          { activeJobs: context.activeJobs.size, processedJobs: 0, failedJobs: 1 },
          { [WorkerAttributes.WORKER_ID]: context.workerId },
        );
        if (settlement.run) return result;
        const failed = await settleExecutionCompletion(
          context.executionState,
          executionId!,
          completion,
        );
        if (!failed.settled) throw failed.error;

        return result;
      },
    );
  } catch (error) {
    if (isQueueReceiptRetainedError(error) || claimState.settlementRecoveryFault) {
      throw error;
    }
    if (executionSucceeded) {
      logPostEffectSettlementFailure(context.workerId, 'Job', jobId, undefined, error);
      if (!queueContext) throw error;
      return;
    }

    const completion = failureCompletion(error);
    console.error(
      `[Worker ${context.workerId}] Job '${jobId}' ${completion.status}:`,
      completion.error,
    );
    // An accepted run gets its one outcome below, or none while its message comes back.
    if (!settlement.run) {
      await recordExecutionFailureBestEffort(
        context.workerId,
        'job failure state',
        context.executionState,
        executionId,
        completion,
      );
    }
    const currentClaim = claimState.claim;
    const requeue =
      (currentClaim !== undefined && !currentClaim.claimed && !currentClaim.alreadyApplied) ||
      (claimState.claimAttempted && !currentClaim) ||
      claimState.preEffectPersistenceFailure ||
      lease.lost ||
      context.shutdownSignal?.aborted ||
      error instanceof Error && error.name === 'ShutdownError' ||
      writingDeadLetter || terminalRecorded ||
      endedWithoutOutcome(settlement, executionId, error);
    try {
      if (requeue) {
        await requeueOrThrow(queueContext, lease, error, attemptFailed);
        return;
      }
      if (completion.status !== 'cancelled') {
        await deadLetter(
          completion.error ?? '',
          completion.status === 'timeout' ? 'job.timeout' : 'job.execution_failed',
        );
      }
      if (settlement.run) {
        const started = executionId !== undefined;
        await settleFailedRun(settlement, currentClaim!, record, started, completion);
      }
    } finally {
      if (currentClaim?.claimed && !executionSucceeded) {
        await releaseClaimWithRetry(context.idempotency, currentClaim.key, currentClaim.token);
      }
    }
  } finally {
    await lease.stop();
    if (executionId) {
      context.activeJobs.delete(executionId);
      try {
        recordSharedWorkerMetrics(
          { activeJobs: context.activeJobs.size },
          { [WorkerAttributes.WORKER_ID]: context.workerId },
        );
      } catch (metricsError) {
        logPostEffectSettlementFailure(context.workerId, 'Job', jobId, undefined, metricsError);
      }
    }
  }
}
