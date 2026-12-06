/**
 * Live MySQL 8.4 Docker integration test for `@netscript/prisma-adapter-mysql`.
 *
 * Runs locally on request when `NETSCRIPT_TEST_MYSQL_DOCKER=1` is set and is skipped in CI.
 * Optional image override: `NETSCRIPT_TEST_MYSQL_IMAGE` (defaults to `mysql:8.4`).
 */

import { assert, assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  type ColumnType,
  ColumnTypeEnum,
  DriverAdapterError,
  type SqlResultSet,
} from '@prisma/driver-adapter-utils';

import { PrismaMySql } from '../mod.ts';

const enabled = Deno.env.get('NETSCRIPT_TEST_MYSQL_DOCKER') === '1';
const mysqlImage = Deno.env.get('NETSCRIPT_TEST_MYSQL_IMAGE') ?? 'mysql:8.4';

/**
 * Exact Prisma 7.10.1 raw serializer contract (`ur()` in `@prisma/client/runtime/client.js`).
 */
function serializePrismaRawCell(value: unknown, columnType: ColumnType): unknown {
  if (value === null) {
    return null;
  }
  switch (columnType) {
    case ColumnTypeEnum.Int32:
      if (typeof value === 'number') return Math.trunc(value);
      if (typeof value === 'string') return Math.trunc(Number(value));
      throw new Error(`Cannot serialize value of type ${typeof value} as Int32`);
    case ColumnTypeEnum.Int64:
      if (typeof value === 'number') return BigInt(Math.trunc(value));
      if (typeof value === 'string') return value;
      throw new Error(`Cannot serialize value of type ${typeof value} as Int64`);
    case ColumnTypeEnum.Json:
      if (typeof value === 'string') return JSON.parse(value);
      throw new Error(`Cannot serialize value of type ${typeof value} as Json`);
    default:
      return value;
  }
}

function serializePrismaRawResultSet(result: SqlResultSet): unknown[][] {
  return result.rows.map((row) =>
    row.map((cell, index) => serializePrismaRawCell(cell, result.columnTypes[index]))
  );
}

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

