import { Buffer } from 'node:buffer';
import {
  assert,
  assertEquals,
  assertFalse,
  assertStrictEquals,
  assertThrows,
} from 'jsr:@std/assert@1';
import { ColumnTypeEnum, type SqlQuery } from '@prisma/driver-adapter-utils';
import type { Connection } from 'mysql2';
import type { QueryOptions } from 'mysql2/promise';

import {
  createMysql2Client,
  DEFAULT_MYSQL_POOL_SIZE,
  isResultReturningSql,
  type Mysql2PoolConnectionLike,
  type Mysql2PoolLike,
  PrismaMySqlAdapter,
  toMysql2PoolOptions,
} from '../src/adapter.ts';
import { MySqlColumnType } from '../src/conversion.ts';
import type { MySqlCapabilities } from '../src/types.ts';

const CAPABILITIES: MySqlCapabilities = { supportsRelationJoins: true };

interface RecordedMysql2Call {
  method: 'query' | 'execute';
  sqlOrOptions: string | QueryOptions;
  values: unknown[] | undefined;
}

interface FakeMysql2Field {
  name: string;
  columnType?: number;
  type?: number;
  flags?: number;
  characterSet?: number;
  decimals?: number;
  columnLength?: number;
}

function createFakeMysql2Pool(options?: {
  onQuery?: (
    sqlOrOptions: string | QueryOptions,
    values?: readonly unknown[],
  ) => Promise<readonly [unknown, readonly unknown[]]>;
  onExecute?: (
    sql: string,
    values?: readonly unknown[],
  ) => Promise<readonly [unknown, readonly unknown[]]>;
}): {
  pool: Mysql2PoolLike;
  calls: RecordedMysql2Call[];
} {
  const calls: RecordedMysql2Call[] = [];
  const defaultQuery = (): Promise<readonly [unknown, readonly unknown[]]> =>
    Promise.resolve([[], []]);
  const defaultExecute = (): Promise<readonly [unknown, readonly unknown[]]> =>
    Promise.resolve([{ affectedRows: 1, insertId: 7 }, []]);

  const fakeConnection: Mysql2PoolConnectionLike = {
    query(sqlOrOptions: string | QueryOptions, values?: readonly unknown[]) {
      calls.push({ method: 'query', sqlOrOptions, values: values ? [...values] : undefined });
      return (options?.onQuery ?? defaultQuery)(sqlOrOptions, values);
    },
    execute(sql: string, values?: readonly unknown[]) {
      calls.push({
        method: 'execute',
        sqlOrOptions: sql,
        values: values ? [...values] : undefined,
      });
      return (options?.onExecute ?? defaultExecute)(sql, values);
    },
    release() {},
  };

  const pool: Mysql2PoolLike = {
    query(sqlOrOptions: string | QueryOptions, values?: readonly unknown[]) {
      calls.push({ method: 'query', sqlOrOptions, values: values ? [...values] : undefined });
      return (options?.onQuery ?? defaultQuery)(sqlOrOptions, values);
    },
    execute(sql: string, values?: readonly unknown[]) {
      calls.push({
        method: 'execute',
        sqlOrOptions: sql,
        values: values ? [...values] : undefined,
      });
      return (options?.onExecute ?? defaultExecute)(sql, values);
    },
    getConnection() {
      return Promise.resolve(fakeConnection);
    },
    end() {
      return Promise.resolve();
    },
  };

  return { pool, calls };
}

function fakeAuthConnection(config: Connection['config']): Connection {
  return Object.assign(Object.create(null), { config });
}

Deno.test('toMysql2PoolOptions defaults connectionLimit to mysql2 default (10) and validates poolSize', () => {
  assertEquals(DEFAULT_MYSQL_POOL_SIZE, 10);
  assertEquals(toMysql2PoolOptions({}).connectionLimit, 10);
  assertEquals(toMysql2PoolOptions({ poolSize: 25 }).connectionLimit, 25);

  for (const invalid of [0, -1, 1.5, Number.NaN]) {
    assertThrows(() => toMysql2PoolOptions({ poolSize: invalid }), RangeError);
  }
});

