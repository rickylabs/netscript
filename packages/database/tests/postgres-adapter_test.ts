import { assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import type { PrismaPg } from '@prisma/adapter-pg';
import {
  createPostgresAdapter,
  PostgresAdapter,
  type PostgresDriverAdapter,
} from '../adapters/postgres.adapter.ts';
import {
  buildPostgresPoolConfig,
  buildPrismaPgOptions,
  createPostgresDriverAdapter,
  type PrismaPgFactoryConstructor,
} from '../src/adapters/postgres-driver-factory.ts';

// Compile-time check: PrismaPg satisfies PostgresDriverAdapter structurally (provider + adapterName + connect).
const _prismaPgToPublic: PostgresDriverAdapter = {} as PrismaPg;
void _prismaPgToPublic;

Deno.test('buildPostgresPoolConfig forwards poolSize as max, timeout, and applicationName', () => {
  const config = buildPostgresPoolConfig(
    'postgresql://app:secret@localhost:5432/app',
    {
      connectionString: 'postgresql://app:secret@localhost:5432/app',
      poolSize: 16,
      timeout: 5_000,
      applicationName: 'netscript-bench',
    },
  );

  assertEquals(config, {
    connectionString: 'postgresql://app:secret@localhost:5432/app',
    max: 16,
    connectionTimeoutMillis: 5_000,
    application_name: 'netscript-bench',
  });
});

Deno.test('buildPostgresPoolConfig omits optional fields when unset and rejects invalid poolSize', () => {
  assertEquals(
    buildPostgresPoolConfig('postgresql://localhost:5432/app', {
      connectionString: 'postgresql://localhost:5432/app',
    }),
    { connectionString: 'postgresql://localhost:5432/app' },
  );

  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(
      () =>
        buildPostgresPoolConfig('postgresql://localhost:5432/app', {
          connectionString: 'postgresql://localhost:5432/app',
          poolSize: invalid,
        }),
      RangeError,
    );
  }
});

Deno.test('buildPrismaPgOptions forwards schema when configured', () => {
  assertEquals(buildPrismaPgOptions({ connectionString: 'postgresql://localhost/app' }), undefined);
  assertEquals(
    buildPrismaPgOptions({ connectionString: 'postgresql://localhost/app', schema: 'tenant_a' }),
    { schema: 'tenant_a' },
  );
});

Deno.test('createPostgresDriverAdapter forwards poolSize (max) and custom adapterName through connect and transactions', async () => {
  const recorded: Array<{ poolConfig: unknown; pgOptions: unknown }> = [];

  const FakePrismaPg: PrismaPgFactoryConstructor = class {
    readonly provider = 'postgres' as const;
    readonly adapterName = '@prisma/adapter-pg';

    constructor(poolConfig: unknown, pgOptions?: unknown) {
      recorded.push({ poolConfig, pgOptions });
    }

    connect() {
      const tx = {
        provider: 'postgres' as const,
        adapterName: '@prisma/adapter-pg',
        options: { usePhantomQuery: false },
        queryRaw: () => Promise.resolve({ columnNames: [], columnTypes: [], rows: [] }),
        executeRaw: () => Promise.resolve(0),
        commit: () => Promise.resolve(),
        rollback: () => Promise.resolve(),
      };
      return Promise.resolve({
        provider: 'postgres' as const,
        adapterName: '@prisma/adapter-pg',
        queryRaw: () => Promise.resolve({ columnNames: [], columnTypes: [], rows: [] }),
        executeRaw: () => Promise.resolve(0),
        executeScript: () => Promise.resolve(),
        startTransaction: () => Promise.resolve(tx),
        getConnectionInfo: () => ({ schemaName: 'custom', supportsRelationJoins: true }),
        dispose: () => Promise.resolve(),
        underlyingDriver: () => ({ options: { max: 20 } }),
      });
    }

    connectToShadowDb() {
      return this.connect();
    }
  };

  const factory = createPostgresDriverAdapter(
    'postgresql://app:secret@db.internal:5432/app',
    {
      connectionString: 'postgresql://app:secret@db.internal:5432/app',
      poolSize: 20,
      schema: 'custom',
      adapterName: '@netscript/database-pg',
    },
    FakePrismaPg,
  );

  assertEquals(recorded, [
    {
      poolConfig: {
        connectionString: 'postgresql://app:secret@db.internal:5432/app',
        max: 20,
      },
      pgOptions: { schema: 'custom' },
    },
  ]);
  assertEquals(factory.provider, 'postgres');
  assertEquals(factory.adapterName, '@netscript/database-pg');

  const connected = await factory.connect();
  assertEquals(connected.provider, 'postgres');
  assertEquals(connected.adapterName, '@netscript/database-pg');
  assertEquals(connected.getConnectionInfo?.(), {
    schemaName: 'custom',
    supportsRelationJoins: true,
  });

  const tx = await connected.startTransaction();
  assertEquals(tx.adapterName, '@netscript/database-pg');

  const shadow = await factory.connectToShadowDb?.();
  assertEquals(shadow?.adapterName, '@netscript/database-pg');
});

Deno.test('PostgresAdapter.getDriverAdapter exposes provider, default adapterName, and caches the factory', () => {
  const adapter = createPostgresAdapter({
    host: 'localhost',
    port: 5432,
    database: 'app',
    username: 'postgres',
    password: 'secret',
    poolSize: 12,
    schema: 'public',
  });

  const first: PostgresDriverAdapter = adapter.getDriverAdapter();
  const second = adapter.getDriverAdapter();

  assertStrictEquals(first, second);
  assertEquals(first.provider, 'postgres');
  assertEquals(first.adapterName, '@prisma/adapter-pg');

  const custom = new PostgresAdapter({
    connectionString: 'postgresql://postgres:secret@localhost:5432/app',
    poolSize: 8,
    adapterName: 'custom-pg-adapter',
  });
  assertEquals(custom.getDriverAdapter().adapterName, 'custom-pg-adapter');
});
