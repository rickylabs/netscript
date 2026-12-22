import { assertEquals, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { pgSchema, varchar } from 'drizzle-orm/pg-core';
import {
  betterAuthProvider,
  createNetscriptBetterAuth,
  toBetterAuthDrizzleConfig,
} from '../mod.ts';
import { configureNetscriptBetterAuthOptions } from '../src/better-auth.ts';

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
