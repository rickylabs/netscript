/**
 * Zero-driver Drizzle proxy bridges for Better Auth on MySQL, SQLite, and Turso.
 *
 * Uses `drizzle-orm/mysql-proxy` and `drizzle-orm/sqlite-proxy` so Better Auth
 * never eagerly imports `mysql2`, `node:sqlite`, or native Turso bindings.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '@netscript/database/contracts';
import { refineGenericMySqlCodecs } from 'drizzle-orm/mysql-core';
import { drizzle as drizzleMysqlProxy } from 'drizzle-orm/mysql-proxy';
import {
  bigintFromBlob,
  booleanFromInteger,
  bufferFromBinaryIfAvailable,
  dateFromStoredMilliseconds,
  dateFromStoredSeconds,
  jsonFromBlob,
  refineSqliteCodecs,
} from 'drizzle-orm/sqlite-core';
import { drizzle as drizzleSqliteProxy } from 'drizzle-orm/sqlite-proxy';
import type { BetterAuthSpaceHandleLike } from './drizzle-bridge.ts';

const UTF8_DECODER = new TextDecoder();

function decodeMysqlBinary(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return UTF8_DECODER.decode(value);
  if (value instanceof ArrayBuffer) return UTF8_DECODER.decode(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return UTF8_DECODER.decode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  return String(value);
}

const MYSQL_PROXY_CODECS = refineGenericMySqlCodecs({
  serial: { normalize: Number },
  bigint: { normalize: BigInt },
  'bigint:number': { normalize: Number },
  'bigint:string': { normalize: String },
  boolean: { normalize: (value: unknown) => value === true || Number(value) === 1 },
  date: { normalize: (value: unknown) => value instanceof Date ? value : new Date(String(value)) },
  datetime: {
    normalize: (value: unknown) =>
      value instanceof Date ? value : new Date(String(value).replace(' ', 'T') + 'Z'),
  },
  timestamp: {
    normalize: (value: unknown) =>
      value instanceof Date ? value : new Date(`${String(value)}+0000`),
  },
  'decimal:number': { normalize: Number },
  'decimal:bigint': { normalize: BigInt },
  binary: { normalize: decodeMysqlBinary },
  varbinary: { normalize: decodeMysqlBinary },
  blob: { normalize: decodeMysqlBinary },
  tinyblob: { normalize: decodeMysqlBinary },
  mediumblob: { normalize: decodeMysqlBinary },
  longblob: { normalize: decodeMysqlBinary },
});

const SQLITE_PROXY_CODECS = refineSqliteCodecs({
  integer: { normalize: Number },
  'integer:boolean': { normalize: booleanFromInteger },
  'integer:timestamp': { normalize: dateFromStoredSeconds },
  'integer:timestamp_ms': { normalize: dateFromStoredMilliseconds },
  real: { normalize: Number },
  'text:json': { normalize: JSON.parse },
  blob: { normalize: bufferFromBinaryIfAvailable },
  'blob:json': { normalize: jsonFromBlob },
  'blob:bigint': { normalize: bigintFromBlob },
  numeric: { normalize: String },
  'numeric:number': { normalize: Number },
  'numeric:bigint': { normalize: BigInt },
});

interface BridgedMysqlClient {
  query(
    sqlOrOptions: string | Readonly<Record<string, unknown>>,
    params?: readonly unknown[],
  ): Promise<readonly [unknown, unknown?]>;
}

interface BridgedSqliteClient {
  get(sqlText: string, params: unknown[], rowMode?: 'array' | 'object'): Promise<unknown>;
  all(sqlText: string, params: unknown[], rowMode?: 'array' | 'object'): Promise<unknown>;
  run(sqlText: string, params: unknown[]): Promise<unknown>;
}

function isBridgedMysqlClient(value: unknown): value is BridgedMysqlClient {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'query') === 'function';
}

function isBridgedSqliteClient(value: unknown): value is BridgedSqliteClient {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'all') === 'function' &&
    typeof Reflect.get(value, 'get') === 'function' &&
    typeof Reflect.get(value, 'run') === 'function';
}

function isTxRunner<T>(
  value: unknown,
): value is (cb: (tx: unknown) => Promise<T>) => Promise<T> {
  return typeof value === 'function';
}

function readMysqlSession(drizzleDb: unknown): {
  readonly client: BridgedMysqlClient;
  readonly rawTextTypeCast?: unknown;
} {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const session = Reflect.get(drizzleDb, 'session');
    const sessionClient = session && typeof session === 'object'
      ? Reflect.get(session, 'client')
      : undefined;
    const client = sessionClient ?? Reflect.get(drizzleDb, '$client');
    if (isBridgedMysqlClient(client)) {
      return {
        client,
        rawTextTypeCast: session && typeof session === 'object'
          ? Reflect.get(session, 'rawTextTypeCast')
          : undefined,
      };
    }
  }
  throw new DbError('db.tx.context_mismatch');
}

function readSqliteClient(drizzleDb: unknown): BridgedSqliteClient {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const session = Reflect.get(drizzleDb, 'session');
    const client = session && typeof session === 'object'
      ? Reflect.get(session, 'client')
      : Reflect.get(drizzleDb, '$client');
    if (isBridgedSqliteClient(client)) return client;
  }
  throw new DbError('db.tx.context_mismatch');
}

function readInsertHeader(result: unknown): {
  readonly insertId?: number;
  readonly affectedRows?: number;
} {
  if (typeof result !== 'object' || result === null) return {};
  const insertId = Reflect.get(result, 'insertId');
  const affectedRows = Reflect.get(result, 'affectedRows');
  return {
    ...(typeof insertId === 'number' ? { insertId } : {}),
    ...(typeof affectedRows === 'number' ? { affectedRows } : {}),
  };
}

function isSqliteRowResult(
  value: unknown,
): value is unknown[] | Record<string, unknown> | undefined {
  return value === undefined || typeof value === 'object';
}

function isSqliteRowsResult(
  value: unknown,
): value is unknown[][] | Record<string, unknown>[] {
  return Array.isArray(value);
}

function bindProxyTransaction(
  db: object,
  activeTxDb: AsyncLocalStorage<unknown>,
  runDb: <T>(work: (drizzleDb: unknown) => Promise<T>) => Promise<T>,
): void {
  Object.defineProperty(db, 'transaction', {
    configurable: true,
    value: async <T>(fn: (txDb: unknown) => Promise<T>): Promise<T> => {
      return await runDb(async (drizzleDb) => {
        if (typeof drizzleDb === 'object' && drizzleDb !== null) {
          const txRunner = Reflect.get(drizzleDb, 'transaction');
          if (isTxRunner<T>(txRunner)) {
            return await txRunner.call(drizzleDb, (tx) => activeTxDb.run(tx, () => fn(db)));
          }
        }
        return await activeTxDb.run(drizzleDb, () => fn(db));
      });
    },
  });
}

/** Build a zero-driver `drizzle-orm/mysql-proxy` bridge dispatching through `space.execute(...)`. */
export function buildMysqlBridge(space: BetterAuthSpaceHandleLike): object {
  const activeTxDb = new AsyncLocalStorage<unknown>();
  const runDb = <T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T> => {
    const active = activeTxDb.getStore();
    if (active) return work(active);
    return space.execute(work);
  };

  const db = drizzleMysqlProxy(
    async (sqlText, params, method) => {
      return await runDb(async (drizzleDb) => {
        const { client, rawTextTypeCast } = readMysqlSession(drizzleDb);
        if (method === 'all') {
          const [rows] = await client.query(
            {
              sql: sqlText,
              rowsAsArray: true,
              ...(rawTextTypeCast ? { typeCast: rawTextTypeCast } : {}),
            },
            params,
          );
          return { rows: Array.isArray(rows) ? rows : [] };
        }
        const [result] = await client.query(sqlText, params);
        if (Array.isArray(result)) {
          return { rows: result };
        }
        const header = readInsertHeader(result);
        return {
          rows: [header],
          insertId: header.insertId,
          affectedRows: header.affectedRows,
        };
      });
    },
    { codecs: MYSQL_PROXY_CODECS, paramsInErrors: false },
  );

  bindProxyTransaction(db, activeTxDb, runDb);
  return db;
}

