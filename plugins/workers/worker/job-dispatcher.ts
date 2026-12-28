import { createDefaultJobDeadLetterStore, recordJobDeadLetter } from './job-dead-letters.ts';
import {
  DEFAULT_TOPIC,
  type JobMessage,
  resolveJobRetryPolicy,
  type TaskMessage,
  type TriggerType,
  TriggerTypeSchema,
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
  logPostEffectSettlementFailure,
  recordExecutionFailureBestEffort,
  recordJobFailureBestEffort,
  recordRefusedExecutionBestEffort,
  releaseClaimWithRetry,
  settleExecutionCompletion,
  startExecutionWithVerification,
} from '../src/runtime/settlement-persistence.ts';
import {
  acquireOrRecoverDelivery,
  createDeliveryClaimState,
  createWorkerSettlementContext,
  requireEnabledTargetOrRecover,
  settleOrRecoverPostEffect,
} from '../src/runtime/settlement-recovery.ts';
import { workerJobLogger } from './job-logger.ts';
import { executeWorkerJob } from './job-execution.ts';
import type { JobExecutionContext, WorkerDispatchContext } from './worker-options.ts';
import { recordIdempotentSkip } from './worker-idempotency-events.ts';
import { WorkerDeliveryLease } from './delivery-lease.ts';
import {
  getMessageTraceHeaders,
  resolveSubprocessTraceHeaders,
  toSubprocessTraceOptions,
} from './subprocess-trace-context.ts';

