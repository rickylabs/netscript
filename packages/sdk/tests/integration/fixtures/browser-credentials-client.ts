/** Browser half of the cookie test: the published client APIs, bundled as one module. */
import { baseContract, routeMeta } from '@netscript/contracts';
import { type } from '@orpc/contract';
import { QueryClient } from '@tanstack/query-core';
import { createServiceClient } from '../../../src/client/mod.ts';
import { createDirectQueryFactory } from '../../../src/query/mod.ts';
import type { SdkClientTransportPolicy } from '../../../src/ports/mod.ts';

interface User {
  readonly user: string;
}

const contract = {
  whoami: baseContract.meta(routeMeta({ method: 'GET' })).output(type<User>()),
  rename: baseContract.meta(routeMeta({ method: 'POST' })).output(type<User>()),
};
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
});

/** Call one procedure and report the user that the service saw. */
export async function call(
  procedure: 'whoami' | 'rename',
  origin: string,
  credentials?: SdkClientTransportPolicy['credentials'],
): Promise<string> {
  const client = createServiceClient({
    contract,
    serviceName: 'sessions',
    resolveServiceUrl: () => origin,
    ...(credentials && { transportPolicy: { credentials } }),
  });
  try {
    return (await client[procedure]()).user;
  } catch (error) {
    return `rejected: ${error instanceof Error ? error.name : error}`;
  }
}

/** Load the signed-in user through one query client that outlives every session. */
export async function loadUser(
  origin: string,
  scope: string,
): Promise<{ readonly cached: User | null; readonly loaded: User }> {
  const client = createServiceClient({
    contract,
    serviceName: 'sessions',
    resolveServiceUrl: () => origin,
    transportPolicy: { credentials: 'include' },
  });
  const { whoami } = createDirectQueryFactory('sessions', contract, client, { scope });
  const options = whoami.queryOptions(undefined);
  const cached = queryClient.getQueryData<User>(options.queryKey) ?? null;
  return { cached, loaded: await queryClient.fetchQuery(options) };
}