Deno.test('toMysql2PoolOptions forwards non-CA TLS modes and TLS options without breaking legacy verify_identity', () => {
  assertEquals(toMysql2PoolOptions({ tls: { mode: 'required' } }).ssl, {
    rejectUnauthorized: false,
  });
  assertEquals(toMysql2PoolOptions({ tls: { mode: 'preferred' } }).ssl, {
    rejectUnauthorized: false,
  });
  assertEquals(
    toMysql2PoolOptions({ tls: { mode: 'required', rejectUnauthorized: true } }).ssl,
    { rejectUnauthorized: true },
  );
  assertEquals(toMysql2PoolOptions({ tls: { mode: 'verify_ca' } }).ssl, {
    rejectUnauthorized: true,
  });
  assertEquals(
    toMysql2PoolOptions({ tls: { mode: 'verify_ca', caCerts: ['CA-CERT'] } }).ssl,
    { ca: 'CA-CERT', rejectUnauthorized: true },
  );
  assertEquals(toMysql2PoolOptions({ tls: { rejectUnauthorized: false } }).ssl, {
    rejectUnauthorized: false,
  });
  assertEquals(
    toMysql2PoolOptions({
      tls: {
        cert: 'CLIENT-CERT',
        key: 'CLIENT-KEY',
        passphrase: 'secret',
        pfx: 'PFX-DATA',
        crl: ['CRL-1'],
        ciphers: 'TLS_AES_256_GCM_SHA384',
        minVersion: 'TLSv1.2',
        maxVersion: 'TLSv1.3',
        verifyIdentity: true,
        rejectUnauthorized: true,
      },
    }).ssl,
    {
      cert: 'CLIENT-CERT',
      key: 'CLIENT-KEY',
      passphrase: 'secret',
      pfx: 'PFX-DATA',
      crl: ['CRL-1'],
      ciphers: 'TLS_AES_256_GCM_SHA384',
      minVersion: 'TLSv1.2',
      maxVersion: 'TLSv1.3',
      verifyIdentity: true,
      rejectUnauthorized: true,
    },
  );
  assertEquals(
    toMysql2PoolOptions({
      tls: { mode: 'disabled', rejectUnauthorized: false, caCerts: ['IGNORED'] },
    }).ssl,
    undefined,
  );
});