async function waitForColdMysqlReady(container: string, timeoutMs = 150_000): Promise<void> {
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
    // Wait strictly on mysqld's own TCP-ready log line (port: 3306) without running
    // any mysql/mysqladmin CLI command, keeping the caching_sha2_password fast-auth cache cold.
    if (/ready for connections.*port:\s*3306/i.test(combined)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for cold MySQL container ${container} to listen on 3306`);
}

async function startColdMysql84(): Promise<{
  hostname: string;
  port: number;
  database: string;
  username: string;
  password: string;
  rootPassword: string;
  close(): Promise<void>;
}> {
  const owner = crypto.randomUUID();
  const database = 'netscript_test';
  const username = 'coldapp';
  const password = 'cold-password-123';
  const rootPassword = 'root-password-123';

  const container = await docker(
    'run',
    '-d',
    '--label',
    `netscript.test-owner=${owner}`,
    '--tmpfs',
    '/var/lib/mysql:rw,size=256m',
    '--publish',
    '0.0.0.0::3306',
    '-e',
    `MYSQL_ROOT_PASSWORD=${rootPassword}`,
    '-e',
    `MYSQL_DATABASE=${database}`,
    '-e',
    `MYSQL_USER=${username}`,
    '-e',
    `MYSQL_PASSWORD=${password}`,
    mysqlImage,
    '--skip-log-bin',
  );

  try {
    const binding = (await docker('port', container, '3306/tcp')).split('\n')[0];
    const port = Number(binding.slice(binding.lastIndexOf(':') + 1));
    await waitForColdMysqlReady(container);

    return {
      hostname: dockerHost(),
      port,
      database,
      username,
      password,
      rootPassword,
      async close(): Promise<void> {
        const label = await docker(
          'inspect',
          '--format',
          '{{index .Config.Labels "netscript.test-owner"}}',
          container,
        );
        assertEquals(label, owner);
        await docker('rm', '--force', container);
      },
    };
  } catch (error) {
    await docker('rm', '--force', container).catch(() => {});
    throw error;
  }
}

Deno.test({
  name:
    'MySQL 8.4 cold plain-TCP caching_sha2_password, non-CA TLS, CTEs, JSON/BIGINT/UTC, and rowsAsArray metadata',
  ignore: !enabled,
  async fn() {
    const server = await startColdMysql84();
    try {
      // 1. Cold plain-TCP connection with explicit allowPublicKeyRetrieval: false must fail
      //    with the mapped actionable error because the SHA2 fast-auth cache is cold.
      const deniedFactory = new PrismaMySql({
        hostname: server.hostname,
        port: server.port,
        username: server.username,
        password: server.password,
        db: server.database,
        allowPublicKeyRetrieval: false,
      });
      const deniedAdapter = await deniedFactory.connect();
      try {
        const deniedError = await assertRejects(
          () => deniedAdapter.queryRaw({ sql: 'SELECT 1', args: [], argTypes: [] }),
          DriverAdapterError,
        );
        assertStringIncludes(deniedError.message, 'certificate-verifying TLS');
        assertStringIncludes(deniedError.message, 'allowPublicKeyRetrieval');
      } finally {
        await deniedAdapter.dispose();
      }

      // 2. Default cold plain-TCP connection (omitting allowPublicKeyRetrieval; no CLI warm-up)
      //    connects cleanly on mysql2 >= 3.26 and reports supportsRelationJoins: true.
      const factory = new PrismaMySql({
        hostname: server.hostname,
        port: server.port,
        username: server.username,
        password: server.password,
        db: server.database,
      });
      const adapter = await factory.connect();
      try {
        assertEquals(adapter.getConnectionInfo(), {
          schemaName: server.database,
          supportsRelationJoins: true,
        });

        const ping = await adapter.queryRaw({ sql: 'SELECT 1 AS ok', args: [], argTypes: [] });
        assertEquals(ping.columnNames, ['ok']);
        assertEquals(ping.rows, [['1']]);

        // 3. CTE WITH ... SELECT and WITH RECURSIVE ... SELECT queries return rows & metadata.
        const cte = await adapter.queryRaw({
          sql:
            'WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 4) SELECT n, CAST(n * 10 AS CHAR) AS label FROM seq',
          args: [],
          argTypes: [],
        });
        assertEquals(cte.columnNames, ['n', 'label']);
        assertEquals(cte.columnTypes, [ColumnTypeEnum.Int64, ColumnTypeEnum.Text]);
        assertEquals(cte.rows, [
          ['1', '10'],
          ['2', '20'],
          ['3', '30'],
          ['4', '40'],
        ]);

        // 4. Real column metadata on 0-row SELECT, NULL-heavy rows, JSON string, BIGINT precision,
        //    and UTC DATE/DATETIME values.
        await adapter.executeScript(`
          CREATE TABLE metadata_probe (
            id INT PRIMARY KEY,
            big BIGINT NULL,
            label VARCHAR(64) NULL,
            bin_text VARCHAR(64) COLLATE utf8mb4_bin NULL,
            raw_bytes VARBINARY(16) NULL,
            amount DECIMAL(10, 2) NULL,
            payload JSON NULL,
            created_at DATETIME NULL,
            event_date DATE NULL,
            notes TEXT NULL,
            raw_blob BLOB NULL
          )
        `);

        const expectedColumns = [
          'id',
          'big',
          'label',
          'bin_text',
          'raw_bytes',
          'amount',
          'payload',
          'created_at',
          'event_date',
          'notes',
          'raw_blob',
        ];
        const expectedTypes = [
          ColumnTypeEnum.Int32,
          ColumnTypeEnum.Int64,
          ColumnTypeEnum.Text,
          ColumnTypeEnum.Text,
          ColumnTypeEnum.Bytes,
          ColumnTypeEnum.Numeric,
          ColumnTypeEnum.Json,
          ColumnTypeEnum.DateTime,
          ColumnTypeEnum.Date,
          ColumnTypeEnum.Text,
          ColumnTypeEnum.Bytes,
        ];

        const emptyResult = await adapter.queryRaw({
          sql: 'SELECT * FROM metadata_probe WHERE 1 = 0',
          args: [],
          argTypes: [],
        });
        assertEquals(emptyResult.columnNames, expectedColumns);
        assertEquals(emptyResult.columnTypes, expectedTypes);
        assertEquals(emptyResult.rows, []);

        // Insert a NULL-heavy row first, then a populated row with BIGINT > Number.MAX_SAFE_INTEGER.
        await adapter.executeRaw({
          sql: 'INSERT INTO metadata_probe (id) VALUES (?)',
          args: [1],
          argTypes: [{ scalarType: 'int', arity: 'scalar' }],
        });
        await adapter.executeRaw({
          sql:
            'INSERT INTO metadata_probe (id, big, label, bin_text, raw_bytes, amount, payload, created_at, event_date, notes, raw_blob) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: [
            2,
            '9007199254740993',
            'hello',
            'CaseSensitive',
            'AQID',
            '42.50',
            '{"ok":true,"n":42}',
            '2026-06-07T12:34:56.000Z',
            '2026-06-07T00:00:00.000Z',
            'long text',
            'BAUG',
          ],
          argTypes: [
            { scalarType: 'int', arity: 'scalar' },
            { scalarType: 'bigint', arity: 'scalar' },
            { scalarType: 'string', arity: 'scalar' },
            { scalarType: 'string', arity: 'scalar' },
            { scalarType: 'bytes', arity: 'scalar' },
            { scalarType: 'decimal', arity: 'scalar' },
            { scalarType: 'json', arity: 'scalar' },
            { scalarType: 'datetime', dbType: 'DATETIME', arity: 'scalar' },
            { scalarType: 'datetime', dbType: 'DATE', arity: 'scalar' },
            { scalarType: 'string', arity: 'scalar' },
            { scalarType: 'bytes', arity: 'scalar' },
          ],
        });

        const nullHeavy = await adapter.queryRaw({
          sql: 'SELECT * FROM metadata_probe ORDER BY id ASC',
          args: [],
          argTypes: [],
        });
        assertEquals(nullHeavy.columnNames, expectedColumns);
        assertEquals(nullHeavy.columnTypes, expectedTypes);
        assertEquals(nullHeavy.rows[0], [
          1,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
        ]);
        assertEquals(nullHeavy.rows[1][0], 2);
        assertEquals(nullHeavy.rows[1][1], '9007199254740993');
        assertEquals(nullHeavy.rows[1][2], 'hello');
        assertEquals(nullHeavy.rows[1][3], 'CaseSensitive');
        assertEquals(nullHeavy.rows[1][4], 'AQID');
        assertEquals(nullHeavy.rows[1][5], '42.50');
        assertEquals(typeof nullHeavy.rows[1][6], 'string');
        assertEquals(JSON.parse(nullHeavy.rows[1][6] as string), { ok: true, n: 42 });
        assertEquals(nullHeavy.rows[1][7], '2026-06-07T12:34:56+00:00');
        assertEquals(nullHeavy.rows[1][8], '2026-06-07');
        assertEquals(nullHeavy.rows[1][9], 'long text');
        assertEquals(nullHeavy.rows[1][10], 'BAUG');

        // Round-trip live MySQL result set through Prisma 7.10.1's raw serializer contract.
        const serializedRows = serializePrismaRawResultSet(nullHeavy);
        assertEquals(serializedRows[1][1], '9007199254740993');
        assertEquals(serializedRows[1][6], { ok: true, n: 42 });

        // Duplicate column names keep positional order via rowsAsArray.
        const dup = await adapter.queryRaw({
          sql: 'SELECT 10 AS dup, 20 AS dup',
          args: [],
          argTypes: [],
        });
        assertEquals(dup.columnNames, ['dup', 'dup']);
        assertEquals(dup.rows, [['10', '20']]);

        // 5. Transaction commit & rollback.
        const tx = await adapter.startTransaction();
        await tx.executeRaw({
          sql: 'INSERT INTO metadata_probe (id, label) VALUES (?, ?)',
          args: [3, 'rolled-back'],
          argTypes: [
            { scalarType: 'int', arity: 'scalar' },
            { scalarType: 'string', arity: 'scalar' },
          ],
        });
        await tx.rollback();

        const afterRollback = await adapter.queryRaw({
          sql: 'SELECT COUNT(*) AS cnt FROM metadata_probe',
          args: [],
          argTypes: [],
        });
        assertEquals(afterRollback.rows, [['2']]);
      } finally {
        await adapter.dispose();
      }

      // 6. Non-UTC host TZ (Europe/Zurich) live check: DATETIME and DATE must not shift.
      {
        const modUrl = new URL('../mod.ts', import.meta.url).href;
        const probeScript = `
          import { PrismaMySql } from ${JSON.stringify(modUrl)};
          const factory = new PrismaMySql(${
          JSON.stringify({
            hostname: server.hostname,
            port: server.port,
            username: server.username,
            password: server.password,
            db: server.database,
          })
        });
          const conn = await factory.connect();
          try {
            const res = await conn.queryRaw({
              sql: 'SELECT created_at, event_date FROM metadata_probe WHERE id = 2',
              args: [],
              argTypes: [],
            });
            console.log(JSON.stringify(res.rows[0]));
          } finally {
            await conn.dispose();
          }
        `;
        const tzOut = await new Deno.Command(Deno.execPath(), {
          args: ['eval', probeScript],
          cwd: new URL('..', import.meta.url),
          env: { ...Deno.env.toObject(), TZ: 'Europe/Zurich' },
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        assertEquals(tzOut.code, 0, new TextDecoder().decode(tzOut.stderr));
        const tzRow = JSON.parse(new TextDecoder().decode(tzOut.stdout).trim()) as string[];
        assertEquals(tzRow, ['2026-06-07T12:34:56+00:00', '2026-06-07']);
      }

      // 7. Create two fresh cold users via root so both explicit allowPublicKeyRetrieval: true
      //    and allowPublicKeyRetrieval: false + tls.mode: 'required' are exercised cold.
      const rootFactory = new PrismaMySql({
        hostname: server.hostname,
        port: server.port,
        username: 'root',
        password: server.rootPassword,
        db: server.database,
        allowPublicKeyRetrieval: true,
      });
      const rootAdapter = await rootFactory.connect();
      try {
        await rootAdapter.executeScript(`
          CREATE USER 'cold_explicit'@'%' IDENTIFIED BY 'explicit-pass-123';
          GRANT ALL PRIVILEGES ON ${server.database}.* TO 'cold_explicit'@'%';
          CREATE USER 'cold_tls'@'%' IDENTIFIED BY 'tls-pass-123';
          GRANT ALL PRIVILEGES ON ${server.database}.* TO 'cold_tls'@'%';
          FLUSH PRIVILEGES;
        `);
      } finally {
        await rootAdapter.dispose();
      }

      // 7a. Cold plain-TCP with explicit allowPublicKeyRetrieval: true connects cleanly.
      const explicitTrueFactory = new PrismaMySql({
        hostname: server.hostname,
        port: server.port,
        username: 'cold_explicit',
        password: 'explicit-pass-123',
        db: server.database,
        allowPublicKeyRetrieval: true,
      });
      const explicitTrueAdapter = await explicitTrueFactory.connect();
      try {
        assertEquals(explicitTrueAdapter.getConnectionInfo().supportsRelationJoins, true);
        const res = await explicitTrueAdapter.queryRaw({
          sql: 'SELECT 1 AS ok',
          args: [],
          argTypes: [],
        });
        assertEquals(res.rows, [['1']]);
      } finally {
        await explicitTrueAdapter.dispose();
      }

      // 7b. Cold connection with allowPublicKeyRetrieval: false + tls.mode: 'required' connects
      //     over TLS (stock MySQL 8.4 auto-generated certs) without needing key retrieval.
      const tlsFactory = new PrismaMySql({
        hostname: server.hostname,
        port: server.port,
        username: 'cold_tls',
        password: 'tls-pass-123',
        db: server.database,
        allowPublicKeyRetrieval: false,
        tls: { mode: 'required' },
      });
      const tlsAdapter = await tlsFactory.connect();
      try {
        assertEquals(tlsAdapter.getConnectionInfo().supportsRelationJoins, true);
        const cipher = await tlsAdapter.queryRaw({
          sql: "SHOW STATUS LIKE 'Ssl_cipher'",
          args: [],
          argTypes: [],
        });
        assertEquals(cipher.rows.length, 1);
        assert(
          typeof cipher.rows[0][1] === 'string' && cipher.rows[0][1].length > 0,
          `Expected active TLS cipher, got ${JSON.stringify(cipher.rows)}`,
        );
      } finally {
        await tlsAdapter.dispose();
      }
    } finally {
      await server.close();
    }
  },
});
