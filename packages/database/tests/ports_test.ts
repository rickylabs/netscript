import { assertType, type IsExact } from '@std/testing/types';
import { assertEquals } from '@std/assert';
import type {
  DbCdcPort,
  DbConnectionPort,
  DbHealthPort,
  DbOperations,
  DbTelemetryPort,
  DbTransactionHandle,
  MigrationPort,
  SeedPort,
  TransactionPort,
} from '../ports/mod.ts';
import type { TransactionClientPort } from '../commands.ts';
import type { DbHealthReport } from '../src/ports/operations.ts';
import type { DbErrorCode } from '../src/contracts/mod.ts';

Deno.test('the seven ports keep infrastructure and business operations separate', async () => {
  assertType<
    IsExact<
      keyof DbConnectionPort,
      'target' | 'capabilities' | 'close' | typeof Symbol.asyncDispose
    >
  >(true);
  assertType<IsExact<keyof TransactionPort, 'transaction'>>(true);
  assertType<IsExact<keyof DbHealthPort, 'checkHealth'>>(true);
  assertType<IsExact<DbOperations.DbHealthReport, DbHealthReport>>(true);
  assertType<
    IsExact<
      Extract<DbHealthReport, { healthy: false }>['code'],
      Extract<DbErrorCode, `db.connection.${string}`>
    >
  >(true);
  assertType<IsExact<keyof MigrationPort, 'plan' | 'apply' | 'verifyNoDrift'>>(true);
  assertType<IsExact<keyof SeedPort, 'seed'>>(true);
  assertType<IsExact<keyof DbCdcPort, 'start'>>(true);
  assertType<IsExact<keyof DbTelemetryPort, 'snapshotMetrics'>>(true);
  const health: DbHealthPort = {
    checkHealth: () => Promise.resolve({ healthy: true, target: 'orders' }),
  };
  const report: DbHealthReport = await health.checkHealth({ timeoutMs: 1000 });
  assertEquals(report.healthy, true);
});

Deno.test('the handle requires its brand and legacy command transactions remain usable', async () => {
  // @ts-expect-error Metadata is insufficient to issue transaction authority.
  const fake: DbTransactionHandle = {
    target: 'a',
    spaces: ['orders'],
    depth: 0,
    signal: new AbortController().signal,
  };
  assertEquals(fake.depth, 0);
  const client: TransactionClientPort<{ result: number }> = {
    $transaction: (fn) => fn({ result: 7 }),
  };
  assertEquals(await client.$transaction((tx) => Promise.resolve(tx.result)), 7);
});
