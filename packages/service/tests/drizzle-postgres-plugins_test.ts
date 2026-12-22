/**
 * RFC 0019 W5 Acceptance Gate (`#2795`):
 *
 * 1. Staged publishable plugin exports (`publish.include` / `publish.exclude` honored)
 *    + cold external consumer `deno check` and `deno test` importing only public subpaths.
 * 2. Live PostgreSQL 18 vertical slice (active whenever `DRIZZLE_POSTGRES_URL` or
 *    `NETSCRIPT_TEST_POSTGRES_URL` is set; 0 skips when set):
 *    - Auth-disabled (`NETSCRIPT_AUTH_BACKEND=kv-oauth`): evaluates conditional
 *      `DatabaseSpaceContribution.when`, migrates `ns_sagas` / `ns_workers` / `ns_triggers`,
 *      and verifies `information_schema.schemata` has ZERO `ns_auth` schema.
 *    - Auth-enabled (`NETSCRIPT_AUTH_BACKEND=better-auth`): migrates all 4 plugin spaces
 *      plus an RLS-enabled tenant space `app_orders` with three-principal isolation.
 *    - Better Auth Drizzle adapter (`ns_auth`): real email sign-up, authoritative session
 *      lookup, and session revocation on `ns_auth.auth_*`.
 *    - Sagas (`ns_sagas`): atomic transition + correlation + `netscript_command_outbox`
 *      commit, optimistic version conflict rejection, replay deduplication, read-model
 *      projection, and native PG 18 `CHECK (attempt_count >= 0)` -> `DbError('db.constraint.check')`.
 *    - Workers & Triggers (`ns_workers`, `ns_triggers`): real PG 18 job/idempotency/event/DLQ
 *      ports plus W4 Realtime `(event.pk, lsn)` idempotent replay deduplication handlers.
 *    - `@netscript/service` + `@netscript/telemetry`: HTTP RPC (`x-netscript-rpc-protocol: orpc-v2`),
 *      HTTP OpenAPI, and in-process `createRouterClient` with automatic `dbExecutionContext`
 *      tenant RLS isolation, `/health` & `/health/ready` via `DbHealthPort.checkHealth()`,
 *      `ErrorHandlingPlugin` HTTP 409 mapping + zero SQL/sentinel leak on live `DbError`,
 *      and `StartedService.stop()` closing the database pool.
 */

