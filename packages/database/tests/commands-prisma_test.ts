import { assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import type { TransactionClientPort } from '@netscript/database/commands';
import type { PostgresCommandClient } from '@netscript/database/commands/postgres';
import {
  type PrismaTransactionOptions,
  type PrismaTransactionPort,
  prismaTransactions,
} from '@netscript/database/commands/prisma';

Deno.test('Prisma bridge refuses a root supplied as the callback even without lifecycle methods', async () => {
  let calls = 0;
  const root: PrismaTransactionPort<PostgresCommandClient> & PostgresCommandClient = {
    $transaction: (work) => work(root),
    $queryRawUnsafe: () => Promise.reject(new Error('unexpected query')),
    $executeRawUnsafe: () => Promise.reject(new Error('unexpected mutation')),
  };
  const bridge = prismaTransactions(root);
  await assertRejects(
    () =>
      bridge.$transaction(() => {
        calls++;
        return Promise.resolve();
      }),
    TypeError,
    'root client',
  );
  assertEquals(calls, 0);
});

Deno.test('Prisma bridge validates legacy isolation before opening and keeps delegate receivers', async () => {
  const model = {
    $parent: { $transaction: () => Promise.resolve() },
    update(input: { name: string }) {
      assertStrictEquals(this, model);
      return Promise.resolve(input.name);
    },
  };
  const client = {
    note: model,
    $queryRawUnsafe<T>(): Promise<T> {
      return Promise.reject(new Error('unexpected query'));
    },
    $executeRawUnsafe(_query: string) {
      assertStrictEquals(this, client);
      return Promise.resolve(1);
    },
    $transaction: () => Promise.resolve(),
    $queryRawInternal: () => client,
    $executeRawInternal: () => client,
  };
  const opened: (PrismaTransactionOptions | undefined)[] = [];
  const root: PrismaTransactionPort<typeof client> = {
    $transaction(work, options) {
      opened.push(options);
      return work(client);
    },
  };
  const bridge = prismaTransactions(root);
  const legacy: TransactionClientPort<PostgresCommandClient> = bridge;
  assertThrows(
    () => legacy.$transaction(() => Promise.resolve(), { isolationLevel: 'Snapshot' }),
    TypeError,
    'isolation',
  );
  assertEquals(opened.length, 0);
  const options = { isolationLevel: 'Serializable', timeout: 5000, maxWait: 100 } as const;
  const update = await bridge.$transaction(async (tx) => {
    const update = tx.note.update;
    assertEquals(await update({ name: 'project' }), 'project');
    const execute = tx.$executeRawUnsafe;
    assertEquals(await execute('SELECT 1'), 1);
    assertEquals(Reflect.has(tx.note, '$parent'), false);
    assertEquals(Reflect.getOwnPropertyDescriptor(tx.note, '$parent'), undefined);
    assertEquals(Reflect.get(tx, '$executeRawInternal'), undefined);
    const typeProbes = () => {
      // @ts-expect-error the declared parent on this delegate is excluded
      tx.note.$parent.$transaction();
      // @ts-expect-error private query entrypoints cannot escape the callback
      tx.$queryRawInternal();
      // @ts-expect-error internal mutations are unavailable
      tx.$executeRawInternal();
      // @ts-expect-error a typed model update requires a string
      tx.note.update({ name: 12 });
    };
    void typeProbes;
    return update;
  }, options);
  assertEquals(opened, [options]);
  assertThrows(() => update({ name: 'late' }), TypeError, 'inactive');
});
