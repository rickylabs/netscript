import { assertEquals } from '@std/assert';
import { getKvConnection, getMssqlUri, getMysqlUri, getPostgresUri, getServiceUrl } from './mod.ts';

function withSimulatedRuntime<T>(
  userAgent: string,
  versions: Record<string, string | undefined>,
  env: Record<string, string | undefined>,
  fn: () => T,
): T {
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  const replace = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { configurable: true, value });
  try {
    Reflect.deleteProperty(globalThis, 'Deno');
    Reflect.deleteProperty(globalThis, 'window');
    replace('navigator', { userAgent });
    replace('process', { versions, env });
    return fn();
  } finally {
    for (const key of ['Deno', 'process', 'navigator', 'window'] as const) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

Deno.test('@netscript/sdk/discovery resolves KV, DB, and service URLs under Bun and Node without Deno', () => {
  const env = {
    services__orders__http__0: 'http://orders.internal:4000',
    ConnectionStrings__kv: 'Data Source=/var/lib/app/cache.sqlite;Cache=Shared',
    POSTGRESDB_URI: 'postgresql://app:pw@db.internal:5432/app',
    MSSQLDB_HOST: 'mssql.internal',
    MSSQLDB_DATABASE: 'sales',
    MYSQLDB_HOST: 'mysql.internal',
    MYSQLDB_DATABASE: 'ledger',
  };

  for (
    const host of [
      { userAgent: 'Bun/1.5.0', versions: { bun: '1.5.0' } },
      { userAgent: 'Node.js/24', versions: { node: '24.24.0' } },
    ]
  ) {
    withSimulatedRuntime(host.userAgent, host.versions, env, () => {
      assertEquals(getServiceUrl('orders', 'http'), 'http://orders.internal:4000');
      assertEquals(getKvConnection('kv'), '/var/lib/app/cache.sqlite');
      assertEquals(getPostgresUri(), 'postgresql://app:pw@db.internal:5432/app');
      assertEquals(getMssqlUri(), 'sqlserver://mssql.internal:1433;Database=sales');
      assertEquals(getMysqlUri(), 'mysql://mysql.internal:3306/ledger');
    });
  }
});
