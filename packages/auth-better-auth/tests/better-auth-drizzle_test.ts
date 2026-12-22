import { assertEquals, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { MsSqlDialect, mssqlSchema, nvarchar } from 'drizzle-orm/mssql-core';
import { mysqlTable, varchar as mysqlVarchar } from 'drizzle-orm/mysql-core';
import { pgSchema, varchar } from 'drizzle-orm/pg-core';
import { sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core';
import {
  betterAuthProvider,
  createNetscriptBetterAuth,
  toBetterAuthDrizzleConfig,
} from '../mod.ts';
import { configureNetscriptBetterAuthOptions } from '../src/better-auth.ts';
import { buildMssqlWhere } from '../src/mssql-where.ts';

Deno.test('betterAuthProvider maps supported dialects and fails closed on mssql and pglite', () => {
  assertEquals(betterAuthProvider('postgres'), 'pg');
  assertEquals(betterAuthProvider('mysql'), 'mysql');
  assertEquals(betterAuthProvider('sqlite'), 'sqlite');
  assertEquals(betterAuthProvider('turso'), 'sqlite');

  const mssqlErr = assertThrows(() => betterAuthProvider('mssql'), DbError);
  assertEquals(mssqlErr.code, 'db.capability.unsupported');

  const pgliteErr = assertThrows(() => betterAuthProvider('pglite'), DbError);
  assertEquals(pgliteErr.code, 'db.capability.unsupported');
});

Deno.test('toBetterAuthDrizzleConfig bridges queries through space.execute, aliases ns_auth tables, and merges extensionSpaces', async () => {
  const nsAuth = pgSchema('ns_auth');
  const authUsers = nsAuth.table('auth_users', {
    id: varchar('id', { length: 191 }).primaryKey(),
    email: varchar('email', { length: 320 }).notNull(),
  });
  const nsOrg = pgSchema('ns_org');
  const organization = nsOrg.table('organization', {
    id: varchar('id', { length: 191 }).primaryKey(),
    slug: varchar('slug', { length: 191 }).notNull(),
  });

  const executed: string[] = [];
  const space = {
    descriptor: {
      id: 'ns_auth',
      dialect: 'postgres' as const,
      schema: { authUsers },
    },
    async execute<T>(work: (db: unknown) => Promise<T>): Promise<T> {
      const fakeDb = {
        $client: {
          query(sqlText: string) {
            executed.push(sqlText);
            return Promise.resolve({ rows: [{ id: 'u1', email: 'ada@example.com' }], rowCount: 1 });
          },
        },
      };
      return await work(fakeDb);
    },
  };

  const config = toBetterAuthDrizzleConfig(space, [
    { descriptor: { id: 'ns_org', dialect: 'postgres', schema: { organization } } },
  ]);

  assertEquals(config.provider, 'pg');
  assertEquals(config.schema.user, authUsers);
  assertEquals(config.schema.organization, organization);

  // Genuine Drizzle query builder executes through space.execute(...)
  const db = config.db as { select: () => { from: (t: unknown) => Promise<unknown[]> } };
  const rows = await db.select().from(authUsers);
  assertEquals(rows, [{ id: 'u1', email: 'ada@example.com' }]);
  assertEquals(executed.length, 1);
  assertEquals(executed[0]!.includes('"ns_auth"."auth_users"'), true);

  // Extension space with mismatched dialect fails closed
  assertThrows(
    () =>
      toBetterAuthDrizzleConfig(space, [
        { descriptor: { id: 'ns_other', dialect: 'mysql', schema: {} } },
      ]),
    DbError,
    'db.capability.unsupported',
  );
});

Deno.test('createNetscriptBetterAuth accepts canonical Drizzle space alongside transitional Prisma overload', () => {
  const nsAuth = pgSchema('ns_auth');
  const authUsers = nsAuth.table('auth_users', {
    id: varchar('id', { length: 191 }).primaryKey(),
  });
  const space = {
    descriptor: {
      id: 'ns_auth',
      dialect: 'postgres' as const,
      schema: { authUsers },
    },
    execute: <T>(work: (db: unknown) => Promise<T>) =>
      work({ $client: { query: () => Promise.resolve({ rows: [], rowCount: 0 }) } }),
  };

  const configured = configureNetscriptBetterAuthOptions({
    space,
    secret: 'test-secret-0123456789abcdef0123456789abcdef',
  });
  assertEquals(typeof configured.database, 'function');

  const auth = createNetscriptBetterAuth({
    space,
    secret: 'test-secret-0123456789abcdef0123456789abcdef',
  });
  assertEquals(typeof auth.handler, 'function');
  assertEquals(typeof auth.api.getSession, 'function');
  assertEquals(typeof auth.api.revokeSessions, 'function');
});

Deno.test('toBetterAuthDrizzleConfig bridges mysql, sqlite, and turso spaces through space.execute', async () => {
  const mysqlUsers = mysqlTable('ns_auth__auth_users', {
    id: mysqlVarchar('id', { length: 191 }).primaryKey(),
    email: mysqlVarchar('email', { length: 320 }).notNull(),
  });
  const mysqlExecuted: string[] = [];
  const mysqlSpace = {
    descriptor: {
      id: 'ns_auth',
      dialect: 'mysql' as const,
      schema: { authUsers: mysqlUsers },
    },
    async execute<T>(work: (db: unknown) => Promise<T>): Promise<T> {
      const fakeDb = {
        session: {
          client: {
            query(sqlOrOpts: string | { sql: string }) {
              const text = typeof sqlOrOpts === 'string' ? sqlOrOpts : sqlOrOpts.sql;
              mysqlExecuted.push(text);
              return Promise.resolve([[['u1', 'ada@example.com']]]);
            },
          },
        },
        transaction: <R>(fn: (tx: unknown) => Promise<R>) => fn(fakeDb),
      };
      return await work(fakeDb);
    },
  };
  const mysqlConfig = toBetterAuthDrizzleConfig(mysqlSpace);
  assertEquals(mysqlConfig.provider, 'mysql');
  assertEquals(mysqlConfig.schema.user, mysqlUsers);
  const mysqlDb = mysqlConfig.db as { select: () => { from: (t: unknown) => Promise<unknown[]> } };
  assertEquals(await mysqlDb.select().from(mysqlUsers), [{ id: 'u1', email: 'ada@example.com' }]);
  assertEquals(mysqlExecuted.length, 1);
  assertEquals(mysqlExecuted[0]!.includes('`ns_auth__auth_users`'), true);

  const sqliteUsers = sqliteTable('ns_auth__auth_users', {
    id: sqliteText('id').primaryKey(),
    email: sqliteText('email').notNull(),
  });
  for (const dialect of ['sqlite', 'turso'] as const) {
    const sqliteExecuted: string[] = [];
    const sqliteSpace = {
      descriptor: {
        id: 'ns_auth',
        dialect,
        schema: { authUsers: sqliteUsers },
      },
      async execute<T>(work: (db: unknown) => Promise<T>): Promise<T> {
        const fakeDb = {
          session: {
            client: {
              all(sqlText: string) {
                sqliteExecuted.push(sqlText);
                return Promise.resolve([['u2', 'grace@example.com']]);
              },
              get(sqlText: string) {
                sqliteExecuted.push(sqlText);
                return Promise.resolve(['u2', 'grace@example.com']);
              },
              run(sqlText: string) {
                sqliteExecuted.push(sqlText);
                return Promise.resolve({ changes: 1 });
              },
            },
          },
          transaction: <R>(fn: (tx: unknown) => Promise<R>) => fn(fakeDb),
        };
        return await work(fakeDb);
      },
    };
    const cfg = toBetterAuthDrizzleConfig(sqliteSpace);
    assertEquals(cfg.provider, 'sqlite');
    assertEquals(cfg.schema.user, sqliteUsers);
    const sdb = cfg.db as { select: () => { from: (t: unknown) => Promise<unknown[]> } };
    assertEquals(await sdb.select().from(sqliteUsers), [{ id: 'u2', email: 'grace@example.com' }]);
    assertEquals(sqliteExecuted.length, 1);
    assertEquals(sqliteExecuted[0]!.includes('"ns_auth__auth_users"'), true);
  }
});

Deno.test('configureNetscriptBetterAuthOptions routes mssql spaces through dedicated Drizzle QB adapter and refuses pglite', () => {
  const nsAuth = mssqlSchema('ns_auth');
  const authUsers = nsAuth.table('auth_users', {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    email: nvarchar('email', { length: 320 }).notNull(),
  });
  const mssqlSpace = {
    descriptor: {
      id: 'ns_auth',
      dialect: 'mssql' as const,
      schema: { authUsers },
    },
    execute: <T>(work: (db: unknown) => Promise<T>) => work({}),
  };

  const configured = configureNetscriptBetterAuthOptions({
    space: mssqlSpace,
    secret: 'test-secret-0123456789abcdef0123456789abcdef',
  });
  assertEquals(typeof configured.database, 'function');

  const auth = createNetscriptBetterAuth({
    space: mssqlSpace,
    secret: 'test-secret-0123456789abcdef0123456789abcdef',
  });
  assertEquals(typeof auth.handler, 'function');

  // Mismatched explicit dialect and pglite both fail closed.
  assertThrows(
    () =>
      configureNetscriptBetterAuthOptions({
        space: mssqlSpace,
        dialect: 'postgres',
        secret: 'test-secret-0123456789abcdef0123456789abcdef',
      }),
    DbError,
    'db.capability.unsupported',
  );
  assertThrows(
    () =>
      configureNetscriptBetterAuthOptions({
        space: {
          descriptor: { id: 'ns_auth', dialect: 'pglite', schema: {} },
          execute: <T>(work: (db: unknown) => Promise<T>) => work({}),
        },
        secret: 'test-secret-0123456789abcdef0123456789abcdef',
      }),
    DbError,
    'db.capability.unsupported',
  );
});

Deno.test('buildMssqlWhere escapes %, _, and [ LIKE metacharacters with ESCAPE clause (N4)', () => {
  const nsAuth = mssqlSchema('ns_auth');
  const authUsers = nsAuth.table('auth_users', {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    email: nvarchar('email', { length: 320 }).notNull(),
  });
  const where = buildMssqlWhere(
    authUsers as unknown as Record<string, unknown>,
    [{
      field: 'email',
      operator: 'contains',
      value: '50%_off[vip]\\x',
      connector: 'AND',
      mode: 'sensitive',
    }],
    (f) => f,
  );
  const compiled = new MsSqlDialect().sqlToQuery(where!);
  assertEquals(compiled.sql.includes("ESCAPE '\\'"), true);
  assertEquals(compiled.params, ['%50\\%\\_off\\[vip]\\\\x%']);
});
