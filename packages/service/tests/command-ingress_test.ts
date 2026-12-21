import { accessMeta, routeMeta } from '@netscript/contracts';
import { assertEquals, assertRejects } from '@std/assert';
import { call, implement, ORPCError } from '@orpc/server';
import { z } from 'zod';
import { commandBaseContract } from '@netscript/contracts/commands';
import {
  type AuthenticatorPort,
  createService,
  type ServiceHandlerContext,
} from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { bindCommand, createCommandExecutor } from '@netscript/service/commands';
import { createMemoryCommandStore } from '@netscript/service/commands/testing';
import { wrapRouterWithProcedurePipeline } from '../src/middleware/procedure-pipeline.ts';
import { buildServicePipelineConfig } from '../src/builder/service-pipeline-wiring.ts';
import {
  brandVerifiedPrincipal,
  createRequestPrincipalScope,
} from '../src/runtime/verified-principal.ts';
import { command } from './_fixtures/command-executor-fixture.ts';
import { policy, principal } from './_fixtures/binding.ts';

const contract = {
  edit: commandBaseContract.meta(routeMeta({ method: 'POST', path: '/edit' }))
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({ value: z.string() })).output(z.string()),
};
const api = implement(contract).$context<ServiceHandlerContext>();
for (const transport of ['rpc', 'openapi']) {
  for (const exemption of ['normal', 'anonymous', 'protect']) {
    Deno.test('required command ' + transport + ' ' + exemption, async () => {
      const subjects: string[] = [];
      let authentications = 0;
      const executor = createCommandExecutor({ store: createMemoryCommandStore() });
      const edit = api.edit.handler(bindCommand(
        executor,
        command((ctx) => {
          subjects.push(ctx.envelope.actor.subject);
          return Promise.resolve(ctx.envelope.input.value);
        }),
        policy,
      ));
      const app = createService({ edit }, { name: 'trusted-commands' })
        .withAuthn({
          ...(exemption === 'anonymous'
            ? { allowAnonymous: ['/api'] }
            : exemption === 'protect'
            ? { protect: ['/other'] }
            : {}),
          authenticator: {
            authenticate(request) {
              authentications++;
              return request.header('authorization') === 'trusted'
                ? { ok: true, principal: { ...principal } }
                : { ok: false, reason: 'missing_token' };
            },
          },
        }).withAuthz({ authorizer: createContractAuthorizer(contract) })
        .withContext(() => ({ principal: { ...principal, subject: 'forged' } }))
        .withRPC().build();
      const statuses = [];
      for (const token of ['', 'trusted']) {
        const response = await app.request(transport === 'rpc' ? '/api/rpc/edit' : '/api/edit', {
          method: 'POST',
          headers: {
            ...(transport === 'rpc' ? { 'X-NetScript-RPC-Protocol': 'orpc-v2' } : {}),
            'content-type': 'application/json',
            'authorization': token,
            'idempotency-key': 'unique-command-001',
          },
          body: transport === 'rpc' ? '{"json":{"value":"ok"}}' : '{"value":"ok"}',
        });
        statuses.push(response.status);
        await response.text();
      }
      assertEquals({ authentications, statuses, subjects }, {
        authentications: 2,
        statuses: [401, 200],
        subjects: ['subject'],
      });
    });
  }
}

Deno.test('an opted-in local service accepts an explicitly trusted live principal and refuses stale or untrusted sources', async () => {
  const origin: AuthenticatorPort = {
    authenticate: () => ({ ok: false, reason: 'missing_token' }),
  };
  const caller = { ...principal, claims: { tenant: 'alpha' } };
  const scope = createRequestPrincipalScope();
  brandVerifiedPrincipal(caller, {
    serviceId: Symbol('origin'),
    serviceName: 'origin',
    authenticator: origin,
    verifiedAtMs: Date.now(),
    requestScope: scope,
  });
  let authCalls = 0;
  const subjects: string[] = [];
  const auth: AuthenticatorPort = {
    authenticate() {
      authCalls++;
      return { ok: false, reason: 'missing_token' };
    },
  };
  function invoke(trustSharedPrincipal: boolean, allowlisted: boolean) {
    const executor = createCommandExecutor({ store: createMemoryCommandStore() });
    const edit = api.edit.handler(bindCommand(
      executor,
      command((ctx) => {
        subjects.push(ctx.envelope.actor.subject);
        return Promise.resolve(ctx.envelope.input.value);
      }),
      policy,
    ));
    const router = wrapRouterWithProcedurePipeline(
      { edit },
      buildServicePipelineConfig({
        serviceId: Symbol('receiver'),
        serviceName: 'receiver',
        authnOptions: {
          authenticator: auth,
          trustSharedPrincipal,
          trustedVerifiers: new Set([allowlisted ? origin : auth]),
        },
        authzOptions: null,
        boundContractAuth: undefined,
        procedureRateLimitStages: [],
        lifecycleTracker: undefined,
      }),
    );
    const context = {
      principal: caller,
      idempotencyKey: 'local-command-001',
      requestId: 'nested-local',
    };
    return call(router.edit, { value: 'ok' }, { context });
  }
  try {
    assertEquals(await invoke(true, true), 'ok');
    assertEquals(authCalls, 0);
    for (const [trust, listed] of [[false, true], [true, false]]) {
      const error = await assertRejects(() => invoke(trust, listed), ORPCError);
      assertEquals(error.code, 'UNAUTHORIZED');
    }
  } finally {
    scope.end();
  }
  const stale = await assertRejects(() => invoke(true, true), ORPCError);
  assertEquals(stale.code, 'UNAUTHORIZED');
  assertEquals(authCalls, 3);
  assertEquals(subjects, ['subject']);
});