/** Build a zero-driver `drizzle-orm/sqlite-proxy` bridge dispatching through `space.execute(...)`. */
export function buildSqliteBridge(space: BetterAuthSpaceHandleLike): object {
  const activeTxDb = new AsyncLocalStorage<unknown>();
  const runDb = <T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T> => {
    const active = activeTxDb.getStore();
    if (active) return work(active);
    return space.execute(work);
  };

  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array',
  ): Promise<unknown[] | undefined>;
  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode: 'object',
  ): Promise<Record<string, unknown> | undefined>;
  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<Record<string, unknown> | undefined>;
  async function getRow(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<unknown[] | Record<string, unknown> | undefined> {
    const res = await runDb((drizzleDb) =>
      readSqliteClient(drizzleDb).get(sqlText, params, rowMode ?? 'array')
    );
    return isSqliteRowResult(res) ? res : undefined;
  }

  function allRows(sqlText: string, params: unknown[], rowMode?: 'array'): Promise<unknown[][]>;
  function allRows(
    sqlText: string,
    params: unknown[],
    rowMode: 'object',
  ): Promise<Record<string, unknown>[]>;
  function allRows(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<Record<string, unknown>[]>;
  async function allRows(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<unknown[][] | Record<string, unknown>[]> {
    const res = await runDb((drizzleDb) =>
      readSqliteClient(drizzleDb).all(sqlText, params, rowMode ?? 'array')
    );
    return isSqliteRowsResult(res) ? res : [];
  }

  const db = drizzleSqliteProxy(
    {
      get: getRow,
      all: allRows,
      run(sqlText, params) {
        return runDb((drizzleDb) => readSqliteClient(drizzleDb).run(sqlText, params));
      },
    },
    { codecs: SQLITE_PROXY_CODECS, paramsInErrors: false },
  );

  bindProxyTransaction(db, activeTxDb, runDb);
  return db;
}
