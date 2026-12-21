import { routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertThrows } from '@std/assert';
import { implement, ORPCError, os, ValidationError } from '@orpc/server';
import { z } from 'zod';
import { commandBaseContract } from '@netscript/contracts/commands';
import { createService, type ServiceHandlerContext } from '@netscript/service';
import { createScopeAuthorizer } from '@netscript/service/auth';
import {
  bindCommand,
  type CommandExecutor,
  createCommandExecutor,
  defineCommand,
  jsonCodec,
} from '@netscript/service/commands';
import {
  createMemoryCommandStore,
  type MemoryCommandBusiness,
} from '@netscript/service/commands/testing';
import { policy, principal } from './_fixtures/binding.ts';
import { tracked } from './_fixtures/command-executor-fixture.ts';

const id = z.object({ id: z.int().positive() });
const params = z.object({ id: z.coerce.number().int().positive() });
const note = id.extend({ author: z.int().positive(), text: z.string() });
type Note = z.infer<typeof note>;
type Id = z.infer<typeof id>;
const api = implement({
  edit: commandBaseContract.meta(routeMeta({
    method: 'PATCH',
    path: '/notes/{id}',
    inputStructure: 'detailed',
  }))
    .errors({ UNKNOWN_AUTHOR: { status: 422, message: 'Unknown author' } })
    .input(
      z.object({ params, body: z.strictObject({ author: z.int().positive(), text: z.string() }) })
        .transform(({ params, body }) => ({ ...params, ...body })),
    ).output(note),
  remove: commandBaseContract.meta(routeMeta({
    method: 'DELETE',
    path: '/notes/{id}',
    inputStructure: 'detailed',
    successStatus: 204,
  }))
    .input(z.object({ params, body: z.undefined() }).transform(({ params }) => params)).output(
      z.void(),
    ),
}).$context<ServiceHandlerContext>();

function fixture(auth = true) {
  const store = createMemoryCommandStore();
  const events: string[] = [];
  const executor = createCommandExecutor({ store: tracked(store, events) });
  const update = defineCommand<
    'notes.edit',
    Note & { tenant: string },
    Note,
    MemoryCommandBusiness
  >({
    name: 'notes.edit',
    definitionVersion: 1,
    records: { audit: 'forbidden', outbox: 'required' },
    idempotency: {
      scope: ({ actor }) => actor.subject,
      fingerprint: (input) => ({ ...input }),
      response: jsonCodec(note),
    },
    handle({ envelope, tx, publish }) {
      const { id, author, text, tenant } = envelope.input;
      tx.set(String(id), text);
      publish({
        destination: 'audit',
        topic: 'edited',
        payload: { id, author, text },
        codec: jsonCodec(note),
      });
      if (author === 99) throw new ORPCError('UNKNOWN_AUTHOR', {});
      if (author === 98) throw new Error('private database message');
      assertEquals(tenant, 'alpha');
      return Promise.resolve({ id, author, text });
    },
  });
  const deletion = defineCommand<'notes.delete', Id, Id, MemoryCommandBusiness>({
    name: 'notes.delete',
    definitionVersion: 1,
    records: { audit: 'forbidden', outbox: 'forbidden' },
    idempotency: {
      scope: ({ actor }) => actor.subject,
      fingerprint: (input) => input,
      response: jsonCodec(id),
    },
    handle({ envelope, tx }) {
      tx.set(String(envelope.input.id), 'deleted');
      return Promise.resolve(envelope.input);
    },
  });
  let projections = 0;
  const write = { ...policy, keyMode: 'sha256-hex' } as const;
  const edit = api.edit.handler(bindCommand(executor, update, {
    ...write,
    input: (input: Note, p) => {
      projections++;
      return { ...input, tenant: String(p.claims.tenant) };
    },
  }));
  const remove = api.remove.handler(
    bindCommand(executor, deletion, { ...write, output: () => undefined }),
  );
  function negativeProbes(unrelated: CommandExecutor<{ other: true }>) {
    // @ts-expect-error DELETE must project the stored object to undefined.
    api.remove.handler(bindCommand(executor, deletion, write));
    // @ts-expect-error The HTTP input has no tenant field.
    api.edit.handler(bindCommand(executor, update, write));
    // @ts-expect-error An unrelated transaction cannot be substituted.
    bindCommand(unrelated, update, write);
  }
  void negativeProbes;
  const builder = createService({ edit, remove }, { name: 'notes' });
  if (auth) {
    builder.withAuthn({
      authenticator: {
        authenticate(req) {
          const token = req.header('authorization');
          return token
            ? { ok: true, principal: { ...principal, roles: token === 'editor' ? ['editor'] : [] } }
            : { ok: false, reason: 'missing_token' };
        },
      },
    }).withAuthz({
      authorizer: createScopeAuthorizer({
        rules: [{ match: () => true, requireRoles: ['editor'] }],
      }),
    });
  }
  const app = builder.withBodyLimit({ maxBytes: 128 }).withContext((c) => {
    // Custom context fields and header writes must not affect the detached command.
    if (c.req.header('x-mutate')) {
      c.req.raw.headers.set('idempotency-key', 'changed');
      c.req.raw.headers.set('x-request-id', 'changed');
    }
    return {
      principal: { ...principal, subject: 'forged' },
      idempotencyKey: 'forged',
      requestId: c.req.header('x-shadow') ? 'custom' : { custom: true },
    };
  }).withRPC({ validationStatus: 422, smartCoercion: false }).build();
  return { app, store, events, projections: () => projections };
}
const good = JSON.stringify({ text: 'ok', author: 1 });

