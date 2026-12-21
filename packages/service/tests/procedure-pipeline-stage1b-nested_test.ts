import { assert, assertEquals, assertExists } from '@std/assert';
import { safe } from '@orpc/client';
import {
  type AnyProcedure,
  call,
  createRouterClient,
  implement,
  ORPCError,
  os,
} from '@orpc/server';
import { z } from 'zod';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { createContractAuthorizer, createService, type Principal } from '../mod.ts';
import { createStaticCredentialAuthenticator } from '../src/auth/mod.ts';
import {
  PIPELINE_EXECUTED_SYMBOL,
  wrapRouterWithProcedurePipeline,
} from '../src/middleware/procedure-pipeline.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';
import { createMemoryRateLimitStore, type RateLimitStore } from '../src/rate-limit/mod.ts';

const NestedContract = {
  publicProxy: baseContract
    .meta(routeMeta({ method: 'POST', path: '/nested/public' }))
    .meta(accessMeta({ authentication: 'none' }))
    .input(z.object({ mode: z.enum(['direct', 'spread', 'client']) }))
    .output(z.object({ blockedCode: z.string() })),
  userProxy: baseContract
    .meta(routeMeta({ method: 'POST', path: '/nested/user' }))
    .meta(accessMeta({
      authentication: 'required',
      authorization: { scopes: ['orders:read'] },
    }))
    .input(z.object({ target: z.enum(['admin', 'internal']) }))
    .output(z.object({ blockedCode: z.string() })),
  restrictedAdmin: baseContract
    .meta(routeMeta({ method: 'POST', path: '/nested/admin' }))
    .meta(accessMeta({
      authentication: 'required',
      authorization: { scopes: ['admin:write'] },
    }))
    .output(z.object({ secret: z.string() })),
  internalReindex: baseContract
    .meta(routeMeta({ method: 'POST', path: '/nested/internal' }))
    .meta(accessMeta({ authentication: 'required', audience: 'internal' }))
    .output(z.object({ reindexed: z.boolean() })),
};

function readBlockedCode(error: unknown): string {
  assert(error instanceof ORPCError, `Expected ORPCError, got ${String(error)}`);
  return error.code;
}

