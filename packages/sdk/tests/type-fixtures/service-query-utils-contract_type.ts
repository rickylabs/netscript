import type { ContractProcedureLike, ContractSchema } from '../../src/ports/service-client.ts';
import type { ServiceQueryUtils } from '../../src/ports/service-query-utils.ts';

interface ListOrdersInput {
  readonly page: number;
  readonly limit?: number;
}

interface OrderSummary {
  readonly id: string;
  readonly total: number;
}

interface ListOrdersOutput {
  readonly items: readonly OrderSummary[];
}

interface WatchOrderInput {
  readonly id: string;
}

type WatchOrderOutput = AsyncIterable<OrderSummary>;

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

declare const serviceContract: {
  readonly orders: {
    readonly list: Procedure<ListOrdersInput, ListOrdersOutput>;
    readonly watch: Procedure<WatchOrderInput, WatchOrderOutput>;
  };
};

declare const utils: ServiceQueryUtils<typeof serviceContract>;

const queryOptions = utils.orders.list.queryOptions({
  input: { page: 1, limit: 20 },
  staleTime: 1_000,
});
declare const queryContext: Parameters<typeof queryOptions.queryFn>[0];
const queryData: Promise<ListOrdersOutput> | ListOrdersOutput = queryOptions.queryFn(
  queryContext,
);
const queryKey: readonly unknown[] = utils.orders.list.queryKey({
  input: { page: 1 },
});
const key = utils.orders.key();
const partialRouterKey: readonly string[] = key.length === 3 ? key[1] : key[0];

const mutationOptions = utils.orders.list.mutationOptions({
  onSuccess(data, variables) {
    const order: OrderSummary | undefined = data.items[0];
    const page: number = variables.page;
    void order;
    void page;
  },
});
const mutationFn:
  | ((input: ListOrdersInput, context: never) => Promise<ListOrdersOutput> | ListOrdersOutput)
  | undefined = mutationOptions.mutationFn;

const streamedOptions = utils.orders.watch.streamedOptions({
  input: { id: 'ord_123' },
  fnOptions: { refetchMode: 'append', maxChunks: 10 },
});
utils.orders.watch.streamedKey({
  input: { id: 'ord_123' },
  // @ts-expect-error oRPC v2 does not support replace mode.
  fnOptions: { refetchMode: 'replace' },
});
declare const streamedContext: Parameters<typeof streamedOptions.queryFn>[0];
const streamedData: Promise<readonly OrderSummary[]> | readonly OrderSummary[] = streamedOptions
  .queryFn(streamedContext);

const liveOptions = utils.orders.watch.liveOptions({
  input: { id: 'ord_123' },
});
declare const liveContext: Parameters<typeof liveOptions.queryFn>[0];
const liveData: Promise<OrderSummary> | OrderSummary = liveOptions.queryFn(liveContext);

const infiniteOptions = utils.orders.list.infiniteOptions({
  input: (pageParam: number) => ({ page: pageParam }),
  initialPageParam: 1,
  getNextPageParam: () => undefined,
});
declare const infiniteContext: Parameters<typeof infiniteOptions.queryFn>[0];
const pageData: Promise<ListOrdersOutput> | ListOrdersOutput = infiniteOptions.queryFn(
  infiniteContext,
);

void queryData;
void queryKey;
void partialRouterKey;
void mutationFn;
void streamedData;
void liveData;
void pageData;
