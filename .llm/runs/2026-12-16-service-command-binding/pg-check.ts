// Run only against the fresh private socket documented in the adjacent worklog.
import { assert, assertEquals } from '@std/assert';
import { PrismaPg } from '@prisma/adapter-pg';
import { implement, ORPCError } from '@orpc/server';
import { z } from 'zod';
import { commandBaseContract, throwCommandContractError } from '@netscript/contracts/commands';
import { createPostgresCommandStore } from '@netscript/database/commands/postgres';
import { createService, type ServiceHandlerContext } from '@netscript/service';
import {
  bindCommand,
  createCommandExecutor,
  defineCommand,
  jsonCodec,
} from '@netscript/service/commands';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createReadCache } from '@netscript/kv/singleflight';
import {
  type CommandTransactionClient,
  transactionClient,
} from '../../tmp/service-binding/command-store.ts';
import { PrismaClient } from '../../tmp/service-binding/.generated/client.ts';

const host = Deno.env.get('COMMAND_POSTGRES_SOCKET');
const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
if (!host?.startsWith('/') || !url?.startsWith('redis://127.0.0.1:')) {
  throw new Error('Private test resources required');
}
const root = new PrismaClient({
  adapter: new PrismaPg({ host, port: 5432, database: 'postgres', user: 'node', max: 14 }),
});
const constrained = new PrismaClient({
  adapter: new PrismaPg({ host, port: 5432, database: 'postgres', user: 'node', max: 1 }),
  transactionOptions: { maxWait: 300, timeout: 5000 },
});
const waitingStore = createPostgresCommandStore(transactionClient(constrained), {
  transactionTimeoutMs: 5000,
});
const store = createPostgresCommandStore(transactionClient(root), { transactionTimeoutMs: 5000 });
const executor = createCommandExecutor({
  store,
  transactionTimeoutMs: 5000,
  receiptClaimWaitMs: 1000,
});
const name = z.object({ name: z.string() });
const id = z.object({ id: z.string() });
const started = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
const counts = new Map<string, number>();
const definition = defineCommand<
  'project.create',
  z.infer<typeof name>,
  z.infer<typeof id>,
  CommandTransactionClient
>({
  name: 'project.create',
  definitionVersion: 1,
  records: { audit: 'forbidden', outbox: 'required' },
  idempotency: {
    scope: ({ actor }) => actor.subject,
    fingerprint: (v) => v,
    response: jsonCodec(id),
  },
  async handle(ctx) {
    const { name } = ctx.envelope.input;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    const project = await ctx.tx.project.create({
      data: { id: crypto.randomUUID(), name },
      select: { id: true },
    });
    ctx.publish({
      destination: 'audit',
      topic: 'project.created',
      payload: project,
      codec: jsonCodec(id),
    });
    if (name === 'hold') {
      started.resolve();
      await release.promise;
    }
    if (name === 'reject') throw new ORPCError('UNKNOWN_AUTHOR', { status: 422 });
    if (name === 'serial') {
      await ctx.tx.$executeRawUnsafe(
        "DO $$ BEGIN RAISE EXCEPTION 'private' USING ERRCODE = '40001'; END $$",
      );
    }
    return project;
  },
});
const router = implement({
  create: commandBaseContract.route({ method: 'POST', path: '/projects', successStatus: 201 })
    .errors({ UNKNOWN_AUTHOR: { status: 422 } }).input(name).output(id),
}).$context<ServiceHandlerContext>();
await using kv = new RedisKvAdapter({ url, namespace: crypto.randomUUID() });
const cache = createReadCache<string>(kv, { namespace: 'projects-v1', ttlMs: 30000 });
const key = cache.key('tenant', 'page');
let invalidations = 0;
const create = router.create.handler(bindCommand(executor, definition, {
  mapConflict: throwCommandContractError,
  keyMode: 'sha256-hex',
  invalidate: () => {
    invalidations++;
    return [key];
  },
}));
const admission = implement({
  admit: commandBaseContract.route({ method: 'POST', path: '/admission', successStatus: 201 })
    .input(name).output(id),
}).$context<ServiceHandlerContext>();
const admit = admission.admit.handler(
  bindCommand(
    createCommandExecutor({ store: waitingStore, receiptClaimWaitMs: 1000 }),
    definition,
    { mapConflict: throwCommandContractError, keyMode: 'sha256-hex' },
  ),
);
const app = createService({ create, admit }, { name: 'projects' }).withAuthn({
  authenticator: {
    authenticate: () => ({
      ok: true,
      principal: { subject: 'actor', roles: [], scopes: [], scheme: 'custom', claims: {} },
    }),
  },
}).withRPC({ validationStatus: 422, smartCoercion: false }).build();
const server = Deno.serve(
  { hostname: '127.0.0.1', port: 0, onListen() {} },
  (req) => app.fetch(req),
);
const post = async (name: string, key = name, path = '/api/projects') => {
  const response = await fetch('http://127.0.0.1:' + server.addr.port + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ name }),
  });
  return { status: response.status, body: await response.json() };
};
const effects = () =>
  Promise.all([
    root.project.count(),
    root.netScriptCommandReceipt.count(),
    root.netScriptCommandOutbox.count(),
  ]);
