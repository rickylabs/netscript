import { z } from 'zod';
import { assert, assertEquals } from '@std/assert';
import type { implement } from '@orpc/server';
import {
  createWorkersContract,
  type WorkersContract,
  workersContract,
  type WorkersContractImplementer,
  type WorkersContractRoute,
  type WorkersContractRouteName,
  type WorkersContractRouteSchemas,
  workersContractV1,
} from '@netscript/plugin-workers/contracts';
import type {
  WorkersContractImplementer as CoreImplementer,
  WorkersContractRoute as CoreRoute,
  WorkersContractRouteSchemas as CoreSchemas,
} from '@netscript/plugin-workers-core/contracts/v1';
import type { WorkerTriggerClient } from '@netscript/plugin-workers-core/integration/commands';
import type { ServiceClient } from '../../../../packages/sdk/src/client/mod.ts';

type Payloads = {
  email: { to: string };
  index: { documentId: string };
};

type SchemaInput<TSchema> = TSchema extends {
  '~standard': { types?: { input: infer TInput } };
} ? TInput
  : never;

type SchemaOutput<TSchema> = TSchema extends {
  '~standard': { types?: { output: infer TOutput } };
} ? TOutput
  : never;

type TriggerSchemas = WorkersContractRouteSchemas<'triggerJob', Payloads>;
type TriggerInput = SchemaInput<NonNullable<TriggerSchemas['__TInputSchema']>['type']>;
type TriggerOutput = SchemaOutput<NonNullable<TriggerSchemas['__TOutputSchema']>['type']>;

const acceptance = { runId: 'run', acceptedAt: '2026-01-01T00:00:00.000Z' };
const validInput: TriggerInput = { id: 'email', payload: { to: 'a@example.com' } };
const invalidInput: TriggerInput = {
  id: 'index',
  // @ts-expect-error The public schema contract binds payload to the selected job id.
  payload: { to: 'a@example.com' },
};
const invalidOutput: TriggerOutput = {
  jobId: 'email',
  // @ts-expect-error Trigger output retains its boolean discriminator.
  triggered: 'yes',
  ...acceptance,
};
// @ts-expect-error A trigger without a run id is no acceptance.
const unnamedRun: TriggerOutput = { jobId: 'email', triggered: true, acceptedAt: '' };
const serviceClientsTrigger: [
  ServiceClient<WorkersContract> extends WorkerTriggerClient ? true : false,
  ServiceClient<WorkersContract<Payloads>> extends WorkerTriggerClient ? true : false,
] = [true, true];
// @ts-expect-error Route vocabulary is finite, even though the base seam has an index signature.
const invalidRoute: WorkersContractRouteName = 'missing';

Deno.test('public workers contract graph retains every named route', () => {
  const routes: { [K in WorkersContractRouteName]: WorkersContractRoute<K> } = workersContract;
  const names = [
    'describe',
    'listJobs',
    'getJob',
    'createJob',
    'updateJob',
    'deleteJob',
    'triggerJob',
    'listExecutions',
    'getExecution',
    'batchQueryExecutions',
    'listExecutionsByCorrelationId',
    'listTasks',
    'getTask',
    'triggerTask',
    'listTaskExecutions',
    'getTaskExecution',
    'cleanup',
    'cleanupDbExecutions',
    'archiveExecutions',
    'seed',
    'subscribe',
    'listTopics',
  ] satisfies WorkersContractRouteName[];
  assertEquals(Object.keys(routes).sort(), names.sort());
});

Deno.test('public workers route schemas preserve concrete Zod methods and defaults', () => {
  const route: CoreRoute<'getJob'> = workersContract.getJob;
  const schemas: WorkersContractRouteSchemas<'getJob'> = route['~orpc'];
  const coreSchemas: CoreSchemas<'getJob'> = schemas;
  const schema = coreSchemas.inputSchemas?.[0];
  assert(schema instanceof z.ZodObject);
  assertEquals(schema.shape.id.parse('job-1'), 'job-1');
  // @ts-expect-error The id schema stays a Zod string schema, not an erased structural validator.
  const invalidMinimum: Parameters<
    NonNullable<typeof coreSchemas.__TInputSchema>['type']['shape']['id']['min']
  >[0] = 'one';
  void invalidMinimum;
});

Deno.test('public workers graph preserves literal payload and handler inference', () => {
  const contract: WorkersContract<Payloads> = createWorkersContract<Payloads>();
  const route: WorkersContractRoute<'triggerJob', Payloads> = contract.triggerJob;
  const schema = route['~orpc'].inputSchemas?.[0];
  assert(schema && 'parse' in schema && typeof schema.parse === 'function');
  assertEquals(schema.parse(validInput), validInput);
  const handler = workersContractV1.$context<{ service: string }>().triggerJob.handler(
    ({ input, context }) => {
      const id: string | undefined = input.id;
      const service: string = context.service;
      return { jobId: id ?? service, triggered: true, ...acceptance };
    },
  );
  assertEquals(typeof handler, 'object');
  void invalidInput;
  void invalidOutput;
  void unnamedRun;
  void serviceClientsTrigger;
  void invalidRoute;
});

Deno.test('public workers implementer preserves the complete upstream binding surface', () => {
  const plugin: WorkersContractImplementer<{ service: string }> = workersContractV1
    .$context<{ service: string }>();
  type Upstream = ReturnType<typeof implement<WorkersContract, { service: string }>>;
  const upstream: Upstream = plugin;
  const core: CoreImplementer<{ service: string }> = upstream;
  const rebound: CoreImplementer<{ tenant: number }> = core.$context<{ tenant: number }>();
  const configured: CoreImplementer<{ service: string }> = core.$config({});
  const route = configured.triggerJob.handler(({ input, context }) => {
    const id: string | undefined = input.id;
    const service: string = context.service;
    return { jobId: id ?? service, triggered: true, ...acceptance };
  });
  configured.triggerJob.handler(({ context }) => {
    // @ts-expect-error The exported implementer retains the exact application context.
    const missing = context.missing;
    void missing;
    return { jobId: context.service, triggered: true, ...acceptance };
  });
  configured.triggerJob.handler(({ input }) => ({
    jobId: input.id ?? 'job',
    // @ts-expect-error Procedure outputs retain their exact boolean field type.
    triggered: 'yes',
    ...acceptance,
  }));
  type GetJobInput = SchemaInput<
    NonNullable<WorkersContractRouteSchemas<'getJob'>['__TInputSchema']>['type']
  >;
  // @ts-expect-error Known route inputs retain the concrete string id.
  const invalid: GetJobInput = { id: 7 };
  void invalid;
  assertEquals(typeof route, 'object');
  assertEquals(typeof rebound.getJob.handler, 'function');
  assertEquals(typeof core.middleware, 'function');
  assertEquals(typeof core.use, 'function');
  assertEquals(typeof core.router, 'function');
  assertEquals(typeof core.lazy, 'function');
});
