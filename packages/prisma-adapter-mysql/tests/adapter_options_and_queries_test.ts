import { assertEquals, assertStringIncludes, assertThrows } from 'jsr:@std/assert@1';
import {
  type ColumnType,
  ColumnTypeEnum,
  type SqlQuery,
  type SqlResultSet,
} from '@prisma/driver-adapter-utils';
import type { QueryOptions } from 'mysql2/promise';

import {
  createMysql2Client,
  DEFAULT_ALLOW_PUBLIC_KEY_RETRIEVAL,
  DEFAULT_MYSQL_POOL_SIZE,
  isResultReturningSql,
  type Mysql2PoolConnectionLike,
  type Mysql2PoolLike,
  PrismaMySqlAdapter,
  toMysql2PoolOptions,
} from '../src/adapter.ts';
import { mapCellValue, MySqlColumnType, type MySqlFieldInfo } from '../src/conversion.ts';
import type { MySqlCapabilities } from '../src/types.ts';

const CAPABILITIES: MySqlCapabilities = { supportsRelationJoins: true };

/**
 * Exact Prisma 7.10.1 raw serializer contract (`ur()` in `@prisma/client/runtime/client.js`).
 *
 * Prisma rejects non-string values for `ColumnTypeEnum.Json` (`Cannot serialize value of type
 * object as Json`) and accepts decimal strings for `ColumnTypeEnum.Int64`.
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

Deno.test('toMysql2PoolOptions forwards native allowPublicKeyRetrieval, jsonStrings, UTC timezone, and bigNumberStrings', () => {
  assertEquals(DEFAULT_ALLOW_PUBLIC_KEY_RETRIEVAL, true);

  const defaults = toMysql2PoolOptions({});
  assertEquals(defaults.allowPublicKeyRetrieval, true);
  assertEquals(defaults.authPlugins, undefined);
  assertEquals(defaults.jsonStrings, true);
  assertEquals(defaults.timezone, 'Z');
  assertEquals(defaults.supportBigNumbers, true);
  assertEquals(defaults.bigNumberStrings, true);

  const explicitTrue = toMysql2PoolOptions({ allowPublicKeyRetrieval: true });
  assertEquals(explicitTrue.allowPublicKeyRetrieval, true);
  assertEquals(explicitTrue.authPlugins, undefined);

  const explicitFalse = toMysql2PoolOptions({ allowPublicKeyRetrieval: false });
  assertEquals(explicitFalse.allowPublicKeyRetrieval, false);
  assertEquals(explicitFalse.authPlugins, undefined);
});

Deno.test('isResultReturningSql recognizes CTE WITH ... SELECT, executable comments, and arithmetic -- without misrouting DML CTEs', () => {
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
    // Arithmetic `--` (no whitespace/control char after `--`) inside CTE body must not eat `)`
    'WITH cte AS (SELECT 1--1) SELECT * FROM cte',
    'WITH cte AS (SELECT x FROM t WHERE a = 1--1) SELECT * FROM cte',
    // Real `-- ` line comment with `)` inside comment still skips to newline
    'WITH cte AS (SELECT 1 -- comment)\n) SELECT * FROM cte',
    // Leading MySQL executable comments
    '/*!40101 SELECT 1 */',
    '/*! SELECT 1 */',
    '/*!80000 WITH cte AS (SELECT 1) SELECT * FROM cte */',
    '/* trace */ /*!40101 SELECT id FROM users */',
    // Unicode CTE names
    'WITH café AS (SELECT 1 AS n) SELECT n FROM café',
    'WITH résumé_cte(id) AS (SELECT 1) SELECT id FROM résumé_cte',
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
    'WITH café AS (SELECT 1 AS id) UPDATE users SET active = 1',
    '/*!40101 INSERT INTO users (name) VALUES (?) */',
    '/*!40101 WITH cte AS (SELECT 1) UPDATE users SET active = 1 */',
  ];

  for (const sql of nonResultReturning) {
    assertEquals(isResultReturningSql(sql), false, `Expected non-result-returning: ${sql}`);
  }
});

