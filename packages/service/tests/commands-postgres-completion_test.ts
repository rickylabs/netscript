import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import {
  createPostgresCommandStore,
  type PostgresCommandClient,
} from '@netscript/database/commands/postgres';
import { createCommandExecutor, defineCommand } from '../commands.ts';
import { codec, envelope, failure, ports } from './_fixtures/command-executor-fixture.ts';

for (const [audit, outbox] of [[true, true], [true, false], [false, true], [false, false]]) {
  Deno.test(`keyed executor uses three PostgreSQL calls with audit=${audit} outbox=${outbox}`, async () => {
    const calls: { sql: string; args: unknown[] }[] = [];
    let mode = 'ok';
    const tx: PostgresCommandClient = {
      $queryRawUnsafe<T>(sql: string, ...args: unknown[]): Promise<T> {
        calls.push({ sql, args });
        if (sql.includes('current_setting')) return Promise.resolve([{ value: '1s' }] as T);
        if (sql.startsWith('INSERT')) return Promise.resolve([{ id: args[0] }] as T);
        if (mode === 'missing') return Promise.resolve([] as T);
        return Promise.resolve([{
          audits: mode === 'short' ? 0 : Number(audit),
          messages: mode === 'short' ? 0 : Number(outbox),
        }] as T);
      },
      $executeRawUnsafe(sql, ...args) {
        calls.push({ sql, args });
        return Promise.resolve(1);
      },
    };
    const store = createPostgresCommandStore({
      $transaction(work, options) {
        assertEquals(options?.isolationLevel, 'ReadCommitted');
        return work(tx);
      },
    }, { transactionTimeoutMs: 5000 });
    const executor = createCommandExecutor({ store, ...ports() });
    const command = defineCommand<
      'values.update',
      { value: string },
      string,
      PostgresCommandClient
    >({
      name: 'values.update',
      definitionVersion: 1,
      idempotency: {
        mode: 'required',
        scope: () => 'tenant',
        fingerprint: (input) => input,
        response: codec,
      },
      records: { audit: 'optional', outbox: 'optional' },
      handle(ctx) {
        if (audit) ctx.audit({ action: 'changed', subject: { type: 'value', id: 'v' } });
        if (outbox) {
          ctx.publish({
            destination: 'events',
            topic: 'changed',
            payload: 'private-payload',
            codec,
          });
        }
        return Promise.resolve('private-response');
      },
    });
    assertEquals((await executor.execute(command, envelope)).outcome, 'applied');
    assertEquals(calls.length, 3);
    const { sql, args } = calls[2];
    assertStringIncludes(sql, 'UPDATE netscript_command_receipt');
    assert(!sql.includes('private-'));
    assertEquals(sql.includes('INSERT INTO netscript_command_audit'), audit);
    assertEquals(sql.includes('INSERT INTO netscript_command_outbox'), outbox);
    assertEquals(args[0], calls[1].args[0]);
    assertEquals(args[1], '"private-response"');
    assertEquals(args.length, 3 + (audit ? 13 : 0) + (outbox ? 12 : 0));
    if (audit || outbox) {
      mode = 'missing';
      await failure(executor.execute(command, envelope), 'receipt_corrupt');
      mode = 'short';
      const error = await failure(executor.execute(command, envelope), 'store_failure');
      assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
    }
  });
}
