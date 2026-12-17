import { AsyncLocalStorage } from 'node:async_hooks';
import { env, pid } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createService,
  type ServiceBuilder,
  type ServiceHandlerContext,
  type ServiceRouter,
} from '@netscript/service';
import {
  createScopeAuthorizer,
  createStaticCredentialAuthenticator,
} from '@netscript/service/auth';
import { type ContractProcedure, oc, type Schema } from 'npm:@orpc/contract@^1.17.3';
import { implement } from 'npm:@orpc/server@^1.17.3';
import { z } from 'zod';
import { caller, record } from './utils.ts';

export interface Order {
  id: string;
  owner: string;
  ambient: string | null;
  path: string;
  pid: number;
}
type Input = { id: string };
export const contract: {
  read: ContractProcedure<
    Schema<Input, Input>,
    Schema<Order, Order>,
    Record<never, never>,
    Record<never, never>
  >;
} = {
  read: oc.route({ method: 'POST', path: '/item' }).input(z.object({ id: z.string() }))
    .output(
      z.object({
        id: z.string(),
        owner: z.string(),
        ambient: z.string().nullable(),
        path: z.string(),
        pid: z.number(),
      }),
    ),
};

// Each paired request waits until the other principal has entered the same service.
const pairs = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
async function overlap(id: string) {
  const key = id.slice(0, -1);
  const pair = pairs.get(key);
  if (pair) {
    pairs.delete(key);
    pair.resolve();
    return;
  }
  const gate = Promise.withResolvers<void>();
  pairs.set(key, gate);
  const timeout = setTimeout(() => gate.reject(new Error('Missing peer ' + id)), 3000);
  try {
    await gate.promise;
  } finally {
    clearTimeout(timeout);
    pairs.delete(key);
  }
}

const principal = new AsyncLocalStorage<string>();
type HostRequest = Request & {
  runtime?: { name?: string };
  waitUntil?(work: Promise<unknown>): void;
};
const os = implement(contract).$context<ServiceHandlerContext<{ request: HostRequest }>>();
const router = os.router({
  read: os.read.handler(async ({ input, context, signal }) => {
    const { request } = context;
    const owner = context.principal?.subject;
    if (!owner) throw new Error('Missing principal');
    return await principal.run(owner, async () => {
      const path = new URL(request.url).pathname;
      record('entered', {
        id: input.id,
        owner,
        path,
        runtime: request.runtime?.name,
        traceparent: request.headers.get('traceparent'),
      });
      request.waitUntil?.(delay(1).then(() => record('waitUntil', { id: input.id })));
      if (input.id.startsWith('pair-')) await overlap(input.id);
      if (input.id.startsWith('hold-')) {
        try {
          await delay(8000, undefined, { signal });
        } catch (error) {
          if (signal?.aborted) record('cancelled', { id: input.id });
          throw error;
        }
      } else await delay(20);
      const ambient = caller.getStore() ?? null;
      record('completed', { id: input.id, owner: principal.getStore(), ambient });
      return { id: input.id, owner: principal.getStore()!, ambient, path, pid };
    });
  }),
});

export const ordersServiceBuilder: Pick<ServiceBuilder<ServiceRouter>, 'start' | 'onShutdown'> =
  createService({ v1: { 'orders-rpc': router } }, { name: 'orders' })
    .withContext((c) => ({ request: c.req.raw }))
    .withAuthn({
      authenticator: createStaticCredentialAuthenticator({
        credentials: {
          alice: { subject: 'alice', scopes: ['orders:read'], roles: [] },
          bob: { subject: 'bob', scopes: ['orders:read'], roles: [] },
          denied: { subject: 'denied', scopes: [], roles: [] },
        },
      }),
    })
    .withAuthz({
      authorizer: createScopeAuthorizer({
        rules: [{ match: () => true, requireScopes: ['orders:read'] }],
      }),
    })
    .withRPC({ traceContext: true })
    .onStartup(async () => {
      record('starting', { caller: caller.getStore() ?? null });
      await delay(Number(env.START_DELAY_MS || 0));
      if (env.FAIL_START === 'builder') throw new Error('intentional builder failure');
      record('started');
    })
    .onShutdown(async ({ reason }) => {
      await delay(10);
      record('stopped', { reason });
    });
