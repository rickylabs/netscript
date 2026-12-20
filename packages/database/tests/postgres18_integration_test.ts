/**
 * Live PostgreSQL 18 Docker integration test for `@netscript/database` `PostgresAdapter`.
 *
 * Runs locally on request when `NETSCRIPT_TEST_POSTGRES_DOCKER=1` is set and is skipped in CI.
 * Optional image override: `NETSCRIPT_TEST_POSTGRES_IMAGE` (defaults to `postgres:18`).
 */

import { assert, assertEquals } from '@std/assert';
import { allocateConnections, createPostgresAdapter } from '../adapters/postgres.adapter.ts';

const enabled = Deno.env.get('NETSCRIPT_TEST_POSTGRES_DOCKER') === '1';
const postgresImage = Deno.env.get('NETSCRIPT_TEST_POSTGRES_IMAGE') ?? 'postgres:18';

async function docker(...args: string[]): Promise<string> {
  const result = await new Deno.Command('docker', {
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  return new TextDecoder().decode(result.stdout).trim();
}

function dockerHost(): string {
  const daemon = Deno.env.get('DOCKER_HOST');
  return daemon?.startsWith('tcp://') ? new URL(daemon).hostname : '127.0.0.1';
}

async function waitForColdPostgresReady(container: string, timeoutMs = 60_000): Promise<void> {
  const deadlineAt = Date.now() + timeoutMs;
  while (Date.now() < deadlineAt) {
    const out = await new Deno.Command('docker', {
      args: ['logs', container],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const combined = `${new TextDecoder().decode(out.stdout)}\n${
      new TextDecoder().decode(out.stderr)
    }`;
    const initComplete = combined.indexOf('PostgreSQL init process complete; ready for start up.');
    if (
      initComplete !== -1 &&
      combined.indexOf('database system is ready to accept connections', initComplete) !== -1
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Timed out waiting for cold Postgres container ${container} to listen on 5432`);
}

async function startColdPostgres18(): Promise<{
  hostname: string;
  port: number;
  database: string;
  username: string;
  password: string;
  close(): Promise<void>;
}> {
  const owner = crypto.randomUUID();
  const database = 'netscript_pg_test';
  const username = 'pgapp';
  const password = 'pg-password-123';

  const container = await docker(
    'run',
    '-d',
    '--label',
    `netscript.test-owner=${owner}`,
    '--publish',
    '0.0.0.0::5432',
    '-e',
    `POSTGRES_USER=${username}`,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-e',
    `POSTGRES_DB=${database}`,
    postgresImage,
  );

  try {
    const binding = (await docker('port', container, '5432/tcp')).split('\n')[0];
    const port = Number(binding.slice(binding.lastIndexOf(':') + 1));
    await waitForColdPostgresReady(container);

    return {
      hostname: dockerHost(),
      port,
      database,
      username,
      password,
      async close(): Promise<void> {
        const label = await docker(
          'inspect',
          '--format',
          '{{index .Config.Labels "netscript.test-owner"}}',
          container,
        );
        assertEquals(label, owner);
        await docker('rm', '--force', '--volumes', container);
      },
    };
  } catch (error) {
    await docker('rm', '--force', '--volumes', container).catch(() => {});
    throw error;
  }
}

Deno.test({
  name: 'Postgres 18 keeps two relay sessions and a listener while all 29 web slots are busy',
  ignore: !enabled,
  async fn() {
    const server = await startColdPostgres18();
    try {
      for (const expected of [[29], [15, 14], [8, 7, 7, 7]]) {
        const web = expected.length;
        const plan = { total: 32, web, relays: 1, relayTotal: 2, reserve: 1 };
        const limits = allocateConnections(plan);
        await using cleanup = new AsyncDisposableStack();
        const open = async (applicationName: string, poolSize: number) => {
          const driver = await createPostgresAdapter({
            host: server.hostname,
            port: server.port,
            database: server.database,
            username: server.username,
            password: server.password,
            applicationName,
            poolSize,
            timeout: 10_000,
          }).getDriverAdapter().connect();
          cleanup.defer(() => driver.dispose());
          const pool = driver.underlyingDriver?.() as { options: { max: number } };
          assertEquals(pool.options.max, poolSize);
          return driver;
        };

        const listener = await open('listener', plan.reserve);
        await listener.executeScript('LISTEN allocation_probe');
        for (let i = 0; i < web; i++) {
          const size = limits.limitFor('web', i);
          const pool = await open(`web_${i}`, size);
          for (let slot = 0; slot < size; slot++) {
            const tx = await pool.startTransaction();
            cleanup.defer(() => tx.rollback());
          }
        }

        // Hold one relay slot and commit a write on the other. Count from the
        // reserved session so the observation itself needs no 33rd connection.
        const relay = await open('relay', limits.limitFor('relay', 0));
        const held = await relay.startTransaction();
        cleanup.defer(() => held.rollback());
        await relay.executeScript(`CREATE TABLE delivery_${web} AS SELECT 1 AS id`);
        const result = await listener.queryRaw({
          sql: `SELECT application_name, count(*)::int
                FROM pg_stat_activity
                WHERE datname = current_database() AND backend_type = 'client backend'
                GROUP BY application_name ORDER BY application_name`,
          args: [],
          argTypes: [],
        });
        assertEquals(result.rows, [
          ['listener', 1],
          ['relay', 2],
          ...expected.map((slots, i) => [`web_${i}`, slots]),
        ]);
      }
    } finally {
      await server.close();
    }
  },
});

Deno.test({
  name:
    'Postgres 18 cold TCP connection forwards poolSize (max), schema, applicationName, and adapterName',
  ignore: !enabled,
  async fn() {
    const server = await startColdPostgres18();
    try {
      const adapter = createPostgresAdapter({
        host: server.hostname,
        port: server.port,
        database: server.database,
        username: server.username,
        password: server.password,
        poolSize: 12,
        timeout: 10_000,
        schema: 'public',
        applicationName: 'netscript-pg18-test',
      });

      const driverAdapter = adapter.getDriverAdapter();
      assertEquals(driverAdapter.provider, 'postgres');
      assertEquals(driverAdapter.adapterName, '@prisma/adapter-pg');

      const connected = await driverAdapter.connect();
      try {
        assertEquals(connected.provider, 'postgres');
        assertEquals(connected.adapterName, '@prisma/adapter-pg');
        assertEquals(connected.getConnectionInfo?.(), {
          schemaName: 'public',
          supportsRelationJoins: true,
        });

        const rawPool = connected.underlyingDriver?.() as
          | { options?: { max?: number } }
          | undefined;
        assertEquals(rawPool?.options?.max, 12);

        const versionAndApp = await connected.queryRaw({
          sql:
            "SELECT current_setting('server_version_num')::int AS ver, current_setting('application_name') AS app",
          args: [],
          argTypes: [],
        });
        assertEquals(versionAndApp.columnNames, ['ver', 'app']);
        assert(
          Number(versionAndApp.rows[0][0]) >= 180000,
          `Expected Postgres 18+, got ${versionAndApp.rows[0][0]}`,
        );
        assertEquals(versionAndApp.rows[0][1], 'netscript-pg18-test');

        // CTE WITH ... SELECT
        const cte = await connected.queryRaw({
          sql: 'WITH cte AS (SELECT 42 AS n, $1::text AS label) SELECT n, label FROM cte',
          args: ['pg18'],
          argTypes: [{ scalarType: 'string', arity: 'scalar' }],
        });
        assertEquals(cte.columnNames, ['n', 'label']);
        assertEquals(cte.rows, [[42, 'pg18']]);

        // 0-row SELECT preserves column metadata
        const empty = await connected.queryRaw({
          sql: 'SELECT 1::int AS id, NULL::text AS note WHERE false',
          args: [],
          argTypes: [],
        });
        assertEquals(empty.columnNames, ['id', 'note']);
        assertEquals(empty.rows, []);

        // Transaction commit and rollback
        await connected.executeScript(
          'CREATE TABLE pg_adapter_probe (id INT PRIMARY KEY, note TEXT NULL)',
        );
        const tx = await connected.startTransaction();
        await tx.executeRaw({
          sql: 'INSERT INTO pg_adapter_probe (id, note) VALUES ($1, $2)',
          args: [1, 'committed'],
          argTypes: [
            { scalarType: 'int', arity: 'scalar' },
            { scalarType: 'string', arity: 'scalar' },
          ],
        });
        await tx.commit();

        const rows = await connected.queryRaw({
          sql: 'SELECT id, note FROM pg_adapter_probe',
          args: [],
          argTypes: [],
        });
        assertEquals(rows.rows, [[1, 'committed']]);
      } finally {
        await connected.dispose();
      }

      // Custom adapterName + connectionString + poolSize forwarding
      const customAdapter = createPostgresAdapter({
        connectionString:
          `postgresql://${server.username}:${server.password}@${server.hostname}:${server.port}/${server.database}`,
        poolSize: 6,
        adapterName: '@netscript/test-pg-adapter',
      });
      const customFactory = customAdapter.getDriverAdapter();
      assertEquals(customFactory.adapterName, '@netscript/test-pg-adapter');
      const customConnected = await customFactory.connect();
      try {
        assertEquals(customConnected.adapterName, '@netscript/test-pg-adapter');
        const rawPool = customConnected.underlyingDriver?.() as
          | { options?: { max?: number } }
          | undefined;
        assertEquals(rawPool?.options?.max, 6);
        const ping = await customConnected.queryRaw({
          sql: 'SELECT 1 AS ok',
          args: [],
          argTypes: [],
        });
        assertEquals(ping.rows, [[1]]);
      } finally {
        await customConnected.dispose();
      }
    } finally {
      await server.close();
    }
  },
});