import { assert, assertEquals, assertExists, assertFalse, assertRejects } from '@std/assert';
import { dirname, fromFileUrl, join } from '@std/path';
import { createRouterClient, os } from '@orpc/server';
import { z } from 'zod';
import { sql } from 'npm:drizzle-orm@1.0.0-rc.6';
import { pgSchema, primaryKey, text, uuid } from 'npm:drizzle-orm@1.0.0-rc.6/pg-core';
import { createPool } from 'npm:drizzle-orm@1.0.0-rc.6/postgres';
import { DbError } from '@netscript/database/contracts';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import {
  TENANT_ROLE_NAME,
  TENANT_SETTING_KEY,
  tenantColumn,
  tenantIsolation,
  verifyRlsPrincipals,
} from '@netscript/database-drizzle-postgres/rls';
import {
  createTestDatabase,
  provisionTestPrincipals,
} from '@netscript/database-drizzle-postgres/testing';
import { createBetterAuthBackend, createNetscriptBetterAuth } from '@netscript/auth-better-auth';
import { evaluateDatabaseSpaceCondition } from '@netscript/plugin';
import { createService, createServicePreset } from '../mod.ts';
import type { AuthenticatorPort, Principal } from '../src/auth/types.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';
import { authPlugin } from '../../../plugins/auth/src/public/mod.ts';
import { nsAuthSpace } from '../../../plugins/auth/database/postgres/mod.ts';
import { sagasPlugin } from '../../../plugins/sagas/src/public/mod.ts';
import {
  createDrizzlePostgresSagaProjection,
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '../../../plugins/sagas/database/postgres/mod.ts';
import { workersPlugin } from '../../../plugins/workers/src/public/mod.ts';
import {
  createDrizzlePostgresJobStorage,
  createDrizzlePostgresWorkerIdempotency,
  createRealtimeWorkerEnqueueHandler,
  nsWorkersSpace,
} from '../../../plugins/workers/database/postgres/mod.ts';
import { triggersPlugin } from '../../../plugins/triggers/src/public/mod.ts';
import {
  createDrizzlePostgresTriggerDlq,
  createDrizzlePostgresTriggerEventStore,
  createDrizzlePostgresTriggerIdempotency,
  createRealtimeTriggerHandler,
  nsTriggersSpace,
} from '../../../plugins/triggers/database/postgres/mod.ts';
import type {
  SagaCorrelationKey,
  SagaId,
  SagaInstanceId,
  SagaMessageId,
  SagaStateEnvelope,
  SagaTransitionRecord,
} from '@netscript/plugin-sagas-core/domain';
import type {
  TriggerEvent,
  TriggerEventId,
  TriggerId,
} from '@netscript/plugin-triggers-core/domain';
import workspaceConfig from '../../../deno.json' with { type: 'json' };

const REPO_ROOT = fromFileUrl(new URL('../../../', import.meta.url));
const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ||
  '';
const livePgEnabled = adminUrl.length > 0;

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  let out = '^';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === '*' && normalized[i + 1] === '*') {
      if (normalized[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  out += '$';
  return new RegExp(out);
}

async function collectFiles(rootDir: string, relBase = ''): Promise<string[]> {
  const results: string[] = [];
  for await (const entry of Deno.readDir(rootDir)) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const full = join(rootDir, entry.name);
    if (entry.isDirectory) {
      results.push(...await collectFiles(full, rel));
    } else if (entry.isFile) {
      results.push(rel);
    }
  }
  return results;
}

async function stagePublishablePackage(
  sourceDir: string,
  targetDir: string,
  catalog: Readonly<Record<string, string>>,
): Promise<string[]> {
  const manifest = JSON.parse(await Deno.readTextFile(join(sourceDir, 'deno.json'))) as {
    imports?: Record<string, string>;
    publish?: { include?: string[]; exclude?: string[] };
  };
  const includes = (manifest.publish?.include ?? ['**/*.ts', 'deno.json']).map(globToRegExp);
  const excludes = (manifest.publish?.exclude ?? []).map((p) =>
    globToRegExp(p.endsWith('/') ? `${p}**` : p)
  );
  const allFiles = await collectFiles(sourceDir);
  const staged: string[] = [];
  for (const rel of allFiles) {
    const included = includes.some((re) => re.test(rel));
    const excluded = excludes.some((re) => re.test(rel));
    if (!included || excluded) continue;
    const dest = join(targetDir, rel);
    await Deno.mkdir(dirname(dest), { recursive: true });
    if (rel === 'deno.json' && manifest.imports) {
      // Materialize workspace `catalog:` entries just as `deno task publish:dry-run` does for JSR.
      const materializedImports: Record<string, string> = {};
      for (const [specifier, target] of Object.entries(manifest.imports)) {
        if (target === 'catalog:') {
          const version = catalog[specifier];
          if (!version) throw new Error(`Missing catalog version for ${specifier}`);
          materializedImports[specifier] = `npm:${specifier}@${version}`;
        } else {
          materializedImports[specifier] = target;
        }
      }
      await Deno.writeTextFile(
        dest,
        JSON.stringify({ ...manifest, imports: materializedImports }, null, 2),
      );
    } else {
      await Deno.copyFile(join(sourceDir, rel), dest);
    }
    staged.push(rel);
  }
  return staged;
}

Deno.test('W5 staged publishable plugin exports pass cold external consumer deno check and deno test', async () => {
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-w5-consumer-' });
  try {
    const catalog = workspaceConfig.catalog as Record<string, string>;
    const stagedRoot = join(tempDir, 'staged');
    const stagedPackages = [
      'packages/database',
      'packages/database-drizzle',
      'packages/database-drizzle-postgres',
      'packages/plugin-sagas-core',
      'packages/plugin-workers-core',
      'packages/plugin-triggers-core',
      'packages/kv',
      'packages/telemetry',
      'packages/config',
      'packages/contracts',
      'packages/logger',
      'packages/cron',
      'packages/plugin-streams-core',
      'packages/plugin-auth-core',
      'packages/plugin',
      'packages/service',
      'packages/queue',
    ] as const;
    for (const pkg of stagedPackages) {
      await stagePublishablePackage(
        join(REPO_ROOT, pkg),
        join(stagedRoot, pkg),
        catalog,
      );
    }

    const plugins = ['auth', 'sagas', 'workers', 'triggers'] as const;
    for (const plugin of plugins) {
      const stagedFiles = await stagePublishablePackage(
        join(REPO_ROOT, 'plugins', plugin),
        join(stagedRoot, 'plugins', plugin),
        catalog,
      );
      assert(
        stagedFiles.includes('database/postgres/mod.ts'),
        `plugins/${plugin}/deno.json publish.include must include database/postgres/mod.ts`,
      );
      assert(
        stagedFiles.includes('database/postgres/space.generated.ts'),
        `plugins/${plugin}/deno.json publish.include must include database/postgres/space.generated.ts`,
      );
      assertFalse(
        stagedFiles.some((f) => f.endsWith('_test.ts') || f.startsWith('tests/')),
        `plugins/${plugin} staged publish files must exclude tests`,
      );
    }

    const consumerDir = join(tempDir, 'consumer');
    await Deno.mkdir(consumerDir, { recursive: true });
    const consumerConfig = {
      compilerOptions: {
        strict: true,
        isolatedDeclarations: false,
      },
      imports: {
        '@std/assert': 'jsr:@std/assert@^1',
        'drizzle-orm': `npm:drizzle-orm@${catalog['drizzle-orm']}`,
        'drizzle-orm/': `npm:drizzle-orm@${catalog['drizzle-orm']}/`,
        'zod': `npm:zod@${catalog['zod']}`,
        '@opentelemetry/api': `npm:@opentelemetry/api@${catalog['@opentelemetry/api']}`,
        '@prisma/adapter-pg': `npm:@prisma/adapter-pg@${catalog['@prisma/adapter-pg']}`,
        '@prisma/instrumentation-contract': `npm:@prisma/instrumentation-contract@${
          catalog['@prisma/instrumentation-contract']
        }`,
        '@standard-schema/spec': 'jsr:@standard-schema/spec@1.1.0',
        '@netscript/database/commands': join(stagedRoot, 'packages/database/commands.ts'),
        '@netscript/database/contracts': join(stagedRoot, 'packages/database/src/contracts/mod.ts'),
        '@netscript/database/ports': join(stagedRoot, 'packages/database/ports/mod.ts'),
        '@netscript/database/runtime': join(stagedRoot, 'packages/database/src/runtime/mod.ts'),
        '@netscript/database-drizzle': join(stagedRoot, 'packages/database-drizzle/mod.ts'),
        '@netscript/database-drizzle/migrations': join(
          stagedRoot,
          'packages/database-drizzle/src/migrations/mod.ts',
        ),
        '@netscript/database-drizzle-postgres': join(
          stagedRoot,
          'packages/database-drizzle-postgres/mod.ts',
        ),
        '@netscript/plugin-sagas-core': join(stagedRoot, 'packages/plugin-sagas-core/mod.ts'),
        '@netscript/plugin-sagas-core/domain': join(
          stagedRoot,
          'packages/plugin-sagas-core/src/domain/mod.ts',
        ),
        '@netscript/plugin-sagas-core/ports': join(
          stagedRoot,
          'packages/plugin-sagas-core/src/ports/mod.ts',
        ),
        '@netscript/plugin-sagas-core/stores': join(
          stagedRoot,
          'packages/plugin-sagas-core/src/stores/mod.ts',
        ),
        '@netscript/plugin-workers-core/runtime': join(
          stagedRoot,
          'packages/plugin-workers-core/src/runtime/mod.ts',
        ),
        '@netscript/plugin-triggers-core/domain': join(
          stagedRoot,
          'packages/plugin-triggers-core/src/domain/mod.ts',
        ),
        '@netscript/plugin-triggers-core/ports': join(
          stagedRoot,
          'packages/plugin-triggers-core/src/ports/mod.ts',
        ),
        '@netscript/plugin-auth/database/postgres': join(
          stagedRoot,
          'plugins/auth/database/postgres/mod.ts',
        ),
        '@netscript/plugin-sagas/database/postgres': join(
          stagedRoot,
          'plugins/sagas/database/postgres/mod.ts',
        ),
        '@netscript/plugin-workers/database/postgres': join(
          stagedRoot,
          'plugins/workers/database/postgres/mod.ts',
        ),
        '@netscript/plugin-triggers/database/postgres': join(
          stagedRoot,
          'plugins/triggers/database/postgres/mod.ts',
        ),
      },
    };
    const configPath = join(consumerDir, 'deno.json');
    await Deno.writeTextFile(configPath, JSON.stringify(consumerConfig, null, 2));

    const testPath = join(consumerDir, 'consumer_test.ts');
    await Deno.writeTextFile(
      testPath,
      `
import { assertEquals } from '@std/assert';
import { AuthUserSchema, nsAuthSpace } from '@netscript/plugin-auth/database/postgres';
import {
  createDrizzlePostgresSagaProjection,
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '@netscript/plugin-sagas/database/postgres';
import {
  createDrizzlePostgresJobStorage,
  createDrizzlePostgresWorkerIdempotency,
  createRealtimeWorkerEnqueueHandler,
  nsWorkersSpace,
} from '@netscript/plugin-workers/database/postgres';
import {
  createDrizzlePostgresTriggerDlq,
  createDrizzlePostgresTriggerEventStore,
  createDrizzlePostgresTriggerIdempotency,
  createRealtimeTriggerHandler,
  nsTriggersSpace,
} from '@netscript/plugin-triggers/database/postgres';

Deno.test('cold external consumer imports all four staged W5 plugin PostgreSQL spaces cleanly', () => {
  assertEquals(nsAuthSpace.id, 'ns_auth');
  assertEquals(nsSagasSpace.id, 'ns_sagas');
  assertEquals(nsWorkersSpace.id, 'ns_workers');
  assertEquals(nsTriggersSpace.id, 'ns_triggers');
  assertEquals(typeof AuthUserSchema.parse, 'function');
  assertEquals(typeof createDrizzlePostgresSagaTransitionStore, 'function');
  assertEquals(typeof createDrizzlePostgresSagaProjection, 'function');
  assertEquals(typeof createDrizzlePostgresJobStorage, 'function');
  assertEquals(typeof createDrizzlePostgresWorkerIdempotency, 'function');
  assertEquals(typeof createRealtimeWorkerEnqueueHandler, 'function');
  assertEquals(typeof createDrizzlePostgresTriggerEventStore, 'function');
  assertEquals(typeof createDrizzlePostgresTriggerIdempotency, 'function');
  assertEquals(typeof createDrizzlePostgresTriggerDlq, 'function');
  assertEquals(typeof createRealtimeTriggerHandler, 'function');
});
`,
    );

    const check = await new Deno.Command(Deno.execPath(), {
      cwd: consumerDir,
      args: ['check', '--no-lock', '--config', configPath, testPath],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      check.code,
      0,
      `cold consumer deno check failed:\n${new TextDecoder().decode(check.stderr)}`,
    );

    const run = await new Deno.Command(Deno.execPath(), {
      cwd: consumerDir,
      args: ['test', '--no-lock', '--config', configPath, testPath],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      run.code,
      0,
      `cold consumer deno test failed:\n${new TextDecoder().decode(run.stdout)}\n${
        new TextDecoder().decode(run.stderr)
      }`,
    );
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

async function listSchemas(url: string): Promise<string[]> {
  const pool = createPool({ url, max: 1 });
  try {
    const conn = await pool.acquire();
    try {
      const res = await conn.query(
        `SELECT schema_name FROM information_schema.schemata ORDER BY schema_name`,
        [],
        { mode: 'object' },
      );
      return res.rows.map((r) => String(r.schema_name));
    } finally {
      pool.release(conn);
    }
  } finally {
    await pool.end();
  }
}

function staticBearerAuth(tokens: Record<string, Principal>): AuthenticatorPort {
  return {
    authenticate(req) {
      const auth = req.headers().get('authorization');
      const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
      const principal = token ? tokens[token] : undefined;
      return Promise.resolve(
        principal ? { ok: true, principal: { ...principal } } : { ok: false, reason: 'invalid' },
      );
    },
  };
}

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const SECRET_SENTINEL = 'W5_LIVE_PG_SECRET_TOKEN_8841';

const appOrdersNs = pgSchema('app_orders');
const appOrdersTable = appOrdersNs.table(
  'orders',
  {
    ...tenantColumn(),
    id: uuid('id').notNull(),
    code: text('code').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] }), tenantIsolation(t)],
);

const APP_ORDERS_INIT_SQL = [
  'CREATE SCHEMA IF NOT EXISTS "app_orders";',
  'CREATE TABLE IF NOT EXISTS "app_orders"."orders" (',
  '  "tenant_id" uuid NOT NULL,',
  '  "id" uuid NOT NULL,',
  '  "code" text NOT NULL,',
  '  CONSTRAINT "orders_tenant_id_id_pk" PRIMARY KEY ("tenant_id", "id")',
  ');',
].join('\n');

async function buildAppOrdersSpace() {
  return defineDbSpace('app_orders', {
    schema: { orders: appOrdersTable },
    rls: { enabled: true },
    migrations: [
      {
        id: '0001_init',
        sql: APP_ORDERS_INIT_SQL,
        digest: await migrationDigest(APP_ORDERS_INIT_SQL),
      },
    ],
  });
}

Deno.test({
  name: 'W5 live PG 18: auth-disabled conditional spaces exclude ns_auth from PostgreSQL',
  ignore: !livePgEnabled,
  async fn() {
    const testDb = await createTestDatabase({ adminUrl });
    try {
      const allContributions = [
        ...(authPlugin.contributions.databaseSpaces ?? []),
        ...(sagasPlugin.contributions.databaseSpaces ?? []),
        ...(workersPlugin.contributions.databaseSpaces ?? []),
        ...(triggersPlugin.contributions.databaseSpaces ?? []),
      ];
      const activeIds = new Set(
        allContributions
          .filter((c) => evaluateDatabaseSpaceCondition(c, { NETSCRIPT_AUTH_BACKEND: 'kv-oauth' }))
          .map((c) => c.id),
      );
      assertEquals(activeIds.has('ns_auth'), false);
      assertEquals(activeIds.has('ns_sagas'), true);
      assertEquals(activeIds.has('ns_workers'), true);
      assertEquals(activeIds.has('ns_triggers'), true);

      const spaceById = new Map<string, typeof nsAuthSpace>([
        ['ns_auth', nsAuthSpace],
        ['ns_sagas', nsSagasSpace],
        ['ns_workers', nsWorkersSpace],
        ['ns_triggers', nsTriggersSpace],
      ]);
      const selectedSpaces = [...activeIds].map((id) => spaceById.get(id)!);
      const migrator = createPostgresMigrationPort({
        target: 'main',
        connection: testDb.url,
        spaces: selectedSpaces,
      });
      try {
        const plan = await migrator.plan('main');
        assertEquals(plan.migrations.length, 3);
        const applied = await migrator.apply(plan);
        assertEquals(applied.applied.length, 3);
      } finally {
        await migrator[Symbol.asyncDispose]();
      }

      const schemas = await listSchemas(testDb.url);
      assert(schemas.includes('ns_sagas'));
      assert(schemas.includes('ns_workers'));
      assert(schemas.includes('ns_triggers'));
      assertFalse(
        schemas.includes('ns_auth'),
        'ns_auth must not be created when auth backend is not better-auth',
      );
    } finally {
      await testDb.drop();
    }
  },
});

Deno.test({
  name:
    'W5 live PG 18: full 4-plugin vertical slice (Better Auth, Sagas, Workers, Triggers, Service RLS + ErrorHandling)',
  ignore: !livePgEnabled,
  async fn() {
    const testDb = await createTestDatabase({ adminUrl });
    let principals: Awaited<ReturnType<typeof provisionTestPrincipals>> | undefined;
    try {
      const appOrdersSpace = await buildAppOrdersSpace();
      const allSpaces = [
        nsAuthSpace,
        nsSagasSpace,
        nsWorkersSpace,
        nsTriggersSpace,
        appOrdersSpace,
      ];
      const migrator = createPostgresMigrationPort({
        target: 'main',
        connection: testDb.url,
        spaces: allSpaces,
      });
      try {
        const plan = await migrator.plan('main');
        assertEquals(plan.migrations.length, 5);
        await migrator.apply(plan);
      } finally {
        await migrator[Symbol.asyncDispose]();
      }

      principals = await provisionTestPrincipals({
        adminUrl: testDb.url,
        prefix: 'ns_w5',
        schemas: ['app_orders'],
        rlsTables: [{ schema: 'app_orders', table: 'orders' }],
        tableGrants: [
          {
            schema: 'app_orders',
            table: 'orders',
            privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
          },
        ],
      });

      const verifyPool = createPool({ url: testDb.url, max: 1 });
      try {
        const verifyConn = await verifyPool.acquire();
        try {
          await verifyConn.query(`
            CREATE POLICY "orders_tenant_isolation"
              ON "app_orders"."orders"
              FOR ALL
              TO "${TENANT_ROLE_NAME}"
              USING ("tenant_id" = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)
              WITH CHECK ("tenant_id" = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)
          `);
          const rlsReport = await verifyRlsPrincipals(
            {
              query: <Row = Record<string, unknown>>(
                s: string,
                p: readonly unknown[] = [],
              ) =>
                verifyConn.query(s, p, { mode: 'object' }).then((r) => ({
                  rows: r.rows as unknown as readonly Row[],
                })),
            },
            {
              target: 'main',
              tenantRuntimeRole: principals.tenantRuntimeRole,
              tenantRole: TENANT_ROLE_NAME,
              rlsTables: [{ schema: 'app_orders', table: 'orders' }],
            },
          );
          assertEquals(rlsReport.ok, true, JSON.stringify(rlsReport.violations));
        } finally {
          verifyPool.release(verifyConn);
        }
      } finally {
        await verifyPool.end();
      }

      // ── 1. Service DB handle for plugin spaces ──
      const pluginDb = await defineDatabase({
        targets: {
          main: postgres({ connection: testDb.url, max: 4 }),
        },
        spaces: {
          main: [nsAuthSpace, nsSagasSpace, nsWorkersSpace, nsTriggersSpace],
        },
      }).connect();

      try {
        // 1A. Better Auth Drizzle lifecycle on ns_auth.auth_*
        const authSecret = 'w5-better-auth-test-secret-0123456789abcdef';
        const auth = createNetscriptBetterAuth({
          space: pluginDb.spaces.ns_auth,
          secret: authSecret,
          baseURL: 'http://127.0.0.1:3000',
          betterAuthOptions: {
            emailAndPassword: { enabled: true },
          },
        });
        const authBackend = createBetterAuthBackend({
          auth,
          sessionTokenSecret: authSecret,
        });

        const signUpResp = await auth.handler(
          new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: 'ada@netscript.dev',
              password: 'StrongPassword!2026',
              name: 'Ada Lovelace',
            }),
          }),
        );
        assertEquals(
          signUpResp.status,
          200,
          `Better Auth sign-up failed: ${await signUpResp.clone().text()}`,
        );
        const setCookie = signUpResp.headers.get('set-cookie');
        assertExists(setCookie, 'Better Auth sign-up must issue a session cookie');
        const cookiePair = setCookie.split(';')[0]!;
        const [cookieName, ...cookieValParts] = cookiePair.split('=');
        const cookieVal = cookieValParts.join('=');
        const authHeaders = new Headers({ cookie: cookiePair });
        const authReq = {
          header: (name: string) => authHeaders.get(name) ?? undefined,
          headers: () => authHeaders,
          cookie: (name: string) => (name === cookieName ? cookieVal : undefined),
          method: 'GET',
          path: '/api/orders',
        };

        const session = await authBackend.sessions.getSession({ request: authReq });
        assertExists(session, 'Better Auth session lookup must find the signed-up user');
        assertEquals(session.subject.length > 0, true);

        const authnResult = await authBackend.authenticate(authReq);
        assertEquals(authnResult.ok, true);

        const revoked = await authBackend.sessions.revokeSubjectSessions({
          subject: session.subject,
          request: authReq,
        });
        assertEquals(revoked.subject, session.subject);
        const afterRevoke = await authBackend.sessions.getSession({ request: authReq });
        assertEquals(afterRevoke, undefined);

        // 1B. Sagas atomic transition + correlation + outbox + optimistic version + replay + CHECK
        const sagaStore = createDrizzlePostgresSagaTransitionStore(pluginDb);
        const sagaProjection = createDrizzlePostgresSagaProjection(pluginDb.spaces.ns_sagas);

        const sagaId = 'checkout' as SagaId;
        const instanceId = 'checkout:w5-1' as SagaInstanceId;
        const correlationKey = 'order:w5-1' as SagaCorrelationKey;
        const t0 = new Date('2026-12-22T00:00:00.000Z');
        const baseEnvelope: SagaStateEnvelope<{ readonly amount: number }> = {
          metadata: {
            instanceId,
            sagaId: 'checkout',
            version: 1,
            status: 'running',
            durability: 't1',
            createdAt: t0,
            updatedAt: t0,
          },
          state: { amount: 4200 },
        };
        const firstTransition: SagaTransitionRecord<{ readonly amount: number }> = {
          version: 1,
          transition: {
            from: { amount: 0 },
            to: { amount: 4200 },
            status: 'running',
            message: {
              id: 'evt-w5-1' as SagaMessageId,
              type: 'order.created',
              correlationKey,
              payload: { amount: 4200 },
              occurredAt: t0,
            },
            occurredAt: t0,
          },
        };
        const firstCommit = await sagaStore.commitTransition({
          envelope: baseEnvelope,
          correlation: { sagaId, correlationKey, instanceId },
          record: firstTransition,
          expectedVersion: 0,
          appliedKeyHash: 'apply-hash-evt-w5-1',
          commands: [
            {
              id: 'cmd-w5-1',
              executionId: 'exec-w5-1',
              commandName: 'inventory.reserve',
              commandVersion: 1,
              destination: 'inventory',
              topic: 'commands',
              payloadJson: JSON.stringify({ orderId: 'w5-1' }),
              dedupeKey: 'idem-cmd-w5-1',
              correlationId: 'order:w5-1',
              availableAt: t0,
            },
          ],
        });
        assertEquals(firstCommit.committed, true);
        assertEquals((await sagaStore.load(instanceId))?.metadata.version, 1);
        assertEquals(await sagaStore.findByCorrelation(sagaId, correlationKey), instanceId);

        // Replay with same appliedKeyHash deduplicates cleanly
        const replayCommit = await sagaStore.commitTransition({
          envelope: {
            ...baseEnvelope,
            metadata: { ...baseEnvelope.metadata, version: 2 },
          },
          correlation: { sagaId, correlationKey, instanceId },
          record: { ...firstTransition, version: 2 },
          expectedVersion: 1,
          appliedKeyHash: 'apply-hash-evt-w5-1',
          commands: [],
        });
        assertEquals(replayCommit.committed, false);
        assertEquals((await sagaStore.transitions(instanceId)).length, 1);

        // Stale optimistic version fails without mutating state (atomic rollback)
        await assertRejects(
          () =>
            sagaStore.commitTransition({
              envelope: {
                ...baseEnvelope,
                metadata: { ...baseEnvelope.metadata, version: 2 },
                state: { amount: 9999 },
              },
              correlation: { sagaId, correlationKey, instanceId },
              record: {
                version: 2,
                transition: {
                  ...firstTransition.transition,
                  to: { amount: 9999 },
                  message: {
                    ...firstTransition.transition.message,
                    id: 'evt-w5-2' as SagaMessageId,
                  },
                },
              },
              expectedVersion: 0,
              commands: [],
            }),
          Error,
          'Atomic saga version mismatch',
        );
        assertEquals((await sagaStore.load(instanceId))?.state, { amount: 4200 });

        // Projection write + read
        await sagaProjection.upsert({
          sagaId: 'checkout',
          instanceId: 'checkout:w5-1',
          correlationKey: 'order:w5-1',
          envelope: baseEnvelope,
          transition: firstTransition,
        });
        const projected = await sagaProjection.findById('checkout', 'checkout:w5-1');
        assertEquals(projected?.status, 'running');
        assertEquals((await sagaProjection.list({ sagaName: 'checkout' })).length, 1);

        // Native PG 18 CHECK constraint rejects negative attempt_count as DbError('db.constraint.check')
        const checkErr = await assertRejects(
          () =>
            pluginDb.spaces.ns_sagas.execute((d) =>
              d.execute(sql`
                INSERT INTO "ns_sagas"."netscript_command_outbox"
                  (id, execution_id, command_name, command_version, destination, topic,
                   payload_json, dedupe_key, correlation_id, available_at, attempt_count)
                VALUES ('bad-1', 'exec-bad', 'test.cmd', 1, 'dest', 'commands',
                        '{}', 'bad-dedupe-1', 'corr-1', NOW(), -1)
              `)
            ),
          DbError,
        );
        assertEquals(checkErr.code, 'db.constraint.check');

        // 1C. Workers storage + idempotency + W4 Realtime (pk, lsn) deduplication
        const jobStorage = createDrizzlePostgresJobStorage(pluginDb.spaces.ns_workers);
        const workerIdem = createDrizzlePostgresWorkerIdempotency(pluginDb.spaces.ns_workers);

        await jobStorage.saveJob({
          id: 'job-invoice',
          name: 'Invoice Sync',
          topic: 'billing',
          source: 'database',
          executionType: 'deno',
          timezone: 'UTC',
          timeout: 60_000,
          maxRetries: 3,
          retryDelay: 1_000,
          priority: 50,
          maxConcurrency: 2,
          persist: true,
          enabled: true,
          tags: ['billing', 'pg18'],
        });
        const foundJob = await jobStorage.findJob('job-invoice');
        assertEquals(foundJob?.name, 'Invoice Sync');
        assertEquals((await jobStorage.listJobs('billing')).length, 1);

        let enqueuedCount = 0;
        const workerRealtime = createRealtimeWorkerEnqueueHandler({
          idempotency: workerIdem,
          jobId: 'job-invoice',
          enqueue: () => {
            enqueuedCount += 1;
            return Promise.resolve();
          },
        });
        const wFirst = await workerRealtime({ op: 'insert', pk: 'order:42' }, '0/16B3748');
        const wReplay = await workerRealtime({ op: 'insert', pk: 'order:42' }, '0/16B3748');
        assertEquals(wFirst.enqueued, true);
        assertEquals(wFirst.deduplicated, false);
        assertEquals(wReplay.enqueued, false);
        assertEquals(wReplay.deduplicated, true);
        assertEquals(enqueuedCount, 1);

        // 1D. Triggers event store + idempotency + DLQ + W4 Realtime (pk, lsn) deduplication
        const triggerEvents = createDrizzlePostgresTriggerEventStore(pluginDb.spaces.ns_triggers);
        const triggerIdem = createDrizzlePostgresTriggerIdempotency(pluginDb.spaces.ns_triggers);
        const triggerDlq = createDrizzlePostgresTriggerDlq(pluginDb.spaces.ns_triggers);

        let dispatchedCount = 0;
        const triggerRealtime = createRealtimeTriggerHandler({
          idempotency: triggerIdem,
          eventStore: triggerEvents,
          triggerId: 'trg-order-insert',
          dispatch: () => {
            dispatchedCount += 1;
            return Promise.resolve();
          },
        });
        const tFirst = await triggerRealtime({ op: 'insert', pk: 'order:42' }, '0/16B3748');
        const tReplay = await triggerRealtime({ op: 'insert', pk: 'order:42' }, '0/16B3748');
        assertEquals(tFirst.dispatched, true);
        assertEquals(tReplay.dispatched, false);
        assertEquals(tReplay.deduplicated, true);
        assertEquals(dispatchedCount, 1);

        const dlqEvent: TriggerEvent = {
          id: 'evt-dlq-1' as TriggerEventId,
          triggerId: 'trg-order-insert' as TriggerId,
          kind: 'manual',
          status: 'dlq',
          payload: { payload: { orderId: 42 }, firedAt: '2026-12-22T00:00:00.000Z' },
          attempt: 3,
          detectedAt: '2026-12-22T00:00:00.000Z',
          updatedAt: '2026-12-22T00:00:00.000Z',
        };
        await triggerDlq.enqueue({
          id: dlqEvent.id,
          triggerId: dlqEvent.triggerId,
          event: dlqEvent,
          reason: 'downstream unavailable',
          failedAt: '2026-12-22T00:00:00.000Z',
          attempts: 3,
        });
        assertEquals((await triggerDlq.list()).length, 1);
      } finally {
        await pluginDb.close();
      }

      // ── 2. @netscript/service + @netscript/telemetry vertical slice with live PG 18 RLS ──
      let dbClosed = false;
      const tenantDbRaw = await defineDatabase({
        targets: {
          main: postgres({
            connection: principals.tenantRuntimeUrl,
            max: 4,
            tenantRole: TENANT_ROLE_NAME,
          }),
        },
        spaces: {
          main: [appOrdersSpace],
        },
      }).connect();

      const tenantDb = {
        ...tenantDbRaw,
        async close(): Promise<void> {
          dbClosed = true;
          await tenantDbRaw.close();
        },
      };

      const orderInput = z.object({ id: z.string().uuid(), code: z.string() });
      const router = {
        orders: {
          create: os
            .input(orderInput)
            .handler(async ({ input }) => {
              await tenantDb.spaces.app_orders.execute(async (d) => {
                await d.execute(sql`
                  INSERT INTO "app_orders"."orders" ("tenant_id", "id", "code")
                  VALUES (
                    pg_catalog.current_setting(${TENANT_SETTING_KEY}, true)::uuid,
                    ${input.id}::uuid,
                    ${input.code}
                  )
                `);
              });
              return { ok: true, id: input.id };
            }),
          list: os.handler(async () => {
            const rows = await tenantDb.spaces.app_orders.execute((d) =>
              d.select({
                id: appOrdersTable.id,
                code: appOrdersTable.code,
              }).from(appOrdersTable).orderBy(appOrdersTable.code)
            );
            return { orders: rows };
          }),
        },
      };

      const auth = staticBearerAuth({
        'tok-a': {
          subject: 'user-a',
          scheme: 'bearer',
          scopes: ['orders:rw'],
          roles: ['member'],
          claims: { tenantId: TENANT_A },
        },
        'tok-b': {
          subject: 'user-b',
          scheme: 'bearer',
          scopes: ['orders:rw'],
          roles: ['member'],
          claims: { tenantId: TENANT_B },
        },
      });

      const app = createService(router, { name: 'w5-orders-service' })
        .withDatabase(tenantDb)
        .withAuthn({ authenticator: auth })
        .withDbExecutionContext((principal) => ({
          tenantId: String(principal.claims.tenantId),
          actorId: principal.subject,
        }))
        .withRPC()
        .withOpenAPI()
        .withHealth();

      // Also verify createServicePreset wires dbExecutionContext cleanly
      const preset = createServicePreset(router, {
        name: 'w5-preset-check',
        db: tenantDb,
        auth: { authn: { authenticator: auth } },
        dbExecutionContext: (principal) => ({
          tenantId: String(principal.claims.tenantId),
          actorId: principal.subject,
        }),
      });
      assertExists(preset);

      const started = await app.start();

      try {
        // Health and readiness probes execute DbHealthPort.checkHealth()
        const healthResp = await started.app.request('/health');
        assertEquals(healthResp.status, 200);
        const readyResp = await started.app.request('/health/ready');
        assertEquals(readyResp.status, 200);
        assertEquals(await readyResp.json(), { ready: true });

        const orderAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const orderBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

        // Surface 1: HTTP RPC (oRPC v2) as Tenant A
        const rpcCreate = await started.app.request('/api/rpc/orders/create', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-netscript-rpc-protocol': 'orpc-v2',
            authorization: 'Bearer tok-a',
          },
          body: JSON.stringify({ json: { id: orderAId, code: 'A-1' } }),
        });
        assertEquals(rpcCreate.status, 200, await rpcCreate.clone().text());

        // Surface 2: HTTP OpenAPI as Tenant B
        const apiCreate = await started.app.request('/api/orders/create', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer tok-b',
          },
          body: JSON.stringify({ id: orderBId, code: 'B-1' }),
        });
        assertEquals(apiCreate.status, 200, await apiCreate.clone().text());

        // Tenant A sees ONLY Tenant A rows via HTTP OpenAPI
        const listAResp = await started.app.request('/api/orders/list', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer tok-a',
          },
          body: JSON.stringify({}),
        });
        assertEquals(listAResp.status, 200, await listAResp.clone().text());
        const listA = (await listAResp.json()) as { orders: { id: string; code: string }[] };
        assertEquals(listA.orders, [{ id: orderAId, code: 'A-1' }]);

        // Tenant B sees ONLY Tenant B rows via HTTP RPC
        const listBResp = await started.app.request('/api/rpc/orders/list', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-netscript-rpc-protocol': 'orpc-v2',
            authorization: 'Bearer tok-b',
          },
          body: JSON.stringify({ json: {} }),
        });
        assertEquals(listBResp.status, 200, await listBResp.clone().text());
        const listBPayload = (await listBResp.json()) as {
          json: { orders: { id: string; code: string }[] };
        };
        assertEquals(listBPayload.json.orders, [{ id: orderBId, code: 'B-1' }]);

        // Surface 3: In-process createRouterClient as Tenant A
        const internals = getStartedServiceInternals(started);
        assertExists(internals);
        const clientA = createRouterClient(internals.wrappedRouter as typeof router, {
          context: {
            headers: new Headers({ authorization: 'Bearer tok-a' }),
            requestId: 'inproc-req-a',
          },
        });
        const inProcA = await clientA.orders.list();
        assertEquals(inProcA.orders, [{ id: orderAId, code: 'A-1' }]);

        // Live PG 18 unique violation -> ErrorHandlingPlugin HTTP 409 + zero SQL/sentinel leak
        const dupResp = await started.app.request('/api/orders/create', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer tok-a',
          },
          body: JSON.stringify({ id: orderAId, code: SECRET_SENTINEL }),
        });
        assertEquals(dupResp.status, 409);
        const dupText = await dupResp.text();
        assert(
          dupText.includes('db.constraint.unique'),
          `Expected db.constraint.unique in: ${dupText}`,
        );
        assertFalse(
          dupText.includes(SECRET_SENTINEL),
          `Leaked secret sentinel in 409 body: ${dupText}`,
        );
        assertFalse(
          dupText.includes('DETAIL:'),
          `Leaked PostgreSQL DETAIL in 409 body: ${dupText}`,
        );
        assertFalse(
          dupText.includes('postgresql://'),
          `Leaked connection URI in 409 body: ${dupText}`,
        );
        assertFalse(
          dupText.includes('app_orders'),
          `Leaked schema name in 409 body: ${dupText}`,
        );
      } finally {
        await started.stop();
      }

      assertEquals(dbClosed, true, 'StartedService.stop() must invoke db.close()');
    } finally {
      if (principals) await principals.cleanup();
      await testDb.drop();
    }
  },
});
