import { oc } from '@orpc/contract';
import { z } from 'zod';
import { createServiceClient, defineSdkClientContribution } from '../../src/client/mod.ts';
import {
  createDirectQueryFactory,
  type DirectQueryFactory,
  type QueryFactory,
} from '../../src/query/mod.ts';

const contract = {
  list: oc.input(z.object({ limit: z.number() })).output(z.array(z.string())),
};
const session = defineSdkClientContribution<{ session: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'app:session',
  context: { session: 'required' },
  headerKeys: ['x-session'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({ headers: { 'x-session': context.session } }),
});
const client = createServiceClient({
  contract,
  serviceName: 'members',
  contributions: [session] as const,
});
const input = { limit: 20 };
const request = { context: { session: 'fixture-only' } };

const members = createDirectQueryFactory('members', contract, client, { scope: 'user-a' });
const direct: Promise<string[]> = members.list(input, request);
const loaded: Promise<string[]> = members.list.queryOptions(input, request).queryFn();
const mutated: Promise<string[]> = members.list.mutationOptions(request).mutationFn(input);
const key: readonly unknown[] = members.list.clientKey(input);
void [direct, loaded, mutated, key];
void members.list.queryOptions(input, { ...request, staleTime: 1_000 });

// @ts-expect-error the factory needs its options
createDirectQueryFactory('members', contract, client);
// @ts-expect-error the options need a scope
createDirectQueryFactory('members', contract, client, {});
// @ts-expect-error required contribution context cannot be omitted from a call
void members.list(input);
// @ts-expect-error required contribution context cannot be omitted from query options
void members.list.queryOptions(input);
// @ts-expect-error required contribution context cannot be omitted from mutation options
void members.list.mutationOptions();
// @ts-expect-error contract input stays inferred
void members.list.clientKey({ limit: '20' });
// @ts-expect-error a server-cache lifetime has no effect on a direct query
void members.list.queryOptions(input, { ...request, cacheTime: 1_000 });
// @ts-expect-error a direct action cannot read the server cache
void members.list.getCachedData;
// @ts-expect-error a direct action cannot read the server cache
void members.list.getCachedEntry;
// @ts-expect-error a direct action cannot fill the server cache
void members.list.prefetch;
// @ts-expect-error a direct action has no server-cache entries to invalidate
void members.list.invalidate;
// @ts-expect-error a direct action has no server-cache key
void members.list.key;
// @ts-expect-error a direct factory has no server-cache entries to invalidate
void members.invalidate;

type Context = Parameters<typeof members.list>[1]['context'];
declare const directFactory: DirectQueryFactory<typeof contract, Context>;
// @ts-expect-error code that needs the server cache cannot receive a direct factory
const cachedFactory: QueryFactory<typeof contract, Context> = directFactory;
void cachedFactory;

const nestedContract = { rooms: contract };
const nestedClient = createServiceClient({
  contract: nestedContract,
  serviceName: 'members',
  contributions: [session] as const,
});
const rooms = createDirectQueryFactory('rooms', nestedContract.rooms, nestedClient.rooms, {
  scope: 'user-a',
});
const nestedOutput: Promise<string[]> = rooms.list(input, request);
void nestedOutput;
// @ts-expect-error a nested router is no action of the factory
void createDirectQueryFactory('members', nestedContract, nestedClient, { scope: 'user-a' }).rooms;
