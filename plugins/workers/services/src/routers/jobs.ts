import {
  DEFAULT_TOPIC,
  type JobMessage,
  JobPayloadValidationError,
  validateJobPayload,
} from '@netscript/plugin-workers-core/runtime';
import { notFound, validationFailed } from '@netscript/contracts';
import {
  findReceipt,
  getJobQueue,
  getWorkersRuntime,
  rejectReusedKey,
  router,
  toRunReceipt,
  type WorkersHandlers,
} from './router-context.ts';

export const jobHandlers: WorkersHandlers<
  'listJobs' | 'getJob' | 'createJob' | 'updateJob' | 'deleteJob' | 'triggerJob'
> = {
  listJobs: router.listJobs.handler(async ({ input, context }) => {
    const { limit, offset, enabled, scheduled, source, pluginId, tags } = input;
    const { jobRegistry: registry } = getWorkersRuntime(context);

    const allJobs = await registry.list({
      enabled: enabled !== undefined ? enabled : undefined,
      scheduled: scheduled !== undefined ? scheduled : undefined,
      source: source as 'local' | 'plugin' | 'database' | 'remote' | undefined,
      pluginId,
      tags: tags?.split(','),
    });

    const validExecutionTypes = new Set(['deno', 'wrapper']);
    const validJobs = allJobs.filter((job) => validExecutionTypes.has(job.executionType));

    const paginatedJobs = validJobs.slice(offset, offset + limit);

    return {
      jobs: paginatedJobs,
      total: validJobs.length,
      offset,
      limit,
    };
  }),

  getJob: router.getJob.handler(async ({ input, errors, path, context }) => {
    const { jobRegistry: registry } = getWorkersRuntime(context);
    const job = await registry.get(input.id);

    if (!job) {
      notFound({ errors, path, resourceId: input.id });
    }

    return job;
  }),

  createJob: router.createJob.handler(async ({ input, context }) => {
    const { jobRegistry: registry } = getWorkersRuntime(context);
    const executionId = input.id ?? crypto.randomUUID();
    const job = await registry.registerJob({
      ...input,
      id: executionId,
      topic: input.topic || DEFAULT_TOPIC,
      source: 'database',
      executionType: 'deno',
      retryDelay: 1000,
      maxConcurrency: 1,
      persist: true,
    });

    return job;
  }),

  updateJob: router.updateJob.handler(async ({ input, errors, path, context }) => {
    const { id, ...updates } = input;
    const { jobRegistry: registry } = getWorkersRuntime(context);

    const jobId = id!;

    const existing = await registry.get(jobId);
    if (!existing) {
      notFound({ errors, path, resourceId: jobId });
    }

    const job = await registry.update(jobId, updates);
    return job;
  }),

  deleteJob: router.deleteJob.handler(async ({ input, errors, path, context }) => {
    const { jobRegistry: registry } = getWorkersRuntime(context);
    const deleted = await registry.unregister(input.id);

    if (!deleted) {
      notFound({ errors, path, resourceId: input.id });
    }

    return { id: input.id, deleted: true };
  }),

  triggerJob: router.triggerJob.handler(async ({ input, errors, path, context }) => {
    // The `{id}` path segment is the single source of truth for the target job.
    // oRPC merges the OpenAPI path param into `input.id`; the RPC transport carries
    // it in the body. If neither resolves an id, fail loudly with a validation
    // error rather than persisting an `undefined` KV key.
    const jobId = input.id;
    if (!jobId) {
      validationFailed({
        errors,
        message: 'Job id is required in the {id} path segment.',
        fieldErrors: { id: ['Job id is required in the {id} path segment.'] },
      });
    }

    const { jobRegistry: registry, idempotency } = getWorkersRuntime(context);
    const trigger = {
      concept: 'job',
      targetId: jobId,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
    } as const;
    const earlier = await findReceipt(idempotency, trigger, errors);
    if (earlier) return { jobId, triggered: true, ...earlier };

    const job = await registry.get(jobId);

    if (!job) {
      notFound({ errors, path, resourceId: jobId });
    }

    if (job.payloadSchemaRequired && !job.payloadSchema) {
      const message =
        `The payload schema for job "${jobId}" is missing. Compile the job registry and restart the workers API.`;
      throw errors.SERVICE_UNAVAILABLE({
        message,
        data: { reason: 'missing_payload_schema' },
      });
    }

    if (job.payloadSchema) {
      try {
        await validateJobPayload(job.payloadSchema, input.payload, jobId);
      } catch (error) {
        if (!(error instanceof JobPayloadValidationError)) throw error;
        validationFailed({
          errors,
          message: error.message,
          fieldErrors: { payload: error.issues.map((issue) => issue.message) },
        });
      }
    }

    const traceHeaders =
      (context as { traceHeaders?: { traceparent?: string; tracestate?: string } })?.traceHeaders;

    const receipt = await idempotency.acceptTrigger(
      trigger,
      async ({ executionId, acceptedAt, acceptedUntil }) => {
        const jobMessage: JobMessage = {
          jobId,
          topic: job.topic ?? DEFAULT_TOPIC,
          triggeredBy: 'api',
          triggeredAt: acceptedAt,
          payload: input.payload,
          idempotencyKey: input.idempotencyKey,
          executionId,
          acceptedUntil,
          priority: input.priority ?? 50,
          correlationId: input.correlationId,
          traceparent: input.traceparent ?? traceHeaders?.traceparent,
          tracestate: input.tracestate ?? traceHeaders?.tracestate,
        };
        await getJobQueue().enqueue(jobMessage, {
          delay: input.delay,
          priority: input.priority,
          headers: traceHeaders
            ? {
              ...(traceHeaders.traceparent ? { traceparent: traceHeaders.traceparent } : {}),
              ...(traceHeaders.tracestate ? { tracestate: traceHeaders.tracestate } : {}),
            }
            : undefined,
        });
      },
      { delayMs: input.delay },
    );
    if (!receipt) rejectReusedKey(errors);

    return { jobId, triggered: true, ...toRunReceipt(receipt) };
  }),
};
