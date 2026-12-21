import {
  type DehydratedState,
  dehydrateQueryClient,
  HydrationBoundary,
  QueryIsland,
} from '@netscript/fresh/query';
import { createSsrQueryClient, withSsrQueryClient } from '@netscript/fresh/query/ssr';
import type { ServiceProcedureQueryResult } from '@netscript/sdk/query-client';

export async function loadOrders(
  signal: AbortSignal,
  query: ServiceProcedureQueryResult<{ id: string }[]>,
): Promise<DehydratedState> {
  return await withSsrQueryClient({ signal, deadlineMs: 1000 }, async (client) => {
    await client.prefetchQuery(query);
    return dehydrateQueryClient(client);
  });
}
export async function seed(): Promise<DehydratedState> {
  await using client = createSsrQueryClient();
  client.setQueryData(['time'], new Date());
  return dehydrateQueryClient(client);
}
export function Orders({ state }: { state: Awaited<ReturnType<typeof loadOrders>> }): object {
  return (
    <HydrationBoundary state={state}>
      <QueryIsland>
        <span>Orders</span>
      </QueryIsland>
    </HydrationBoundary>
  );
}
