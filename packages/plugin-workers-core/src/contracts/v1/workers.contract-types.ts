import type { implement } from '@orpc/server';
import type {
  WorkersContractDefinition,
  workersContractV1,
} from './workers.contract-definition.ts';
import type { JobPayloadRegistry } from './job-trigger-contract.ts';

export type {
  JobPayloadRecord,
  JobPayloadRegistry,
  JobTriggerInput,
} from './job-trigger-contract.ts';

/** Result returned by contract schema validation. */
export type ContractSchemaResult<TOutput> =
  | { readonly success: true; readonly data: TOutput }
  | { readonly success: false; readonly error: unknown };

/** Package-owned structural schema surface for worker contracts. */
export interface ContractSchema<TOutput = unknown, TInput = unknown> {
  /** Parse an input value or throw a validation error. */
  parse(input: TInput): TOutput;
  /** Parse an input value and return a result object instead of throwing. */
  safeParse(input: TInput): ContractSchemaResult<TOutput>;
}

/** Public response returned for worker job definitions. */
export type JobDefinitionResponse = Readonly<Record<string, unknown>>;

/** Public response returned for worker execution records. */
export type ExecutionRecordResponse = Readonly<Record<string, unknown> & { executionId: string }>;

/** Public response returned for worker task definitions. */
export type TaskDefinitionResponse = Readonly<Record<string, unknown>>;

/** Server-sent event payload emitted by the workers service. */
export type SSEEvent = Readonly<Record<string, unknown>>;

/** Output returned by the trigger-job procedure. */
export type JobTriggerOutput = Readonly<{
  jobId: string;
  triggered: boolean;
  /**
   * Id of the run. Read it with `getExecution` once a worker has taken the message from the queue;
   * until then the execution does not exist.
   */
  runId: string;
  /** ISO 8601 time of the acceptance. A repeated idempotency key gives the first time. */
  acceptedAt: string;
}>;

/** Input accepted by the trigger-task procedure. */
export type TaskTriggerInput = Readonly<{
  /** Required merged input id; REST obtains it from `{id}`, not the request body. */
  id: string;
  payload?: Record<string, unknown>;
  priority?: number;
  delay?: number;
  correlationId?: string;
  traceparent?: string;
  tracestate?: string;
  /**
   * Stable key of this trigger, at most 256 characters. The same key and payload give the first
   * receipt again and one run. Reusing the key with another payload is a validation error.
   */
  idempotencyKey?: string;
}>;

/** Output returned by the trigger-task procedure. */
export type TaskTriggerOutput = Readonly<{
  taskId: string;
  triggered: boolean;
  /**
   * Id of the run. Read it with `getTaskExecution` once a worker has taken the message from the
   * queue; until then the execution does not exist.
   */
  runId: string;
  /** ISO 8601 time of the acceptance. A repeated idempotency key gives the first time. */
  acceptedAt: string;
}>;

/**
 * Public contract shape for worker service clients.
 *
 * Derived directly from {@link WorkersContractDefinition} — the real,
 * fully-inferred oRPC contract router built in `workers.contract-definition.ts`.
 * This is no longer a hand-authored structural shim: it carries the precise
 * per-route input/output/error types, so client generation and
 * `implement(...)` stay sound and can never drift from the Zod schemas.
 */
export type WorkersContract<
  TPayloads extends JobPayloadRegistry = JobPayloadRegistry,
> = WorkersContractDefinition<TPayloads>;

/**
 * Context-binding implementer for the v1 worker contract.
 *
 * Names the precise default-context {@link WorkersContractImplementer} annotation,
 * so `WorkersContractV1['$context']<Ctx>()` returns the precisely-typed router
 * implementer whose `<route>.handler(...)` calls are checked against the
 * contract IO. Replaces the previous `$context: <T>() => WorkersRouter` shim.
 */
export type WorkersContractV1 = WorkersContractImplementer;

/**
 * Exact workers contract implementer with an application's initial request context.
 *
 * Keeps the upstream middleware, router, lazy-router, configuration, and context-binding
 * capabilities as well as every procedure's input/output/error inference.
 *
 * @example
 * ```ts
 * import { type WorkersContractImplementer, workersContractV1 } from '@netscript/plugin-workers-core/contracts/v1';
 * const router: WorkersContractImplementer<{ service: string }> = workersContractV1
 *   .$context<{ service: string }>();
 * ```
 */
export type WorkersContractImplementer<
  TContext extends Record<string, unknown> = Record<never, never>,
> = ReturnType<typeof implement<WorkersContract, TContext>>;

/**
 * The context-bound worker router implementer.
 *
 * Derived from {@link WorkersContractV1} by binding an opaque request context,
 * so each `WorkersRouter[route]` is the real oRPC procedure implementer (not a
 * `(options: unknown) => unknown` structural stand-in). Connectors bind their own
 * concrete context via `workersContractV1.$context<TheirContext>()`.
 */
export type WorkersRouter = ReturnType<
  typeof workersContractV1.$context<Record<never, never>>
>;

/**
 * Public, capability-document shape returned by the mandatory `describe` route.
 */
export interface WorkersCapabilities {
  /** Canonical plugin package name, for example `@netscript/plugin-workers`. */
  readonly pluginName: string;
  /** Contract version identifiers served by the plugin. */
  readonly contractVersions: readonly string[];
  /** Route group names exposed by the plugin. */
  readonly routeGroups: readonly string[];
  /** Capability tags advertised by the plugin. */
  readonly capabilities: readonly string[];
}

/**
 * Named procedures supported by the workers v1 service.
 *
 * @example
 * ```ts
 * import type { WorkersContractRouteName } from '@netscript/plugin-workers-core/contracts/v1';
 * const route: WorkersContractRouteName = 'triggerJob';
 * ```
 */
export type WorkersContractRouteName =
  | 'describe'
  | 'listJobs'
  | 'getJob'
  | 'createJob'
  | 'updateJob'
  | 'deleteJob'
  | 'triggerJob'
  | 'listExecutions'
  | 'getExecution'
  | 'batchQueryExecutions'
  | 'listExecutionsByCorrelationId'
  | 'listTasks'
  | 'getTask'
  | 'triggerTask'
  | 'listTaskExecutions'
  | 'getTaskExecution'
  | 'cleanup'
  | 'cleanupDbExecutions'
  | 'archiveExecutions'
  | 'seed'
  | 'subscribe'
  | 'listTopics';

/**
 * Exact builder contract for a named workers procedure, including schema methods and errors.
 *
 * @example
 * ```ts
 * import { type WorkersContractRoute, workersContract } from '@netscript/plugin-workers-core/contracts/v1';
 * const route: WorkersContractRoute<'getJob'> = workersContract.getJob;
 * ```
 */
export type WorkersContractRoute<
  TName extends WorkersContractRouteName,
  TPayloads extends JobPayloadRegistry = JobPayloadRegistry,
> = WorkersContract<TPayloads>[TName];

/**
 * Exact input/output schema contracts carried by a named workers procedure.
 *
 * @example
 * ```ts
 * import { type WorkersContractRouteSchemas, workersContract } from '@netscript/plugin-workers-core/contracts/v1';
 * const schemas: WorkersContractRouteSchemas<'getJob'> = workersContract.getJob['~orpc'];
 * ```
 */
export type WorkersContractRouteSchemas<
  TName extends WorkersContractRouteName,
  TPayloads extends JobPayloadRegistry = JobPayloadRegistry,
> = Pick<
  WorkersContractRoute<TName, TPayloads>['~orpc'],
  '__TInputSchema' | '__TOutputSchema' | 'inputSchemas' | 'outputSchemas'
>;