/** Narrow a wire-supplied `triggeredBy` string to the canonical {@link TriggerType}. */
function normalizeTriggeredBy(triggeredBy: string): TriggerType {
  return TriggerTypeSchema.parse(triggeredBy);
}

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
  );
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
    const jobDef = await requireEnabledTargetOrRecover(
      await context.registry.get(jobId),
      'Job',
      settlement,
      message,
      claimState,
    );
    if (!jobDef) return;

    workerJobLogger.debug('Processing job {jobId}', {
      workerId: context.workerId,
      jobId,
      jobName: jobDef.name ?? jobId,
      triggeredBy,
    });

    const topic = jobDef.topic ?? message.topic ?? DEFAULT_TOPIC;
    const acquired = await acquireOrRecoverDelivery(
      settlement,
      message.idempotencyKey,
      payload,
      claimState,
    );
    if (acquired.status !== 'claimed') {
      if (acquired.status !== 'handled') {
        recordIdempotentSkip(
          context,
          'job',
          jobId,
          jobDef.name ?? jobId,
          acquired.claim,
          tracedContext,
        );
        if (acquired.status === 'conflict') {
          throw new Error(`Job '${jobId}' is already being processed`);
        }
      }
      return;
    }
    const { resolvedKey, claim } = acquired;

    const execution = await createExecutionWithRetry(
      context.executionState,
      {
        id: message.executionId,
        jobId,
        maxAttempts: 1 + resolveJobRetryPolicy(jobDef, jobDef.handler).maxRetries,
        topic,
        triggeredBy,
        payload,
        correlationId,
        traceparent: traceHeaders['traceparent'],
        tracestate: traceHeaders['tracestate'],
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
        await releaseClaimWithRetry(context.idempotency, claim.key, claim.token);
        recordSharedWorkerMetrics(
          { activeJobs: context.activeJobs.size, processedJobs: 0, failedJobs: 1 },
          { [WorkerAttributes.WORKER_ID]: context.workerId },
        );
        const failed = await settleExecutionCompletion(context.executionState, executionId!, {
          status: 'failed',
          exitCode: result.exitCode ?? 1,
          result: result.result ?? undefined,
          error: result.error ?? undefined,
        });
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

    await recordJobFailureBestEffort(
      context.workerId,
      message.jobId,
      message.topic ?? DEFAULT_TOPIC,
      context.executionState,
      executionId,
      error,
    );
    const currentClaim = claimState.claim;
    const requeue =
      (currentClaim !== undefined && !currentClaim.claimed && !currentClaim.alreadyApplied) ||
      (claimState.claimAttempted && !currentClaim) ||
      claimState.preEffectPersistenceFailure ||
      lease.lost ||
      context.shutdownSignal?.aborted ||
      error instanceof Error && error.name === 'ShutdownError' ||
      writingDeadLetter || terminalRecorded;
    try {
      if (requeue) {
        await requeueOrThrow(queueContext, lease, error, attemptFailed);
        return;
      }
      if (!executionId) {
        await recordRefusedExecutionBestEffort(context.workerId, context.executionState, {
          id: message.executionId,
          jobId,
          topic: message.topic ?? DEFAULT_TOPIC,
          triggeredBy,
          payload,
          correlationId,
        }, error);
      }
      if (!(error instanceof Error && error.name === 'AbortError')) {
        await deadLetter(
          error instanceof Error ? error.message : String(error),
          error instanceof Error && error.name === 'TimeoutError'
            ? 'job.timeout'
            : 'job.execution_failed',
        );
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

/** Process a queued task message. */
export async function processWorkerTask(
  context: WorkerDispatchContext,
  message: TaskMessage,
  queueContext?: MessageContext,
): Promise<void> {
  const { taskId, payload, correlationId } = message;
  const traceHeaders = getMessageTraceHeaders(message, queueContext);
  const triggeredBy = normalizeTriggeredBy(message.triggeredBy);
  const topic = message.topic ?? DEFAULT_TOPIC;
  let executionId: string | undefined;
  let executionSucceeded = false;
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
  );

  try {
    await lease.start();
    const taskDef = await requireEnabledTargetOrRecover(
      await context.taskRegistry.get(taskId),
      'Task',
      settlement,
      message,
      claimState,
    );
    if (!taskDef) return;

    workerJobLogger.debug('Processing task {taskId}', {
      workerId: context.workerId,
      taskId,
      taskName: taskDef.name ?? taskId,
      triggeredBy,
    });

    const acquired = await acquireOrRecoverDelivery(
      settlement,
      message.idempotencyKey,
      payload,
      claimState,
    );
    if (acquired.status !== 'claimed') {
      if (acquired.status !== 'handled') {
        recordIdempotentSkip(context, 'task', taskId, taskDef.name ?? taskId, acquired.claim);
        if (acquired.status === 'conflict') {
          throw new Error(`Task '${taskId}' is already being processed`);
        }
      }
      return;
    }
    const { resolvedKey, claim } = acquired;

    const execution = await createExecutionWithRetry(
      context.executionState,
      {
        id: message.executionId,
        concept: 'task',
        jobId: taskId,
        topic,
        triggeredBy,
        payload,
        correlationId,
        traceparent: traceHeaders['traceparent'],
        tracestate: traceHeaders['tracestate'],
      },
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

    const failed = await settleExecutionCompletion(context.executionState, executionId, {
      status: 'failed',
      exitCode: result.exitCode ?? 1,
      result: result.result ?? undefined,
      error: result.error ?? undefined,
    });
    if (!failed.settled) throw failed.error;
    await releaseClaimWithRetry(context.idempotency, claim.key, claim.token);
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
    if (currentClaim?.claimed) {
      await releaseClaimWithRetry(context.idempotency, currentClaim.key, currentClaim.token);
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[Worker ${context.workerId}] Task '${taskId}' failed:`, errorMessage);

    await recordExecutionFailureBestEffort(
      context.workerId,
      'task failure',
      context.executionState,
      executionId,
      { status: 'failed', exitCode: 1, error: errorMessage },
    );
    if (
      lease.signal.aborted || claimState.preEffectPersistenceFailure ||
      (claimState.claimAttempted && !currentClaim) ||
      (currentClaim && !currentClaim.claimed && !currentClaim.alreadyApplied)
    ) {
      await requeueOrThrow(queueContext, lease, error, false);
    } else if (!executionId) {
      await recordRefusedExecutionBestEffort(context.workerId, context.executionState, {
        id: message.executionId,
        concept: 'task',
        jobId: taskId,
        topic,
        triggeredBy,
        payload,
        correlationId,
      }, error);
    }
  } finally {
    await lease.stop();
  }
}

async function requeueOrThrow(
  queueContext: MessageContext | undefined,
  lease: WorkerDeliveryLease,
  error: unknown,
  attemptFailed: boolean,
): Promise<void> {
  if (!queueContext) throw error;
  const shutdown = !attemptFailed && error === lease.signal.reason &&
    error instanceof Error && error.name === 'ShutdownError';
  await queueContext.nack({ requeue: true, ...(shutdown ? { preserveDeliveryCount: true } : {}) });
}