Deno.test('HTTP detailed PATCH/DELETE reject ambiguous inputs, detached key and principal govern execution', async () => {
  const { app, store, events, projections } = fixture();
  const server = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen() {} },
    (req) => app.fetch(req),
  );
  try {
    const url = 'http://127.0.0.1:' + server.addr.port +
      '/api/notes/05?idempotencyKey=spoof&tenant=beta';
    const request = async (
      body: string | undefined,
      key: string | string[] | null = 'k',
      method = 'PATCH',
      token = 'editor',
    ) => {
      const headers = new Headers({
        'content-type': 'application/json',
        'x-request-id': 'original',
      });
      if (token) headers.set('authorization', token);
      if (key !== null) {
        for (const value of [key].flat()) headers.append('idempotency-key', value);
      }
      const response = await fetch(url, { method, headers, body });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : undefined };
    };
    assertEquals((await request(good, 'k', 'PATCH', '')).status, 401);
    assertEquals((await request(good, 'k', 'PATCH', 'viewer')).status, 403);
    assertEquals((await request('x'.repeat(129))).status, 413);
    const invalid = { status: 422, body: { code: 'VALIDATION_ERROR' } };
    for (
      const body of [
        '{',
        'null',
        '[]',
        'true',
        '1',
        '"text"',
        JSON.stringify({ id: 99, text: 'x', author: 1 }),
        ...['"1"', 'true', '0.5', '9007199254740992', '1e999'].map((n) =>
          '{"text":"x","author":' + n + '}'
        ),
      ]
    ) {
      assertEquals(await request(body), invalid, body);
    }
    for (const key of [null, '', '  ', 'x y', 'x,y', ['x', 'y'], 'k'.repeat(257), 'é']) {
      assertEquals(await request(good, key), invalid, String(key));
    }
    for (const body of ['null', '{}', '[]', 'false', '{"id":99}']) {
      assertEquals(await request(body, 'd', 'DELETE'), invalid);
    }
    assertEquals([events.length, projections()], [0, 0]);
    const rejection = await request(JSON.stringify({ text: 'x', author: 99 }));
    assertEquals([rejection.status, rejection.body.code], [422, 'UNKNOWN_AUTHOR']);
    const unexpected = await request(JSON.stringify({ text: 'x', author: 98 }));
    assertEquals(unexpected.status, 500);
    assert(!JSON.stringify(unexpected).includes('private'));
    assertEquals(store.snapshot(), { business: {}, outbox: [], audit: [], receipts: [] });
    const success = { status: 200, body: { id: 5, text: 'ok', author: 1 } };
    assertEquals(await request(good), success);
    assertEquals(await request(good), success);
    const conflict = await request(good.replace('ok', 'changed'));
    assertEquals([conflict.status, conflict.body.code], [409, 'IDEMPOTENCY_KEY_REUSE']);
    const { business, outbox, receipts } = store.snapshot();
    assertEquals(business, { '5': 'ok' });
    assertEquals(outbox.length, 1);
    assertEquals(receipts.map((r) => [r.actorSubject, r.correlationId]), [['subject', 'original']]);
    for (let i = 0; i < 2; i++) {
      assertEquals(await request(undefined, 'd', 'DELETE'), { status: 204, body: undefined });
    }
    assertEquals(store.snapshot().business, { '5': 'deleted' });
  } finally {
    await server.shutdown();
  }
});

