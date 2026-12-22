/**
 * Live cross-dialect Better Auth conformance suite.
 *
 * Proves real Better Auth sign-up, authoritative session lookup, and subject-wide
 * revocation across SQLite (always runs, zero FFI), Turso Local (always runs),
 * MySQL 8.4 (`NETSCRIPT_TEST_MYSQL_URL`), SQL Server 2022 (`NETSCRIPT_TEST_MSSQL_URL`),
 * and PostgreSQL 18 (`NETSCRIPT_TEST_POSTGRES_URL`).
 */

import { assert, assertEquals } from '@std/assert';
import { createTestMssqlDatabase } from '@netscript/database-drizzle-mssql/testing';
import { createTestMysqlDatabase } from '@netscript/database-drizzle-mysql/testing';
import {
  defineAppDatabase as definePgAppDatabase,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { createTestTursoDatabase } from '@netscript/database-drizzle-turso/testing';
import { nsAuthSpace as mssqlAuthSpace } from '../../../plugins/auth/database/mssql/mod.ts';
import { nsAuthSpace as mysqlAuthSpace } from '../../../plugins/auth/database/mysql/mod.ts';
import { nsAuthSpace as pgAuthSpace } from '../../../plugins/auth/database/postgres/mod.ts';
import {
  nsAuthSpace as sqliteAuthSpace,
  nsAuthTursoSpace as tursoAuthSpace,
} from '../../../plugins/auth/database/sqlite/mod.ts';
import { createBetterAuthBackend, createNetscriptBetterAuth } from '../mod.ts';
import type { BetterAuthSpaceHandleLike } from '../src/drizzle-bridge.ts';

const SECRET = 'netscript-w7-cross-dialect-auth-secret-0123456789abcdef';

async function verifyBetterAuthRoundTrip(
  label: string,
  space: BetterAuthSpaceHandleLike,
): Promise<void> {
  const auth = createNetscriptBetterAuth({
    space,
    transaction: true,
    baseURL: 'http://localhost:8787',
    secret: SECRET,
    advanced: { disableCSRFCheck: true },
    betterAuthOptions: {
      emailAndPassword: { enabled: true },
    },
  });
  const backend = createBetterAuthBackend({ auth, sessionTokenSecret: SECRET });

  const email = `ada-${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const signUpRes = await auth.handler(
    new Request('http://localhost:8787/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Ada Lovelace',
        email,
        password: 'SuperSecurePassword!2026',
      }),
    }),
  );
  const bodyText = await signUpRes.text();
  assertEquals(signUpRes.status, 200, `[${label}] sign-up failed: ${bodyText}`);
  const setCookie = signUpRes.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0] ?? '';
  assert(
    cookiePair.includes('better-auth.session_token='),
    `[${label}] missing session cookie in: ${setCookie}`,
  );

  const authHeaders = new Headers({ cookie: cookiePair });
  const req = {
    method: 'GET',
    path: '/api/auth/get-session',
    headers: () => authHeaders,
    header: (name: string) => authHeaders.get(name) ?? undefined,
    cookie: (name: string) => {
      const prefix = `${name}=`;
      return cookiePair.startsWith(prefix) ? cookiePair.slice(prefix.length) : undefined;
    },
  };
  const lookup = await backend.sessions.getSession({ request: req });
  assert(lookup !== undefined, `[${label}] expected active session after sign-up`);
  assertEquals(lookup.state, 'active');

  const authn = await backend.authenticate(req);
  assertEquals(authn.ok, true, `[${label}] expected authenticate ok`);
  if (authn.ok) {
    assertEquals(authn.principal.subject, lookup.subject);
  }

  await backend.sessions.revokeSubjectSessions({ subject: lookup.subject, request: req });
  const afterRevoke = await backend.sessions.getSession({ request: req });
  assertEquals(afterRevoke, undefined, `[${label}] session must be invalidated after revoke`);
}

Deno.test('Better Auth round-trip succeeds live on SQLite (node:sqlite)', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteAuthSpace] });
  await verifyBetterAuthRoundTrip(
    'sqlite',
    testDb.db.spaces.ns_auth as unknown as BetterAuthSpaceHandleLike,
  );
});

Deno.test('Better Auth round-trip succeeds live on Turso Local', async () => {
  await using testDb = await createTestTursoDatabase({ spaces: [tursoAuthSpace] });
  await verifyBetterAuthRoundTrip(
    'turso',
    testDb.db.spaces.ns_auth as unknown as BetterAuthSpaceHandleLike,
  );
});

Deno.test({
  name: 'Better Auth round-trip succeeds live on MySQL 8.4',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MYSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMysqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MYSQL_URL')!,
      spaces: [mysqlAuthSpace],
    });
    await verifyBetterAuthRoundTrip(
      'mysql',
      testDb.db.spaces.ns_auth as unknown as BetterAuthSpaceHandleLike,
    );
  },
});

Deno.test({
  name: 'Better Auth round-trip succeeds live on SQL Server 2022 (custom Drizzle QB adapter)',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MSSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMssqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MSSQL_URL')!,
      spaces: [mssqlAuthSpace],
    });
    await verifyBetterAuthRoundTrip(
      'mssql',
      testDb.db.spaces.ns_auth as unknown as BetterAuthSpaceHandleLike,
    );
  },
});

Deno.test({
  name: 'Better Auth round-trip succeeds live on PostgreSQL 18',
  ignore: !Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestDatabase({
      adminUrl: Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')!,
      prefix: 'ba_pg_test',
    });
    await using mig = createPostgresMigrationPort({
      target: 'main',
      connection: testDb.url,
      spaces: [pgAuthSpace],
    });
    const plan = await mig.plan('main');
    await mig.apply(plan, { expectedDigest: plan.digest });
    await using db = await definePgAppDatabase({
      target: postgres({ connection: testDb.url }),
      space: pgAuthSpace,
    }).connect();
    await verifyBetterAuthRoundTrip(
      'postgres',
      db.spaces.ns_auth as unknown as BetterAuthSpaceHandleLike,
    );
  },
});
