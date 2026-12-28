import {
  DEFAULT_TOPIC,
  type ExecutionRecord,
  type TaskMessage,
} from '@netscript/plugin-workers-core/runtime';
import { notFound, validationFailed } from '@netscript/contracts';
import {
  findReceipt,
  getTaskQueue,
  getWorkersRuntime,
  rejectReusedKey,
  router,
  toRunReceipt,
  type WorkersHandlers,
} from './router-context.ts';

export const taskHandlers: WorkersHandlers<
  | 'listTasks'
  | 'getTask'
  | 'triggerTask'
  | 'listTaskExecutions'
  | 'getTaskExecution'
> = {
  listTasks: router.listTasks.handler(async ({ input, context }) => {
    const { limit, type, source, pluginId } = input;
    const { taskRegistry: registry } = getWorkersRuntime(context);

    const tasks = await registry.list({
      type,
      source: source as 'local' | 'plugin' | 'remote' | 'inline' | 'shared' | undefined,
      pluginId,
      limit,
    });

    return {
      tasks: [...tasks],
      total: tasks.length,
      limit,
    };
  }),

  getTask: router.getTask.handler(async ({ input, errors, path, context }) => {
    const { taskRegistry: registry } = getWorkersRuntime(context);
    const task = await registry.get(input.id);

    if (!task) {
      notFound({ errors, path, resourceId: input.id });
    }

    return task;
  }),

  triggerTask: router.triggerTask.handler(async ({ input, errors, path, context }) => {
    // The `{id}` path segment is the single source of truth for the target task.
    // oRPC merges the OpenAPI path param into `input.id`; the RPC transport carries
    // it in the body. If neither resolves an id, fail loudly with a validation
    // error rather than persisting an `undefined` KV key.
    const taskId = input.id;
    if (!taskId) {
      validationFailed({
        errors,
        message: 'Task id is required in the {id} path segment.',
        fieldErrors: { id: ['Task id is required in the {id} path segment.'] },
      });
    }

    const { taskRegistry: registry, idempotency } = getWorkersRuntime(context);
    const trigger = {
      concept: 'task',
      targetId: taskId,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
    } as const;
    const earlier = await findReceipt(idempotency, trigger, errors);
    if (earlier) return { taskId, triggered: true, ...earlier };

    const task = await registry.get(taskId);

    if (!task) {
      notFound({ errors, path, resourceId: taskId });
    }

    const receipt = await idempotency.acceptTrigger(
      trigger,
      async ({ executionId, acceptedAt, acceptedUntil }) => {
        const taskMessage: TaskMessage = {
          taskId,
          topic: task.topic ?? DEFAULT_TOPIC,
          triggeredBy: 'api',
          triggeredAt: acceptedAt,
          payload: input.payload,
          idempotencyKey: input.idempotencyKey,
          executionId,
          acceptedUntil,
          priority: input.priority ?? 50,
          correlationId: input.correlationId,
          traceparent: input.traceparent,
          tracestate: input.tracestate,
          delay: input.delay,
        };
        await getTaskQueue().enqueue(taskMessage, {
          delay: input.delay,
          priority: input.priority,
        });
      },
      { delayMs: input.delay },
    );
    if (!receipt) rejectReusedKey(errors);

    return { taskId, triggered: true, ...toRunReceipt(receipt) };
  }),

  listTaskExecutions: router.listTaskExecutions.handler(async ({ input, context }) => {
    const { limit, taskId, status, topic } = input;
    const { executionState: state } = getWorkersRuntime(context);

    let executions: ExecutionRecord[];

    if (taskId && topic) {
      executions = await state.listByJob(taskId, { limit, concept: 'task' });
    } else if (taskId) {
      executions = await state.listByJob(taskId, { limit, concept: 'task' });
    } else if (status) {
      executions = await state.listByStatus(status, { limit, concept: 'task' });
    } else {
      executions = await state.listAll({ limit, concept: 'task' });
    }

    const mapped = executions.map((exec) => ({ ...exec, executionId: exec.id }));
    const total = await state.countAll('task');

    return { executions: mapped, total, limit };
  }),

  getTaskExecution: router.getTaskExecution.handler(
    async ({ input, errors, path, context }) => {
      const { executionState: state } = getWorkersRuntime(context);
      const execution = await state.get(input.executionId);

      if (!execution) {
        notFound({ errors, path, resourceId: input.executionId });
      }

      return { ...execution, executionId: execution.id };
    },
  ),
};
