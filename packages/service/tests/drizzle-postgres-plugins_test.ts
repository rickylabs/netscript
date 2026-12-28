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
import { call, createRouterClient, os } from '@orpc/server';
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
import {
  createBetterAuthBackend,
  createNetscriptBetterAuth,
  toBetterAuthDrizzleConfig,
} from '@netscript/auth-better-auth';
import { MemoryKvAdapter } from '@netscript/kv';
import { evaluateDatabaseSpaceCondition } from '@netscript/plugin';
import { createService, createServicePreset } from '../mod.ts';
import type { AuthenticatorPort, Principal } from '../src/auth/types.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';
import { authPlugin } from '../../../plugins/auth/src/public/mod.ts';
import { nsAuthSchema, nsAuthSpace } from '../../../plugins/auth/database/postgres/mod.ts';
import { sagasPlugin } from '../../../plugins/sagas/src/public/mod.ts';
import {
  createDrizzlePostgresSagaProjection,
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '../../../plugins/sagas/database/postgres/mod.ts';
import { resolveSagaInstanceQuery } from '../../../plugins/sagas/services/src/instance-query.ts';
import { sagasV1 } from '../../../plugins/sagas/services/src/routers/v1-handlers.ts';
import { workersPlugin } from '../../../plugins/workers/src/public/mod.ts';
import {
  createDrizzlePostgresJobStorage,
  createDrizzlePostgresWorkerIdempotency,
  createRealtimeWorkerEnqueueHandler,
  nsWorkersSpace,
} from '../../../plugins/workers/database/postgres/mod.ts';
import { KvWorkerIdempotencyStore } from '../../plugin-workers-core/src/stores/kv-worker-idempotency-store.ts';
import type { WorkerIdempotencyPort } from '@netscript/plugin-workers-core/runtime';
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
        '@standard-schema/spec': 'jsr:@standard-schema/spec@1.1.0',
        '@netscript/database/commands': join(stagedRoot, 'packages/database/commands.ts'),
        '@netscript/database/contracts': join(stagedRoot, 'packages/database/src/contracts/mod.ts'),
        '@netscript/database/ports': join(stagedRoot, 'packages/database/ports/mod.ts'),
        '@netscript/database/runtime': join(stagedRoot, 'packages/database/src/runtime/mod.ts'),
        '@netscript/kv': join(stagedRoot, 'packages/kv/mod.ts'),
        '@netscript/logger': join(stagedRoot, 'packages/logger/mod.ts'),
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

Deno.test('W5 standalone deno doc --lint passes with 0 errors on all 4 plugin database/postgres entrypoints', async () => {
  for (const plugin of ['auth', 'sagas', 'workers', 'triggers'] as const) {
    const entrypoint = join(REPO_ROOT, 'plugins', plugin, 'database', 'postgres', 'mod.ts');
    const out = await new Deno.Command(Deno.execPath(), {
      cwd: REPO_ROOT,
      args: ['doc', '--lint', entrypoint],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      out.code,
      0,
      `standalone deno doc --lint failed for plugins/${plugin}/database/postgres/mod.ts:\n${
        new TextDecoder().decode(out.stderr)
      }`,
    );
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

/** Every migration that the spaces ship, as `<space>.<migration>`. */
function migrationIds(
  spaces: readonly {
    readonly id: string;
    readonly migrations: readonly { readonly id: string }[];
  }[],
): string[] {
  return spaces.flatMap((space) => space.migrations.map((step) => `${space.id}.${step.id}`)).sort();
}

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
        assertEquals(plan.migrations.map((step) => step.id).sort(), migrationIds(selectedSpaces));
        const applied = await migrator.apply(plan);
        assertEquals(applied.applied.length, plan.migrations.length);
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
        assertEquals(plan.migrations.map((step) => step.id).sort(), migrationIds(allSpaces));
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
        const firstAppliedHash = 'a'.repeat(64);
        const firstCommit = await sagaStore.commitTransition({
          envelope: baseEnvelope,
          correlation: { sagaId, correlationKey, instanceId },
          record: firstTransition,
          expectedVersion: 0,
          appliedKeyHash: firstAppliedHash,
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

        // N1: snapshotTransitionCommit rejects invalid commit requests before touching PostgreSQL
        await assertRejects(
          () =>
            sagaStore.commitTransition({
              envelope: {
                ...baseEnvelope,
                metadata: { ...baseEnvelope.metadata, version: 7 },
              },
              correlation: { sagaId, correlationKey, instanceId },
              record: { ...firstTransition, version: 7 },
              expectedVersion: 0,
              commands: [],
            }),
          TypeError,
        );
        await assertRejects(
          () =>
            sagaStore.commitTransition({
              envelope: {
                ...baseEnvelope,
                metadata: { ...baseEnvelope.metadata, version: 2 },
              },
              correlation: { sagaId, correlationKey, instanceId },
              record: { ...firstTransition, version: 2 },
              expectedVersion: 1,
              appliedKeyHash: 'not-a-sha256-digest',
              commands: [],
            }),
          TypeError,
        );

        // Replay with same appliedKeyHash deduplicates cleanly
        const replayCommit = await sagaStore.commitTransition({
          envelope: {
            ...baseEnvelope,
            metadata: { ...baseEnvelope.metadata, version: 2 },
          },
          correlation: { sagaId, correlationKey, instanceId },
          record: { ...firstTransition, version: 2 },
          expectedVersion: 1,
          appliedKeyHash: firstAppliedHash,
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
                metadata: { ...baseEnvelope.metadata, version: 1 },
                state: { amount: 9999 },
              },
              correlation: { sagaId, correlationKey, instanceId },
              record: {
                version: 1,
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

        // Projection write + read + C1 real sagasV1 HTTP/oRPC handlers over PG 18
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

        // C1: Exercise real sagasV1 handlers in both store=database+projection=database
        // and store=kv+projection=database modes against live PG 18.
        await using sagaKv = new MemoryKvAdapter();
        for (const storeBackend of ['database', 'kv'] as const) {
          const { context: sagaCtx } = await resolveSagaInstanceQuery(
            {
              env: {
                NETSCRIPT_SAGA_STORE: storeBackend,
                NETSCRIPT_SAGA_PROJECTION: 'database',
              },
            },
            {
              openKv: () => Promise.resolve(sagaKv),
              loadDatabase: () => Promise.resolve(pluginDb),
            },
          );
          const listed = await call(sagasV1.listInstances, {
            sagaName: 'checkout',
            limit: 10,
            offset: 0,
          }, { context: sagaCtx });
          assertEquals(listed.total, 1, `listInstances failed in store=${storeBackend} mode`);
          assertEquals(listed.instances[0]?.correlationId, 'order:w5-1');
          assertEquals(listed.instances[0]?.state, { amount: 4200 });

          const fetched = await call(sagasV1.getInstance, {
            sagaName: 'checkout',
            correlationId: 'order:w5-1',
          }, { context: sagaCtx });
          assertEquals(fetched.status, 'running');
          assertEquals(fetched.state, { amount: 4200 });

          const history = await call(sagasV1.getInstanceHistory, {
            sagaName: 'checkout',
            correlationId: 'order:w5-1',
            limit: 10,
            offset: 0,
          }, { context: sagaCtx });
          assertEquals(history.total, 1, `getInstanceHistory failed in store=${storeBackend} mode`);
          assertEquals(history.history[0]?.messageType, 'order.created');
        }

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

        // The outcome of an accepted run outlives the usual lifetime of a marker.
        const accepted = {
          concept: 'job',
          targetId: 'job-invoice',
          idempotencyKey: 'run',
        } as const;
        const running = await workerIdem.claim({ ...accepted, messageId: 'message-1' });
        await workerIdem.markApplied(running.key, 1, running.token, {
          executionId: 'run-1',
          keepUntil: new Date(Date.now() + 3_600_000).toISOString(),
        });
        await workerIdem.clearPendingCompletion?.(running.key, 'run-1');
        await new Promise((resolve) => setTimeout(resolve, 20));
        const repeated = await workerIdem.claim({ ...accepted, messageId: 'message-2' });
        assertEquals([repeated.claimed, repeated.alreadyApplied], [false, true]);

        // 1D. Triggers event store + idempotency + DLQ + W4 Realtime (pk, lsn) deduplication & crash safety
        const triggerEvents = createDrizzlePostgresTriggerEventStore(pluginDb.spaces.ns_triggers);
        const triggerIdem = createDrizzlePostgresTriggerIdempotency(pluginDb.spaces.ns_triggers);
        let dlqReplayedCount = 0;
        const triggerDlq = createDrizzlePostgresTriggerDlq(pluginDb.spaces.ns_triggers, {
          onReplay: () => {
            dlqReplayedCount += 1;
            return Promise.resolve();
          },
        });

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

        // C3 live PG 18: active/crashed claims MUST reject (never deduplicate) in both workers & triggers
        const crashedWorkerClaim = await workerIdem.claim({
          concept: 'job',
          targetId: 'job-invoice',
          idempotencyKey: 'order:crashed:0/999',
        });
        assertEquals(crashedWorkerClaim.claimed, true);
        await assertRejects(
          () => workerRealtime({ op: 'insert', pk: 'order:crashed' }, '0/999'),
          Error,
          'Worker idempotency claim is still active or quarantined',
        );

        const crashedTriggerClaim = await triggerIdem.resolveKey({
          event: {
            id: 'rt:trg-order-insert:order:crashed:0/999' as TriggerEventId,
            triggerId: 'trg-order-insert' as TriggerId,
            kind: 'manual',
            status: 'pending',
            payload: { payload: {}, firedAt: '2026-12-22T00:00:00.000Z' },
            attempt: 1,
            detectedAt: '2026-12-22T00:00:00.000Z',
            updatedAt: '2026-12-22T00:00:00.000Z',
            idempotencyKey: 'order:crashed:0/999',
          },
        });
        assertEquals(crashedTriggerClaim.claimed, true);
        await assertRejects(
          () => triggerRealtime({ op: 'insert', pk: 'order:crashed' }, '0/999'),
          Error,
          'Trigger idempotency claim is still active',
        );

        // C3 live PG 18: failing updateStatus('failed') must preserve dispatch error and release claim
        let failOnce = true;
        const flakyTriggerRealtime = createRealtimeTriggerHandler({
          idempotency: triggerIdem,
          eventStore: {
            ...triggerEvents,
            updateStatus: (id, status, meta) => {
              if (status === 'failed') {
                return Promise.reject(new Error('audit-status-write-failed'));
              }
              return triggerEvents.updateStatus(id, status, meta);
            },
          },
          triggerId: 'trg-order-insert',
          dispatch: () => {
            if (failOnce) {
              failOnce = false;
              return Promise.reject(new Error('live-dispatch-failure'));
            }
            return Promise.resolve();
          },
        });
        await assertRejects(
          () => flakyTriggerRealtime({ op: 'insert', pk: 'order:flaky' }, '0/ABC'),
          Error,
          'live-dispatch-failure',
        );
        const flakyRetry = await flakyTriggerRealtime(
          { op: 'insert', pk: 'order:flaky' },
          '0/ABC',
        );
        assertEquals(flakyRetry.dispatched, true);
        assertEquals(flakyRetry.deduplicated, false);

        // N2: TriggerDlqPort.replay invokes onReplay, excludes replayed entries from list(), and is idempotent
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
        await triggerDlq.replay(dlqEvent.id);
        assertEquals(dlqReplayedCount, 1);
        assertEquals((await triggerDlq.list()).length, 0);
        await triggerDlq.replay(dlqEvent.id);
        assertEquals(dlqReplayedCount, 1);
      } finally {
        await pluginDb.close();
      }

      // ── 1E. C4 live PG 18: Better Auth transaction: true & rollback on a max: 1 pool (zero deadlock) ──
      const max1Db = await defineDatabase({
        targets: {
          main: postgres({ connection: testDb.url, max: 1 }),
        },
        spaces: {
          main: [nsAuthSpace],
        },
      }).connect();
      try {
        const bridged = toBetterAuthDrizzleConfig(max1Db.spaces.ns_auth);
        const bridgedDb = bridged.db as {
          transaction<T>(
            fn: (tx: {
              insert(table: unknown): { values(row: Record<string, unknown>): Promise<unknown> };
            }) => Promise<T>,
          ): Promise<T>;
        };
        const rollbackUserId = 'tx-rollback-user-1';
        await assertRejects(
          () =>
            bridgedDb.transaction(async (tx) => {
              const now = new Date();
              await tx.insert(nsAuthSchema.authUsers).values({
                id: rollbackUserId,
                name: 'Should Rollback',
                email: 'rollback@netscript.dev',
                emailVerified: false,
                createdAt: now,
                updatedAt: now,
              });
              throw new Error('intentional-better-auth-tx-rollback');
            }),
          Error,
          'intentional-better-auth-tx-rollback',
        );
        const remaining = await max1Db.spaces.ns_auth.execute((d) =>
          d.execute(
            sql`SELECT id FROM "ns_auth"."auth_users" WHERE id = ${rollbackUserId}`,
          )
        );
        assertEquals(
          remaining.rows.length,
          0,
          'Rolled-back Better Auth transaction must leave 0 rows in ns_auth.auth_users',
        );

        const txAuth = createNetscriptBetterAuth({
          space: max1Db.spaces.ns_auth,
          transaction: true,
          secret: 'w5-better-auth-max1-tx-secret-0123456789',
          baseURL: 'http://127.0.0.1:3000',
          betterAuthOptions: {
            emailAndPassword: { enabled: true },
          },
        });
        const txSignUp = await txAuth.handler(
          new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: 'grace@netscript.dev',
              password: 'StrongPassword!2026',
              name: 'Grace Hopper',
            }),
          }),
        );
        assertEquals(
          txSignUp.status,
          200,
          `Better Auth transaction: true sign-up on max: 1 failed: ${await txSignUp.clone()
            .text()}`,
        );
      } finally {
        await max1Db.close();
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
          lookupByInt: os
            .input(z.object({ id: z.number() }))
            .handler(async ({ input }) => {
              await tenantDb.spaces.app_orders.execute((d) =>
                d.execute(sql`SELECT ${input.id}::int4 AS id`)
              );
              return { ok: true };
            }),
          raiseCancel: os.handler(async () => {
            await tenantDb.spaces.app_orders.execute((d) =>
              d.execute(
                sql.raw(
                  `DO $$ BEGIN RAISE EXCEPTION 'Cancellation ${SECRET_SENTINEL} is immutable'; END $$`,
                ),
              )
            );
            return { ok: true };
          }),
          missingTable: os.handler(async () => {
            await tenantDb.spaces.app_orders.execute((d) =>
              d.execute(sql.raw('SELECT 1 FROM "app_orders"."definitely_missing_table"'))
            );
            return { ok: true };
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

        // Live PG 18 integer out-of-range (22003) -> HTTP 400 db.query.invalid_input (not retryable)
        const outOfRangeResp = await started.app.request('/api/orders/lookupByInt', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer tok-a',
          },
          body: JSON.stringify({ id: 99_999_999_999_999 }),
        });
        assertEquals(outOfRangeResp.status, 400);
        const outOfRangeText = await outOfRangeResp.text();
        const outOfRangeJson = JSON.parse(outOfRangeText) as {
          code?: string;
          data?: { code?: string; retryable?: boolean };
        };
        assertEquals(outOfRangeJson.code, 'BAD_REQUEST');
        assertEquals(outOfRangeJson.data?.code, 'db.query.invalid_input');
        assertEquals(outOfRangeJson.data?.retryable, false);
        assertFalse(
          outOfRangeText.includes('out of range'),
          `Leaked driver message in 400 body: ${outOfRangeText}`,
        );
        assertFalse(
          outOfRangeText.includes('postgresql://'),
          `Leaked connection URI in 400 body: ${outOfRangeText}`,
        );

        // Live PG 18 RAISE EXCEPTION (P0001) mentioning "Cancellation" -> HTTP 500 db.query.failed (not 504/503)
        const raiseResp = await started.app.request('/api/orders/raiseCancel', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer tok-a',
          },
          body: JSON.stringify({}),
        });
        assertEquals(raiseResp.status, 500);
        const raiseText = await raiseResp.text();
        const raiseJson = JSON.parse(raiseText) as {
          code?: string;
          data?: { code?: string; retryable?: boolean };
        };
        assertEquals(raiseJson.code, 'INTERNAL_SERVER_ERROR');
        assertEquals(raiseJson.data?.code, 'db.query.failed');
        assertEquals(raiseJson.data?.retryable, false);
        assertFalse(
          raiseText.includes(SECRET_SENTINEL),
          `Leaked secret sentinel in 500 RAISE body: ${raiseText}`,
        );
        assertFalse(
          raiseText.includes('Cancellation'),
          `Leaked RAISE EXCEPTION message in 500 body: ${raiseText}`,
        );

        // Live PG 18 undefined_table (42P01) -> HTTP 500 db.query.failed (never 400 or 503)
        const missingResp = await started.app.request('/api/orders/missingTable', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer tok-a',
          },
          body: JSON.stringify({}),
        });
        assertEquals(missingResp.status, 500);
        const missingText = await missingResp.text();
        const missingJson = JSON.parse(missingText) as {
          code?: string;
          data?: { code?: string; retryable?: boolean };
        };
        assertEquals(missingJson.code, 'INTERNAL_SERVER_ERROR');
        assertEquals(missingJson.data?.code, 'db.query.failed');
        assertEquals(missingJson.data?.retryable, false);
        assertFalse(
          missingText.includes('definitely_missing_table'),
          `Leaked table name in 500 body: ${missingText}`,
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

async function runWorkerIdempotencyContractSuite(
  label: string,
  createStore: (options: {
    readonly activeTtlMs: number;
    readonly appliedTtlMs: number;
    readonly receiptTtlMs: number;
    readonly now: () => Date;
  }) => WorkerIdempotencyPort,
  waitMs: (ms: number) => Promise<void>,
): Promise<void> {
  let clockMs = Date.now();
  const now = () => new Date(clockMs);
  const advance = async (ms: number) => {
    clockMs += ms;
    await waitMs(ms);
  };

  // 1. Stale token refusal after active-claim expiry takeover
  {
    const store = createStore({
      activeTtlMs: 30,
      appliedTtlMs: 5_000,
      receiptTtlMs: 60_000,
      now,
    });
    const c1 = await store.claim({
      concept: 'job',
      targetId: `${label}-stale`,
      idempotencyKey: 'k-stale',
      messageId: 'm-1',
    });
    assertEquals(c1.claimed, true);
    const dupActive = await store.claim({
      concept: 'job',
      targetId: `${label}-stale`,
      idempotencyKey: 'k-stale',
      messageId: 'm-2',
    });
    assertEquals(dupActive.claimed, false);
    assertEquals(dupActive.alreadyApplied, false);
    assertEquals(
      await store.inspect!({
        concept: 'job',
        targetId: `${label}-stale`,
        idempotencyKey: 'k-stale',
        messageId: 'm-1',
      }),
      null,
    );

    await advance(50);
    const c2 = await store.claim({
      concept: 'job',
      targetId: `${label}-stale`,
      idempotencyKey: 'k-stale',
      messageId: 'm-2',
    });
    assertEquals(c2.claimed, true);

    await assertRejects(
      () => store.markApplied(c1.key, 5_000, c1.token, { executionId: 'exec-stale' }),
      Error,
      'Worker idempotency claim lost',
    );
    await store.markApplied(c2.key, 5_000, c2.token, { executionId: 'exec-winner' });
    const afterWinner = await store.inspect!({
      concept: 'job',
      targetId: `${label}-stale`,
      idempotencyKey: 'k-stale',
      messageId: 'm-2',
    });
    assertEquals(afterWinner?.alreadyApplied, true);
    assertEquals(afterWinner?.appliedExecutionId, 'exec-winner');
  }

  // 2. Pending-completion guard ownership + settled receipt survival after applied TTL=0
  {
    const store = createStore({
      activeTtlMs: 5_000,
      appliedTtlMs: 0,
      receiptTtlMs: 60_000,
      now,
    });
    const baseInput = (messageId: string) => ({
      concept: 'job' as const,
      targetId: `${label}-receipt`,
      idempotencyKey: 'k-receipt',
      messageId,
      deliveryCount: 1,
    });
    const c1 = await store.claim(baseInput('msg-owner'));
    assertEquals(c1.claimed, true);
    await store.markApplied(c1.key, 0, c1.token, { executionId: 'exec-owner' });

    const pendingInspect = await store.inspect!(baseInput('msg-owner'));
    assertEquals(pendingInspect?.alreadyApplied, true);
    assertEquals(pendingInspect?.pendingCompletionOnly, true);

    // Wrong executionId must NOT clear the pending guard or write a receipt.
    await store.clearPendingCompletion!(c1.key, 'exec-other', { recordSettledReceipt: true });
    const stillPending = await store.inspect!(baseInput('msg-owner'));
    assertEquals(stillPending?.pendingCompletionOnly, true);

    // Matching executionId clears guard and records settled receipt from guard's own messageId
    // WITHOUT needing settledMessageId passed in clearOptions.
    await store.clearPendingCompletion!(c1.key, 'exec-owner', { recordSettledReceipt: true });

    const ownerRedelivery = await store.claim(baseInput('msg-owner'));
    assertEquals(ownerRedelivery.claimed, false);
    assertEquals(ownerRedelivery.alreadyApplied, true);
    assertEquals(ownerRedelivery.receiptSettled, true);
    assertEquals(ownerRedelivery.appliedMessageId, 'msg-owner');
    assertEquals(ownerRedelivery.appliedExecutionId, 'exec-owner');

    // Distinct messageId is NOT blocked by msg-owner's settled receipt at appliedTtlMs=0.
    const distinct = await store.claim(baseInput('msg-distinct'));
    assertEquals(distinct.claimed, true);
    assertEquals(distinct.receiptSettled, undefined);
  }

  // 3. Quarantine blocks higher deliveryCount takeover and survives activeTtlMs expiry
  {
    const store = createStore({
      activeTtlMs: 25,
      appliedTtlMs: 5_000,
      receiptTtlMs: 60_000,
      now,
    });
    const qInput = {
      concept: 'job' as const,
      targetId: `${label}-quarantine`,
      idempotencyKey: 'k-q',
      messageId: 'msg-q',
      deliveryCount: 1,
    };
    const claimed = await store.claim(qInput);
    assertEquals(claimed.claimed, true);
    const qRes = await store.quarantine!({
      key: claimed.key,
      concept: 'job',
      targetId: qInput.targetId,
      executionId: 'exec-q',
      reason: 'post_effect_mark_applied_unconfirmed',
      failureClass: 'unknown_commit_outcome',
      errorMessage: 'simulated fault',
      quarantinedAt: now().toISOString(),
      token: claimed.token,
      messageId: 'msg-q',
    });
    assertEquals(qRes.status, 'quarantined');
    await advance(40);
    const blocked = await store.claim({ ...qInput, deliveryCount: 3 });
    assertEquals(blocked.claimed, false);
    assertEquals(blocked.alreadyApplied, false);
    assertEquals(blocked.quarantined, true);
    assertEquals(blocked.quarantine?.executionId, 'exec-q');
  }
}

Deno.test({
  name:
    'W5 C2 parity: KvWorkerIdempotencyStore and Drizzle PostgreSQL 18 WorkerIdempotencyPort pass the same contract suite',
  ignore: !livePgEnabled,
  async fn() {
    // 1. Reference KV store
    await using kv = new MemoryKvAdapter();
    await runWorkerIdempotencyContractSuite(
      'kv',
      (opts) => new KvWorkerIdempotencyStore({ kv, ...opts }),
      (ms) => new Promise((r) => setTimeout(r, ms)),
    );

    // 2. Live PostgreSQL 18 store
    const testDb = await createTestDatabase({ adminUrl });
    try {
      const migrator = createPostgresMigrationPort({
        target: 'main',
        connection: testDb.url,
        spaces: [nsWorkersSpace],
      });
      try {
        await migrator.apply(await migrator.plan('main'));
      } finally {
        await migrator[Symbol.asyncDispose]();
      }
      const db = await defineDatabase({
        targets: { main: postgres({ connection: testDb.url, max: 2 }) },
        spaces: { main: [nsWorkersSpace] },
      }).connect();
      try {
        await runWorkerIdempotencyContractSuite(
          'pg18',
          (opts) => createDrizzlePostgresWorkerIdempotency(db.spaces.ns_workers, opts),
          () => Promise.resolve(),
        );
      } finally {
        await db.close();
      }
    } finally {
      await testDb.drop();
    }
  },
});