Deno.test('HTTP correlation IDs respect the UTF-8 byte budget without breaking replay', async () => {
  for (const value of ['r'.repeat(256), 'r'.repeat(257), 'é'.repeat(128), 'é'.repeat(129)]) {
    const { app, store } = fixture();
    for (const id of [value, 'retry']) {
      const response = await app.request('/api/notes/5', {
        method: 'PATCH',
        body: good,
        headers: {
          'content-type': 'application/json',
          authorization: 'editor',
          'idempotency-key': 'same-write',
          'x-request-id': id,
        },
      });
      assertEquals(response.status, 200);
    }
    const { receipts, outbox } = store.snapshot();
    assertEquals([receipts.length, outbox.length], [1, 1]);
    const id = receipts[0].correlationId;
    if (new TextEncoder().encode(value).length <= 256) assertEquals(id, value);
    else assert(/^[0-9a-f-]{36}$/.test(id));
    assertEquals(outbox[0].correlationId, id);
  }
});

Deno.test('custom context cannot inject a principal, replace HTTP key or shadow request ID', async () => {
  const init = {
    method: 'PATCH',
    body: good,
    headers: {
      'content-type': 'application/json',
      'authorization': 'editor',
      'idempotency-key': 'x',
      'x-request-id': 'real',
      'x-shadow': 'yes',
      'x-mutate': 'yes',
    },
  };
  const publicOnly = fixture(false);
  assertEquals((await publicOnly.app.request('/api/notes/5', init)).status, 401);
  assertEquals(publicOnly.projections(), 0);
  const { app, store } = fixture();
  assertEquals((await app.request('/api/notes/5', init)).status, 200);
  const headers = { ...init.headers, 'x-mutate': '' };
  assertEquals((await app.request('/api/notes/5', { ...init, headers })).status, 200);
  assertEquals(store.snapshot().receipts.map((r) => r.correlationId), ['real']);
});

Deno.test('validationStatus affects OpenAPI input only, preserves native envelopes and business and output errors', async () => {
  for (const validationStatus of [undefined, 400, 422] as const) {
    const router = {
      echo: os.meta(routeMeta({ method: 'POST', path: '/echo' })).input(
        z.union([z.string(), z.array(z.string())]),
      ).handler(({ input }) => input),
      chained: os.meta(routeMeta({ method: 'POST', path: '/chained' }))
        .input(z.object({ id: z.string() }))
        .input(z.object({ page: z.number() }))
        .handler(({ input }) => input),
      domain: os.meta(routeMeta({ method: 'POST', path: '/domain' })).handler(() => {
        throw new ORPCError('VALIDATION_ERROR', { message: 'domain validation' });
      }),
      business: os.meta(routeMeta({ method: 'POST', path: '/business' })).handler(() => {
        throw new ORPCError('BAD_REQUEST', { message: 'domain' });
      }),
      nested: os.meta(routeMeta({ method: 'POST', path: '/nested' })).input(z.string()).handler(
        () => {
          const issues = [{ message: 'rejected' }];
          throw new ORPCError('BAD_REQUEST', {
            message: 'nested domain rule',
            data: { issues },
            cause: new ValidationError({ message: 'rejected', issues, invalidData: 'other' }),
          });
        },
      ),
      output: os.meta(routeMeta({ method: 'POST', path: '/output' })).output(z.string().min(2))
        .handler(() => ''),
    };
    const app = createService(router, { name: 'validation' }).withRPC({
      validationStatus,
      smartCoercion: false,
    }).build();
    const post = async (path: string, body: string) => {
      const response = await app.request('/api/' + path, {
        method: 'POST',
        headers: {
          ...(path.startsWith('rpc/') ? { 'X-NetScript-RPC-Protocol': 'orpc-v2' } : {}),
          'content-type': 'application/json',
        },
        body,
      });
      return { status: response.status, body: await response.json() };
    };
    assertEquals((await post('echo', '["a"]')).body, ['a']);
    assertEquals((await post('echo', '"x"')).body, 'x');
    for (const body of ['{', 'true']) {
      const result = await post('echo', body);
      assertEquals(result.status, validationStatus ?? 400);
      if (validationStatus) assertEquals(result.body, { code: 'VALIDATION_ERROR' });
      else assertEquals(result.body.code, 'BAD_REQUEST');
    }
    const chained = await post('chained', '{"id":"a","page":"invalid"}');
    assertEquals(chained.status, validationStatus ?? 400);
    if (validationStatus) assertEquals(chained.body, { code: 'VALIDATION_ERROR' });
    else assertEquals(chained.body.code, 'BAD_REQUEST');
    const rpc = await post('rpc/echo', '{"json":false}');
    assertEquals([rpc.status, rpc.body.json.code], [400, 'BAD_REQUEST']);
    const domain = await post('domain', '{}');
    assertEquals([domain.status, domain.body.code, domain.body.message], [
      422,
      'VALIDATION_ERROR',
      'domain validation',
    ]);
    const business = await post('business', '{}');
    assertEquals([business.status, business.body.code, business.body.message], [
      400,
      'BAD_REQUEST',
      'domain',
    ]);
    const nested = await post('nested', '"valid"');
    assertEquals([nested.status, nested.body.message], [400, 'nested domain rule']);
    assertEquals((await post('output', '{}')).status, 500);
  }
  assertThrows(() =>
    createService({}, { name: 'invalid' }).withRPC({
      // @ts-expect-error Only 400 and 422 may be selected.
      validationStatus: 409,
    }).build(), TypeError);
});