Deno.test('toMysql2PoolOptions handles allowPublicKeyRetrieval cleanly without leaking invalid mysql2 keys', async () => {
  const allowed = toMysql2PoolOptions({ allowPublicKeyRetrieval: true });
  assertFalse('allowPublicKeyRetrieval' in allowed);
  assertEquals(allowed.authPlugins, undefined);

  const denied = toMysql2PoolOptions({ allowPublicKeyRetrieval: false });
  assertFalse('allowPublicKeyRetrieval' in denied);
  assert(denied.authPlugins?.caching_sha2_password);
  assert(denied.authPlugins?.sha256_password);

  // Simulate plain-TCP caching_sha2_password cold cache (AuthMoreData = 0x04)
  const plainHandler = denied.authPlugins.caching_sha2_password({
    connection: fakeAuthConnection({ password: 'secret', ssl: undefined, socketPath: undefined }),
    command: 'ClientHandshake',
  });
  const token = await plainHandler(Buffer.alloc(20, 1));
  assert(token instanceof Uint8Array);
  assertEquals(token.byteLength, 32);

  let rejectedError: (Error & { code?: string; fatal?: boolean }) | undefined;
  try {
    await plainHandler(Buffer.from([4]));
  } catch (err) {
    rejectedError = err as Error & { code?: string; fatal?: boolean };
  }
  assert(rejectedError instanceof Error);
  assertEquals(rejectedError.code, 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED');
  assertEquals(rejectedError.fatal, true);

  // Fast-auth success (0x03) still succeeds when allowPublicKeyRetrieval is false
  const fastHandler = denied.authPlugins.caching_sha2_password({
    connection: fakeAuthConnection({ password: 'secret', ssl: undefined, socketPath: undefined }),
    command: 'ClientHandshake',
  });
  await fastHandler(Buffer.alloc(20, 2));
  assertStrictEquals(await fastHandler(Buffer.from([3])), null);

  // TLS connections send plaintext password over TLS even when allowPublicKeyRetrieval is false
  const tlsHandler = denied.authPlugins.caching_sha2_password({
    connection: fakeAuthConnection({ password: 'secret', ssl: { rejectUnauthorized: false } }),
    command: 'ClientHandshake',
  });
  await tlsHandler(Buffer.alloc(20, 3));
  const tlsAuth = await tlsHandler(Buffer.from([4]));
  assert(tlsAuth instanceof Uint8Array);
  assertEquals(new TextDecoder().decode(tlsAuth), 'secret\0');
});

Deno.test('isResultReturningSql recognizes CTE WITH ... SELECT and excludes DML CTEs', () => {
  const resultReturning = [
    'SELECT 1',
    '  select * from users',
    '/* traceparent=00-abc */ SELECT id FROM users',
    '-- comment\nSELECT 1',
    '# mysql comment\nSELECT 1',
    '(SELECT 1) UNION (SELECT 2)',
    'SHOW TABLES',
    'DESCRIBE users',
    'DESC users',
    'EXPLAIN SELECT 1',
    'TABLE users',
    'VALUES ROW(1, 2)',
    'WITH cte AS (SELECT 1 AS n) SELECT n FROM cte',
    'WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 5) SELECT n FROM seq',
    "/* trace */ WITH a AS (SELECT ')' AS s), b(x) AS (SELECT 2) SELECT a.s, b.x FROM a, b",
    'WITH cte AS (SELECT 1) (SELECT * FROM cte)',
  ];

  for (const sql of resultReturning) {
    assertEquals(isResultReturningSql(sql), true, `Expected result-returning: ${sql}`);
  }

  const nonResultReturning = [
    'INSERT INTO users (name) VALUES (?)',
    'UPDATE users SET name = ? WHERE id = ?',
    'DELETE FROM users WHERE id = ?',
    'CREATE TABLE t (id INT)',
    'SET SESSION sql_mode = ""',
    'WITH cte AS (SELECT 1 AS id) UPDATE users JOIN cte ON users.id = cte.id SET users.active = 1',
    'WITH cte AS (SELECT 1 AS id) DELETE users FROM users JOIN cte ON users.id = cte.id',
  ];

  for (const sql of nonResultReturning) {
    assertEquals(isResultReturningSql(sql), false, `Expected non-result-returning: ${sql}`);
  }
});

Deno.test('PrismaMySqlAdapter uses rowsAsArray and real mysql2 field metadata on 0-row, NULL-heavy, duplicate-column, and CTE queries', async () => {
  const fields: FakeMysql2Field[] = [
    { name: 'id', columnType: MySqlColumnType.LONG, flags: 0, characterSet: 63 },
    { name: 'label', columnType: MySqlColumnType.VAR_STRING, flags: 0, characterSet: 255 },
    { name: 'ci_bin', columnType: MySqlColumnType.VAR_STRING, flags: 128, characterSet: 46 },
    { name: 'raw_bytes', columnType: MySqlColumnType.VAR_STRING, flags: 128, characterSet: 63 },
    { name: 'amount', columnType: MySqlColumnType.NEWDECIMAL, flags: 0, characterSet: 63 },
    { name: 'payload', columnType: MySqlColumnType.JSON, flags: 144, characterSet: 63 },
    { name: 'created_at', columnType: MySqlColumnType.DATETIME, flags: 0, characterSet: 63 },
  ];

  // 1. 0-row SELECT preserves full columnNames and columnTypes from mysql2 metadata
  {
    const { pool, calls } = createFakeMysql2Pool({
      onQuery: () => Promise.resolve([[], fields]),
    });
    const adapter = new PrismaMySqlAdapter(createMysql2Client(pool), CAPABILITIES);
    const query: SqlQuery = {
      sql:
        'SELECT id, label, ci_bin, raw_bytes, amount, payload, created_at FROM items WHERE 1 = 0',
      args: [],
      argTypes: [],
    };
    const result = await adapter.queryRaw(query);

    assertEquals(calls.length, 1);
    assertEquals(calls[0].method, 'query');
    assertEquals(calls[0].sqlOrOptions, { sql: query.sql, rowsAsArray: true });
    assertEquals(result.columnNames, [
      'id',
      'label',
      'ci_bin',
      'raw_bytes',
      'amount',
      'payload',
      'created_at',
    ]);
    assertEquals(result.columnTypes, [
      ColumnTypeEnum.Int32,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Bytes,
      ColumnTypeEnum.Numeric,
      ColumnTypeEnum.Json,
      ColumnTypeEnum.DateTime,
    ]);
    assertEquals(result.rows, []);
  }

  // 2. NULL-heavy rows (row 0 all NULL) still preserve exact column metadata types
  {
    const createdAt = new Date('2026-06-07T12:34:56.000Z');
    const { pool } = createFakeMysql2Pool({
      onQuery: () =>
        Promise.resolve([
          [
            [null, null, null, null, null, null, null],
            [
              7,
              'alpha',
              'bin-collation',
              new Uint8Array([1, 2, 3]),
              '19.95',
              { ok: true },
              createdAt,
            ],
          ],
          fields,
        ]),
    });
    const adapter = new PrismaMySqlAdapter(createMysql2Client(pool), CAPABILITIES);
    const result = await adapter.queryRaw({
      sql: 'WITH cte AS (SELECT 1) SELECT * FROM cte',
      args: [],
      argTypes: [],
    });

    assertEquals(result.columnTypes, [
      ColumnTypeEnum.Int32,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Bytes,
      ColumnTypeEnum.Numeric,
      ColumnTypeEnum.Json,
      ColumnTypeEnum.DateTime,
    ]);
    assertEquals(result.rows, [
      [null, null, null, null, null, null, null],
      [7, 'alpha', 'bin-collation', 'AQID', '19.95', { ok: true }, '2026-06-07T12:34:56+00:00'],
    ]);
  }

  // 3. Duplicate column names keep positional values intact via rowsAsArray
  {
    const dupFields: FakeMysql2Field[] = [
      { name: 'id', columnType: MySqlColumnType.LONG, flags: 0, characterSet: 63 },
      { name: 'id', columnType: MySqlColumnType.LONG, flags: 0, characterSet: 63 },
    ];
    const { pool } = createFakeMysql2Pool({
      onQuery: () => Promise.resolve([[[10, 20]], dupFields]),
    });
    const adapter = new PrismaMySqlAdapter(createMysql2Client(pool), CAPABILITIES);
    const result = await adapter.queryRaw({
      sql: 'SELECT a.id, b.id FROM a JOIN b ON a.id = b.a_id',
      args: [],
      argTypes: [],
    });

    assertEquals(result.columnNames, ['id', 'id']);
    assertEquals(result.columnTypes, [ColumnTypeEnum.Int32, ColumnTypeEnum.Int32]);
    assertEquals(result.rows, [[10, 20]]);
  }
});

Deno.test('startTransaction uses text protocol for BEGIN/SET TRANSACTION/COMMIT/ROLLBACK and prepared execute for DML', async () => {
  const { pool, calls } = createFakeMysql2Pool();
  const adapter = new PrismaMySqlAdapter(createMysql2Client(pool), CAPABILITIES);

  const tx = await adapter.startTransaction('SERIALIZABLE');
  await tx.executeRaw({
    sql: 'INSERT INTO items (id) VALUES (?)',
    args: [1],
    argTypes: [{ scalarType: 'int', arity: 'scalar' }],
  });
  await tx.commit();

  assertEquals(
    calls.map((c) => [c.method, c.sqlOrOptions]),
    [
      ['query', 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE'],
      ['query', 'BEGIN'],
      ['execute', 'INSERT INTO items (id) VALUES (?)'],
      ['query', 'COMMIT'],
    ],
  );
});