try {
  const [version] = await root.$queryRawUnsafe<{ server_version: string }[]>('SHOW server_version');
  assert(version.server_version.startsWith('18.'));
  await cache.read(key, () => Promise.resolve('old'));
  const results = await Promise.all(Array.from({ length: 12 }, () => post('burst')));
  assertEquals(results.map((r) => r.status), Array(12).fill(201));
  assertEquals(new Set(results.map((r) => r.body.id)).size, 1);
  assertEquals(counts.get('burst'), 1);
  assertEquals(await effects(), [1, 1, 1]);
  assertEquals(invalidations, 12);
  assertEquals(await cache.read(key, () => Promise.resolve('fresh')), {
    hit: false,
    value: 'fresh',
  });
  const conflict = await post('different', 'burst');
  assertEquals([conflict.status, conflict.body.code], [409, 'IDEMPOTENCY_KEY_REUSE']);
  const rejection = await post('reject');
  assertEquals([rejection.status, rejection.body.code], [422, 'UNKNOWN_AUTHOR']);
  const serial = await post('serial');
  assertEquals(serial.status, 503);
  assert(!JSON.stringify(serial.body).includes('private'));
  assertEquals(await effects(), [1, 1, 1]);
  assertEquals(invalidations, 12);
  assertEquals(await cache.read(key, () => Promise.resolve('wrong')), {
    hit: true,
    value: 'fresh',
  });
  const first = post('hold');
  await Promise.race([
    started.promise,
    first.then(() => {
      throw new Error('leader did not enter');
    }),
  ]);
  const busy = await post('hold');
  release.resolve();
  assertEquals([busy.status, busy.body.code, busy.body.data.retryAfterMs], [
    409,
    'COMMAND_IN_PROGRESS',
    1000,
  ]);
  assertEquals((await first).status, 201);
  assertEquals(counts.get('hold'), 1);
  assertEquals(await effects(), [2, 2, 2]);
  assertEquals(invalidations, 13);
  const held = Promise.withResolvers<void>();
  const free = Promise.withResolvers<void>();
  const occupied = constrained.$transaction(async () => {
    held.resolve();
    await free.promise;
  });
  const checkout = await (async () => {
    try {
      await Promise.race([held.promise, occupied]);
      const result = await post('checkout', 'checkout', '/api/admission');
      assertEquals([result.status, result.body.code], [503, 'SERVICE_UNAVAILABLE']);
      assert(!counts.has('checkout'));
      assertEquals(await effects(), [2, 2, 2]);
      return { status: result.status, code: result.body.code };
    } finally {
      free.resolve();
      await occupied;
    }
  })();
  console.log(
    JSON.stringify({
      version,
      checkout,
      burst: 12,
      ids: 1,
      conflict: conflict.status,
      rejection: rejection.status,
      serial: serial.status,
      busy: busy.body.code,
      effects: await effects(),
      invalidations,
    }),
  );
} finally {
  release.resolve();
  await server.shutdown();
  await cache.close();
  await Promise.all([root.$disconnect(), constrained.$disconnect()]);
}