Deno.test('Stage 1b nested: same-service call() / spread / createRouterClient forwarding context never bypasses authn, authz, or internal audience', async () => {
  const authenticator = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: {
      'alice-token': { subject: 'user:alice', scopes: ['orders:read'], roles: ['member'] },
    },
  });

  let adminHandlerHits = 0;
  let internalHandlerHits = 0;
  let mwNestedBlockedCode: string | undefined;

  const impl = implement(NestedContract).$context<{ principal?: Principal }>();
  const restrictedAdmin = impl.restrictedAdmin.handler(() => {
    adminHandlerHits += 1;
    return { secret: 'top-secret' };
  });
  const internalReindex = impl.internalReindex.handler(() => {
    internalHandlerHits += 1;
    return { reindexed: true };
  });

  type WrappedTargets = {
    readonly restrictedAdmin: AnyProcedure;
    readonly internalReindex: AnyProcedure;
  };
  let targets: WrappedTargets | undefined;

  const userMiddleware = impl.$context<{ principal?: Principal }>().middleware(
    async ({ context, next }) => {
      if (targets) {
        const res = await safe(
          call(targets.restrictedAdmin, undefined, {
            context: context as Record<string, unknown>,
          }),
        );
        mwNestedBlockedCode = res.isSuccess ? 'UNEXPECTED_SUCCESS' : readBlockedCode(res.error);
      }
      return await next();
    },
  );

  const rawRouter = impl.router({
    publicProxy: impl.publicProxy.use(userMiddleware).handler(
      async ({ input, context }): Promise<{ blockedCode: string }> => {
        assertExists(targets);
        const res = input.mode === 'direct'
          ? await safe(
            call(targets.restrictedAdmin, undefined, {
              context: context as Record<string, unknown>,
            }),
          )
          : input.mode === 'spread'
          ? await safe(
            call(targets.restrictedAdmin, undefined, {
              context: { ...(context as Record<string, unknown>) },
            }),
          )
          : await safe(
            createRouterClient(targets, {
              context: context as Record<string, unknown>,
            }).restrictedAdmin(),
          );
        assertEquals(res.isSuccess, false, `mode=${input.mode} must NOT bypass authn`);
        return { blockedCode: readBlockedCode(res.error) };
      },
    ),
    userProxy: impl.userProxy.handler(
      async ({ input, context }): Promise<{ blockedCode: string }> => {
        assertExists(targets);
        const res = input.target === 'admin'
          ? await safe(
            call(targets.restrictedAdmin, undefined, {
              context: context as Record<string, unknown>,
            }),
          )
          : await safe(
            call(targets.internalReindex, undefined, {
              context: context as Record<string, unknown>,
            }),
          );
        assertEquals(res.isSuccess, false, `target=${input.target} must NOT bypass authz`);
        return { blockedCode: readBlockedCode(res.error) };
      },
    ),
    restrictedAdmin,
    internalReindex,
  });

  const started = await createService(rawRouter, { name: 'nested-same-service' })
    .withAuthn({ authenticator })
    .withAuthz({ authorizer: createContractAuthorizer(NestedContract) })
    .withRPC()
    .start();

  try {
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const wrapped = internals.wrappedRouter as typeof rawRouter;
    targets = wrapped;

    // 1. Anonymous HTTP and direct calls to publicProxy forwarding { context }, { ...context },
    //    and createRouterClient(..., { context }) must ALL fail closed on restrictedAdmin!
    for (const mode of ['direct', 'spread', 'client'] as const) {
      mwNestedBlockedCode = undefined;
      const httpRes = await started.app.request('/api/rpc/publicProxy', {
        method: 'POST',
        headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
        body: JSON.stringify({ json: { mode } }),
      });
      assertEquals(httpRes.status, 200);
      assertEquals((await httpRes.json()).json, { blockedCode: 'UNAUTHORIZED' });
      assertEquals(mwNestedBlockedCode, 'UNAUTHORIZED');

      const directRes = await call(wrapped.publicProxy, { mode }, { context: {} });
      assertEquals(directRes, { blockedCode: 'UNAUTHORIZED' });
    }

    // 2. Authenticated user forwarding { context } from userProxy to restrictedAdmin -> FORBIDDEN,
    //    and to internalReindex -> UNAUTHORIZED (internal audience rejects non-internal brand).
    const httpAdmin = await started.app.request('/api/rpc/userProxy', {
      method: 'POST',
      headers: {
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
        authorization: 'Bearer alice-token',
      },
      body: JSON.stringify({ json: { target: 'admin' } }),
    });
    assertEquals(httpAdmin.status, 200);
    assertEquals((await httpAdmin.json()).json, { blockedCode: 'FORBIDDEN' });

    const httpInternal = await started.app.request('/api/rpc/userProxy', {
      method: 'POST',
      headers: {
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
        authorization: 'Bearer alice-token',
      },
      body: JSON.stringify({ json: { target: 'internal' } }),
    });
    assertEquals(httpInternal.status, 200);
    assertEquals((await httpInternal.json()).json, { blockedCode: 'UNAUTHORIZED' });

    assertEquals(adminHandlerHits, 0);
    assertEquals(internalHandlerHits, 0);
  } finally {
    await started.stop();
  }
});

Deno.test('Stage 1b nested: non-started wrapped routers strip PIPELINE_EXECUTED_SYMBOL and still enforce rate limits on nested calls', async () => {
  let quotaHits = 0;
  const backing = createMemoryRateLimitStore();
  const countingStore: RateLimitStore = {
    consume: (req) => {
      quotaHits += 1;
      return backing.consume(req);
    },
  };
  const serviceId = Symbol('no-lifecycle-svc');

  const inner = os.handler(({ context }): { ok: boolean } => {
    assertEquals(Reflect.get(context as object, PIPELINE_EXECUTED_SYMBOL), undefined);
    return { ok: true };
  });
  const holder: { inner?: typeof inner } = {};

  const raw = {
    inner,
    outer: os.handler(async ({ context }): Promise<{ ok: boolean }> => {
      assertExists(holder.inner);
      return await call(holder.inner, undefined, {
        context: context as Record<string, unknown>,
      });
    }),
  };

  const wrapped = wrapRouterWithProcedurePipeline(raw, {
    serviceId,
    serviceName: 'no-lifecycle-svc',
    rateLimitStages: [{
      store: countingStore,
      enforce: async () => {
        await countingStore.consume({ key: 'k', limit: 10, windowMs: 60_000, now: Date.now() });
      },
    }],
  });
  holder.inner = wrapped.inner;

  // Even when a caller supplies PIPELINE_EXECUTED_SYMBOL on outer, handler boundary strips it so inner executes!
  const result = await call(wrapped.outer, undefined, {
    context: { [PIPELINE_EXECUTED_SYMBOL]: new Set([serviceId]) } as Record<string, unknown>,
  });
  assertEquals(result, { ok: true });
  assertEquals(
    quotaHits,
    1,
    'outer skipped via caller symbol, inner ran after handler-boundary strip',
  );

  // Normal outer -> inner call runs quota on BOTH outer and inner (2 consumes).
  quotaHits = 0;
  assertEquals(await call(wrapped.outer, undefined, { context: {} }), { ok: true });
  assertEquals(quotaHits, 2);
});