Deno.test('PrismaMySqlAdapter uses rowsAsArray, JSON strings, exact BIGINT strings, and real mysql2 field metadata', async () => {
  const fields: FakeMysql2Field[] = [
    { name: 'id', columnType: MySqlColumnType.LONG, flags: 0, characterSet: 63 },
    { name: 'big', columnType: MySqlColumnType.LONGLONG, flags: 0, characterSet: 63 },
    { name: 'label', columnType: MySqlColumnType.VAR_STRING, flags: 0, characterSet: 255 },
    { name: 'ci_bin', columnType: MySqlColumnType.VAR_STRING, flags: 128, characterSet: 46 },
    { name: 'raw_bytes', columnType: MySqlColumnType.VAR_STRING, flags: 128, characterSet: 63 },
    { name: 'amount', columnType: MySqlColumnType.NEWDECIMAL, flags: 0, characterSet: 63 },
    { name: 'payload', columnType: MySqlColumnType.JSON, flags: 144, characterSet: 63 },
    { name: 'created_at', columnType: MySqlColumnType.DATETIME, flags: 0, characterSet: 63 },
    { name: 'event_date', columnType: MySqlColumnType.DATE, flags: 0, characterSet: 63 },
  ];

  // 1. 0-row SELECT preserves full columnNames and columnTypes from mysql2 metadata
  {
    const { pool, calls } = createFakeMysql2Pool({
      onQuery: () => Promise.resolve([[], fields]),
    });
    const adapter = new PrismaMySqlAdapter(createMysql2Client(pool), CAPABILITIES);
    const query: SqlQuery = {
      sql:
        'SELECT id, big, label, ci_bin, raw_bytes, amount, payload, created_at, event_date FROM items WHERE 1 = 0',
      args: [],
      argTypes: [],
    };
    const result = await adapter.queryRaw(query);

    assertEquals(calls.length, 1);
    assertEquals(calls[0].method, 'query');
    assertEquals(calls[0].sqlOrOptions, { sql: query.sql, rowsAsArray: true });
    assertEquals(result.columnNames, [
      'id',
      'big',
      'label',
      'ci_bin',
      'raw_bytes',
      'amount',
      'payload',
      'created_at',
      'event_date',
    ]);
    assertEquals(result.columnTypes, [
      ColumnTypeEnum.Int32,
      ColumnTypeEnum.Int64,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Bytes,
      ColumnTypeEnum.Numeric,
      ColumnTypeEnum.Json,
      ColumnTypeEnum.DateTime,
      ColumnTypeEnum.Date,
    ]);
    assertEquals(result.rows, []);
  }

  // 2. NULL-heavy rows preserve exact BIGINT strings, raw JSON strings (for Prisma raw serializer),
  //    and UTC DATE/DATETIME formatting.
  {
    const createdAt = new Date('2026-06-07T12:34:56.000Z');
    const eventDate = new Date('2026-06-07T00:00:00.000Z');
    const { pool } = createFakeMysql2Pool({
      onQuery: () =>
        Promise.resolve([
          [
            [null, null, null, null, null, null, null, null, null],
            [
              7,
              '9007199254740993',
              'alpha',
              'bin-collation',
              new Uint8Array([1, 2, 3]),
              '19.95',
              '{"ok":true}',
              createdAt,
              eventDate,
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
      ColumnTypeEnum.Int64,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Text,
      ColumnTypeEnum.Bytes,
      ColumnTypeEnum.Numeric,
      ColumnTypeEnum.Json,
      ColumnTypeEnum.DateTime,
      ColumnTypeEnum.Date,
    ]);
    assertEquals(result.rows, [
      [null, null, null, null, null, null, null, null, null],
      [
        7,
        '9007199254740993',
        'alpha',
        'bin-collation',
        'AQID',
        '19.95',
        '{"ok":true}',
        '2026-06-07T12:34:56+00:00',
        '2026-06-07',
      ],
    ]);

    // Round-trip through Prisma 7.10.1's raw serializer contract (`ur()`):
    // JSON string parses to `{ ok: true }`, BIGINT stays exact string `'9007199254740993'`.
    const serialized = serializePrismaRawResultSet(result);
    assertEquals(serialized[1][1], '9007199254740993');
    assertEquals(serialized[1][6], { ok: true });

    // Negative control: a parsed JS object for a Json column throws under Prisma's raw serializer.
    const err = assertThrows(
      () => serializePrismaRawCell({ ok: true }, ColumnTypeEnum.Json),
      Error,
    );
    assertStringIncludes(err.message, 'Cannot serialize value of type object as Json');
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

Deno.test('DATE and DATETIME conversion stays UTC under a non-UTC host TZ (Europe/Zurich)', async () => {
  const conversionUrl = new URL('../src/conversion.ts', import.meta.url).href;
  const script = `
    import { mapCellValue, MySqlColumnType } from ${JSON.stringify(conversionUrl)};
    const base = {
      catalog: '', schema: '', table: '', originTable: '', name: 'd', originName: '',
      encoding: 63, fieldLen: 0, fieldFlag: 0, decimals: 0, defaultVal: '',
    };
    const dt = mapCellValue(new Date('2026-06-07T12:34:56.000Z'), { ...base, fieldType: MySqlColumnType.DATETIME });
    const d = mapCellValue(new Date('2026-06-07T00:00:00.000Z'), { ...base, fieldType: MySqlColumnType.DATE });
    console.log(JSON.stringify({ dt, d }));
  `;
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['eval', '--no-lock', script],
    env: { ...Deno.env.toObject(), TZ: 'Europe/Zurich' },
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  const parsed = JSON.parse(new TextDecoder().decode(output.stdout).trim()) as {
    dt: string;
    d: string;
  };
  assertEquals(parsed, {
    dt: '2026-06-07T12:34:56+00:00',
    d: '2026-06-07',
  });

  // Also verify mapCellValue directly for string BIGINT values
  const bigField: MySqlFieldInfo = {
    catalog: '',
    schema: '',
    table: '',
    originTable: '',
    name: 'big',
    originName: '',
    encoding: 63,
    fieldLen: 20,
    fieldType: MySqlColumnType.LONGLONG,
    fieldFlag: 0,
    decimals: 0,
    defaultVal: '',
  };
  assertEquals(mapCellValue('9007199254740993', bigField), '9007199254740993');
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