Deno.test('HTTP disconnect aborts the command, a connected server deadline yields 504', async () => {
  for (const deadline of [false, true]) {
    const store = createMemoryCommandStore();
    const entered = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const controller = new AbortController();
    const expire = new AbortController();
    const definition = defineCommand<'test.cancel', Id, Id, MemoryCommandBusiness>({
      name: 'test.cancel',
      definitionVersion: 1,
      records: { audit: 'forbidden', outbox: 'forbidden' },
      idempotency: {
        scope: ({ actor }) => actor.subject,
        fingerprint: (v) => v,
        response: jsonCodec(id),
      },
      async handle({ signal, tx, envelope }) {
        tx.set('id', String(envelope.input.id));
        signal.addEventListener('abort', () => cancelled.resolve(), { once: true });
        entered.resolve();
        await cancelled.promise;
        signal.throwIfAborted();
        return envelope.input;
      },
    });
    const route = implement({
      cancel: commandBaseContract.meta(routeMeta({ method: 'POST', path: '/cancel' })).input(id)
        .output(id),
    }).$context<ServiceHandlerContext>();
    const app = createService({
      cancel: route.cancel.handler(
        bindCommand(createCommandExecutor({ store }), definition, policy),
      ),
    }, { name: 'abort' })
      .withAuthn({
        authenticator: { authenticate: () => ({ ok: true, principal: { ...principal } }) },
      })
      .withRPC({ validationStatus: 422 }).build();
    const server = Deno.serve(
      { hostname: '127.0.0.1', port: 0, onListen() {} },
      (req) =>
        app.fetch(new Request(req, { signal: AbortSignal.any([req.signal, expire.signal]) })),
    );
    const guard = setTimeout(() => expire.abort(), 3000);
    try {
      const result = fetch('http://127.0.0.1:' + server.addr.port + '/api/cancel', {
        method: 'POST',
        body: '{"id":1}',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'request-key-0001',
        },
        signal: controller.signal,
      }).catch((error: unknown) => error);
      await Promise.race([
        entered.promise,
        result.then(() => {
          throw new Error('early response');
        }),
      ]);
      if (deadline) expire.abort(new DOMException('server deadline', 'TimeoutError'));
      else controller.abort();
      const response = await result;
      await cancelled.promise;
      if (deadline) {
        assert(response instanceof Response);
        assertEquals([response.status, (await response.json()).code], [504, 'GATEWAY_TIMEOUT']);
      } else {
        assert(response instanceof DOMException && response.name === 'AbortError');
        assert(!expire.signal.aborted);
      }
      assertEquals(store.snapshot(), { business: {}, receipts: [], audit: [], outbox: [] });
    } finally {
      clearTimeout(guard);
      expire.abort();
      await server.shutdown();
    }
  }
});
