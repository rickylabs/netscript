import { createORPCErrorConstructorMap } from '@orpc/contract';
import { ORPCError } from '@orpc/client';
import { clientErrorWithStatus } from '../src/client/errors.ts';
import { assert, assertEquals } from '@std/assert';
import { implement } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { baseContract, defineContractErrors, SuccessSchema } from '@netscript/contracts';
import { z } from 'zod';
import { createServiceClient, safe } from '../src/client/mod.ts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true
  : false;
type Assert<T extends true> = T;

const inviteErrors = defineContractErrors({
  ALREADY_MEMBER: { status: 409 },
  EXPIRED: { status: 410, data: undefined },
  QUOTA: { status: 429, data: z.object({ limit: z.number() }) },
});
const contract = {
  invite: baseContract.errors(inviteErrors.definitions).input(z.object({ name: z.string() }))
    .output(SuccessSchema),
};

async function checkMixedErrors() {
  const client = createServiceClient({ serviceName: 'members', contract });
  const result = await safe(client.invite({ name: 'alice' }));
  if (result.isDefined) {
    const error = result.error;
    if (error.code === 'ALREADY_MEMBER') {
      type _NoPayload = Assert<Equal<typeof error.data, undefined>>;
      type _Status = Assert<Equal<typeof error.status, number>>;
    } else if (error.code === 'EXPIRED') {
      type _ExplicitUndefined = Assert<Equal<typeof error.data, undefined>>;
      type _Json = Assert<Equal<ReturnType<typeof error.toJSON>['data'], undefined>>;
    } else if (error.code === 'QUOTA') {
      type _Quota = Assert<Equal<typeof error.data, { limit: number }>>;
      // @ts-expect-error -- data must retain the schema's limit type.
      const _badLimit: string = error.data.limit;
    }
  }
}
void checkMixedErrors;

Deno.test('typed SDK retains status and data for a mixed declaration on v2 HTTP', async () => {
  const procedure = implement(contract).invite.handler(({ input, errors }) => {
    if (input.name === 'member') throw errors.ALREADY_MEMBER();
    throw errors.QUOTA({ data: { limit: 5 } });
  });
  const handler = new RPCHandler({ invite: procedure }, {
    errorStatuses: inviteErrors.errorStatusMap,
  });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const request = new Request(url, init);
      assertEquals(request.headers.get('X-NetScript-RPC-Protocol'), 'orpc-v2');
      const result = await handler.handle(request, { prefix: '/api/rpc/v1/members' });
      assert(result.matched);
      return result.response;
    };
    const client = createServiceClient({
      contract,
      serviceName: 'members',
      resolveServiceUrl: () => 'https://example.test',
    });
    const member = await safe(client.invite({ name: 'member' }));
    assert(member.isDefined);
    assertEquals(member.error.code, 'ALREADY_MEMBER');
    assertEquals(member.error.status, 409);
    assertEquals(member.error.data, undefined);
    assertEquals(member.definedError, member.error);
    assertEquals(member[2], member.error);
    assertEquals(Object.hasOwn(member.error.toJSON(), 'status'), false);
    const result = await safe(client.invite({ name: 'other' }));
    assert(result.definedError?.code === 'QUOTA');
    assertEquals(result.definedError.data.limit, 5);
    assertEquals(result.definedError.status, 429);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('declared status fills a missing transport status without changing wire data', () => {
  const nested = { members: contract };
  const path = ['members', 'invite'];
  const unknown = new ORPCError('ALREADY_MEMBER');
  assertEquals(clientErrorWithStatus(unknown, nested, path), unknown);
  const errors = createORPCErrorConstructorMap(inviteErrors.definitions);
  const original = errors.ALREADY_MEMBER();
  const local = clientErrorWithStatus(original, nested, path);
  assert(local instanceof ORPCError);
  assertEquals(Reflect.get(local, 'status'), 409);
  assertEquals(local.defined, true);
  assertEquals(local.toJSON(), original.toJSON());
  assertEquals(Object.hasOwn(original, 'status'), false);
  const mapped = errors.ALREADY_MEMBER({ cause: { response: { status: 412 } } });
  const actual = clientErrorWithStatus(mapped, nested, path);
  assert(actual instanceof ORPCError);
  assertEquals(Reflect.get(actual, 'status'), 412);
  const statusless = { invite: baseContract.errors({ ALREADY_MEMBER: { message: 'taken' } }) };
  assertEquals(clientErrorWithStatus(original, statusless, ['invite']), original);
});
