import {
  type IslandQueryOptions,
  useIslandQuery,
  useIslandSuspenseQuery,
  useQuery,
  useSuspenseQuery,
} from '@netscript/fresh/query';
import type { ServiceProcedureQueryResult } from '@netscript/sdk/query-client';
import { createRouterUtils } from '@orpc/tanstack-query';
import { createRouterClient, os } from '@orpc/server';

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true
  : false;

interface Order {
  id: string;
  at: Date;
}
const order = { id: 'one', at: new Date(0) };
const utils = createRouterUtils(createRouterClient({
  read: os.handler(() => order),
  updates: os.handler(async function* () {
    yield order;
  }),
}));

/** Exercise the hook overloads without a render. */
export function QueryExamples({ sdk }: { sdk: ServiceProcedureQueryResult<Order> }): object {
  const opts = utils.read.queryOptions();
  const typed: IslandQueryOptions<Order> = sdk;
  const a = useQuery<Order>(sdk);
  const b = useIslandQuery<Order, Error>(opts);
  const c = useSuspenseQuery<Order, Error, string>({ ...opts, select: (value) => value.id });
  const d = useIslandSuspenseQuery(typed);
  const stream = useQuery(utils.updates.streamedOptions());
  const live = useQuery(utils.updates.liveOptions());
  const row = useQuery({
    queryKey: ['orders', 123] as const,
    queryFn: ({ queryKey, signal, meta, client }) => {
      const exact: 123 = queryKey[1];
      signal.throwIfAborted();
      return client.getQueryData<Order>(queryKey) ?? { ...order, id: String(meta?.id ?? exact) };
    },
  });
  const value: Date | undefined = row.data?.at;
  type _ContextRequired = Assert<Equal<Parameters<typeof typed.queryFn>['length'], 1>>;
  type _DecodedDate = Assert<Equal<NonNullable<typeof row.data>['at'], Date>>;
  return (
    <p>
      {value?.toISOString()}
      {a.data?.id}
      {b.data?.id}
      {c.data}
      {d.data.id}
      {stream.data?.[0]?.id}
      {live.data?.id}
    </p>
  );
}
