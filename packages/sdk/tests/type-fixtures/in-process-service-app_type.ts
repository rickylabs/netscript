import type { ServiceApp } from '@netscript/service';
import {
  createServiceClient,
  defineSdkClientContribution,
  type SdkClientContributionContext,
  type ServiceClient,
  type ServiceClientContext,
  type ServiceClientTransport,
} from '../../src/client/mod.ts';
import {
  createInProcessServiceClient,
  createInProcessServiceRegistry,
  createInProcessTransport,
  type InProcessServiceApp,
} from '../../src/in-process/mod.ts';
import { defineServices } from '../../src/presets/mod.ts';
import type { ContractProcedureLike, ContractSchema } from '../../src/ports/service-client.ts';

interface GetOrderInput {
  readonly id: string;
}

interface Order {
  readonly id: string;
  readonly total: number;
}

type Schema<TInput, TOutput> = ContractSchema & {
  readonly '~standard': {
    readonly types: {
      readonly input: TInput;
      readonly output: TOutput;
    };
  };
};

type Procedure<TInput, TOutput> = ContractProcedureLike<
  Schema<TInput, TInput>,
  Schema<TOutput, TOutput>
>;

declare const ordersContract: {
  readonly get: Procedure<GetOrderInput, Order>;
};

declare const builtServiceApp: ServiceApp;

// 1. ServiceApp from @netscript/service is structurally assignable to InProcessServiceApp with zero casts.
const mountedApp: InProcessServiceApp = builtServiceApp;
const registry = createInProcessServiceRegistry();
registry.register('orders', builtServiceApp);

const directTransport: ServiceClientTransport = createInProcessTransport({ app: builtServiceApp });
const registryTransport: ServiceClientTransport = createInProcessTransport({ registry });
const defaultRegistryTransport: ServiceClientTransport = createInProcessTransport();

// 2. Contributions + inference parity between createServiceClient and createInProcessServiceClient.
const partitionedContrib = defineSdkClientContribution<{ tenant: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'fixture:tenant',
  context: { tenant: 'required' },
  headerKeys: ['x-tenant'],
  responseCache: {
    mode: 'partitioned',
    partition: ({ context }) => context.tenant,
  },
  prepare: ({ context }) => ({ headers: { 'x-tenant': context.tenant } }),
});

const directOnlyContrib = defineSdkClientContribution<{ secret: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'fixture:secret',
  context: { secret: 'required' },
  headerKeys: ['authorization'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({ headers: { authorization: `Bearer ${context.secret}` } }),
});

const contributions = [partitionedContrib] as const;

const viaCreateServiceClient = createServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  transport: directTransport,
  contributions,
});

const viaCreateInProcess = createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  app: builtServiceApp,
  contributions,
});

const viaRegistryInProcess = createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  registry,
  contributions,
});

const viaDefaultRegistryInProcess = createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  contributions,
});

type ExpectedClient = ServiceClient<
  typeof ordersContract,
  ServiceClientContext & SdkClientContributionContext<typeof contributions>
>;

const check1: ExpectedClient = viaCreateServiceClient;
const check2: ExpectedClient = viaCreateInProcess;
const check3: ExpectedClient = viaRegistryInProcess;
const check4: ExpectedClient = viaDefaultRegistryInProcess;
const callResult: Promise<Order> = check2.get({ id: 'ord_1' }, { context: { tenant: 'acme' } });

// @ts-expect-error tenant context is required by the contribution tuple.
check2.get({ id: 'ord_1' });

// 3. defineServices preserves queries, queryUtils, and direct-only omission with in-process transport.
const services = defineServices({
  orders: {
    contract: ordersContract,
    contributions: [partitionedContrib] as const,
    transport: registryTransport,
  },
  secretOrders: {
    contract: ordersContract,
    contributions: [directOnlyContrib] as const,
    transport: directTransport,
  },
});

const ordersQuery = services.queries.orders.get({ id: 'ord_1' }, { context: { tenant: 'acme' } });
const ordersKey = services.queryUtils.orders.get.queryKey({
  input: { id: 'ord_1' },
  context: { tenant: 'acme' },
});
const secretClientCall = services.clients.secretOrders.get(
  { id: 'ord_2' },
  { context: { secret: 'tok' } },
);

// @ts-expect-error direct-only service must be omitted from defineServices().queries.
const forbiddenQueries = services.queries.secretOrders;

// @ts-expect-error direct-only service must be omitted from defineServices().queryUtils.
const forbiddenUtils = services.queryUtils.secretOrders;

// 4. Mutually exclusive app vs registry arms fail compilation.
// @ts-expect-error app and registry are mutually exclusive in createInProcessTransport.
createInProcessTransport({ app: builtServiceApp, registry });

// @ts-expect-error app and registry are mutually exclusive in createInProcessServiceClient.
createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  app: builtServiceApp,
  registry,
});

createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  app: builtServiceApp,
  // @ts-expect-error resolveServiceUrl is omitted on createInProcessServiceClient.
  resolveServiceUrl: () => 'https://orders.example.test',
});

void mountedApp;
void defaultRegistryTransport;
void check1;
void check3;
void check4;
void callResult;
void ordersQuery;
void ordersKey;
void secretClientCall;
void forbiddenQueries;
void forbiddenUtils;
