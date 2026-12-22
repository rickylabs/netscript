/**
 * @module templates/drizzle/generate-drizzle-scripts
 *
 * Tier 1 generators for `database/postgres/scripts/migrate.ts` and
 * `database/postgres/scripts/seed.ts` in PostgreSQL 18 Drizzle workspaces.
 */

import { toKebabCase } from '@std/text';
import { drizzleTargetEnvKey } from './generate-drizzle-config.ts';

/** Generate `database/postgres/scripts/seed.ts` with idempotent `__ns_seeds` ledger. */
export function generateDrizzleSeedScript(options: {
  readonly configKey: string;
  readonly modelName: string;
  readonly tableName: string;
}): string {
  const envKey = drizzleTargetEnvKey(options.configKey);
  const labelPrefix = toKebabCase(options.modelName).replace(/-/g, ' ');
  return `import { sql } from 'drizzle-orm';
import {
  defineDatabase,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { appSpace } from '../spaces/app/space.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};
const SEED_ID = '0001_initial_records';
const TABLE_NAME = ${JSON.stringify(options.tableName)};

export interface SeedRunOptions {
  readonly mode?: 'on-empty' | 'manual';
  readonly target?: string;
  readonly connectionUrl?: string;
}

export interface SeedRunResult {
  readonly seeded: boolean;
  readonly skippedReason?: 'ci' | 'production' | 'manual' | 'already_seeded' | 'not_empty';
  readonly insertedRows: number;
}

export function resolveOwnerConnectionUrl(target: string = TARGET): string {
  const direct =
    Deno.env.get(\`ConnectionStrings__\${target}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL');
  return direct ?? fromAspire(target)();
}

/** Run idempotent seed ledger inside an owner transaction. */
export async function runSeed(options: SeedRunOptions = {}): Promise<SeedRunResult> {
  const mode = options.mode ??
    (Deno.env.get('NETSCRIPT_DB_AUTO_SEED') === 'on-empty' ? 'on-empty' : 'manual');
  const target = options.target ?? TARGET;

  if (mode === 'on-empty') {
    if (Deno.env.get('CI') === 'true') {
      return { seeded: false, skippedReason: 'ci', insertedRows: 0 };
    }
    if (Deno.env.get('NETSCRIPT_ENV') === 'production') {
      return { seeded: false, skippedReason: 'production', insertedRows: 0 };
    }
  }

  const connection = options.connectionUrl ?? resolveOwnerConnectionUrl(target);
  const handle = await defineDatabase({
    targets: { [target]: postgres({ connection, max: 1 }) },
    spaces: { [target]: [appSpace] },
  }).connect();

  try {
    return await handle.spaces.app.execute(async (d) => {
      await d.execute(sql.raw(\`
        CREATE TABLE IF NOT EXISTS "app"."__ns_seeds" (
          "id" text PRIMARY KEY NOT NULL,
          "applied_at" timestamptz(3) DEFAULT now() NOT NULL
        )
      \`));

      const recorded = await d.execute(sql.raw(
        \`SELECT 1 AS ok FROM "app"."__ns_seeds" WHERE "id" = '\${SEED_ID}' LIMIT 1\`,
      ));
      if (recorded.rows.length > 0) {
        return { seeded: false, skippedReason: 'already_seeded', insertedRows: 0 } as const;
      }

      if (mode === 'on-empty') {
        const existing = await d.execute(sql.raw(\`SELECT 1 AS ok FROM "app"."\${TABLE_NAME}" LIMIT 1\`));
        if (existing.rows.length > 0) {
          return { seeded: false, skippedReason: 'not_empty', insertedRows: 0 } as const;
        }
      }

      const samples = [
        { name: ${JSON.stringify(`Primary ${labelPrefix}`)}, status: 'active' },
        { name: ${JSON.stringify(`Secondary ${labelPrefix}`)}, status: 'active' },
        { name: ${JSON.stringify(`Archived ${labelPrefix}`)}, status: 'archived' },
      ];

      for (const sample of samples) {
        await d.execute(
          sql\`INSERT INTO "app".\${sql.identifier(TABLE_NAME)} ("name", "status") VALUES (\${sample.name}, \${sample.status})\`,
        );
      }

      await d.execute(
        sql\`INSERT INTO "app"."__ns_seeds" ("id") VALUES (\${SEED_ID}) ON CONFLICT ("id") DO NOTHING\`,
      );

      return { seeded: true, insertedRows: samples.length } as const;
    });
  } finally {
    await handle.close();
  }
}

if (import.meta.main) {
  const modeIdx = Deno.args.indexOf('--mode');
  const rawMode = modeIdx >= 0 ? Deno.args[modeIdx + 1] : 'manual';
  const mode = rawMode === 'on-empty' ? 'on-empty' : 'manual';
  const result = await runSeed({ mode });
  console.log(JSON.stringify(result));
}
`;
}

/** Generate `database/postgres/scripts/migrate.ts` (migrations -> owner tx role provisioning -> AutoSeed). */
export function generateDrizzleMigrateScript(options: {
  readonly configKey: string;
}): string {
  const envKey = drizzleTargetEnvKey(options.configKey);
  return `import { sql } from 'drizzle-orm';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import {
  defineDatabase,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import {
  buildPrincipalProvisioningSql,
  TENANT_ROLE_NAME,
} from '@netscript/database-drizzle-postgres/rls';
import { appSpace } from '../spaces/app/space.ts';
import { runSeed } from './seed.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};

function resolveOwnerConnectionUrl(target: string = TARGET): string {
  const direct =
    Deno.env.get(\`ConnectionStrings__\${target}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL');
  const raw = direct ?? fromAspire(target)();
  return normalizePostgresConnectionString(raw);
}

function quoteIdent(identifier: string): string {
  return '"' + identifier.replaceAll('"', '""') + '"';
}

async function provisionScopedRoles(
  target: string,
  ownerUrl: string,
  schemas: readonly string[],
): Promise<void> {
  const runtimePassword = Deno.env.get('NETSCRIPT_DB_RUNTIME_PASSWORD');
  const cdcPassword = Deno.env.get('NETSCRIPT_DB_CDC_PASSWORD');
  const roleScoped = Deno.env.get('NETSCRIPT_DB_ROLE_SCOPED') === 'true' ||
    Boolean(runtimePassword);
  if (!roleScoped) return;

  const runtimeRole = Deno.env.get('NETSCRIPT_DB_RUNTIME_ROLE') ?? 'netscript_tenant_runtime';
  const cdcRole = cdcPassword
    ? (Deno.env.get('NETSCRIPT_DB_CDC_ROLE') ?? 'netscript_replication_reader')
    : undefined;

  const parsedUrl = new URL(ownerUrl);
  const dbName = decodeURIComponent(parsedUrl.pathname.replace(/^\\//, '')) || 'postgres';

  const handle = await defineDatabase({
    targets: { [target]: postgres({ connection: ownerUrl, max: 1 }) },
    spaces: { [target]: [appSpace] },
  }).connect();

  try {
    await handle.spaces.app.execute(async (d) => {
      const statements = buildPrincipalProvisioningSql({
        tenantRuntimeRole: runtimeRole,
        ...(cdcRole ? { replicationReaderRole: cdcRole } : {}),
        schemas,
        passwords: {
          ...(runtimePassword ? { tenantRuntime: runtimePassword } : {}),
          ...(cdcPassword ? { replicationReader: cdcPassword } : {}),
        },
      });
      for (const stmt of statements) {
        await d.execute(sql.raw(stmt));
      }
      await d.execute(
        sql.raw(\`GRANT CONNECT ON DATABASE \${quoteIdent(dbName)} TO \${quoteIdent(runtimeRole)}\`),
      );
      if (cdcRole) {
        await d.execute(
          sql.raw(\`GRANT CONNECT ON DATABASE \${quoteIdent(dbName)} TO \${quoteIdent(cdcRole)}\`),
        );
      }
      for (const schemaName of schemas) {
        const schema = quoteIdent(schemaName);
        const rt = quoteIdent(runtimeRole);
        const tenant = quoteIdent(TENANT_ROLE_NAME);
        await d.execute(
          sql.raw(
            \`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA \${schema} TO \${rt}, \${tenant}\`,
          ),
        );
        await d.execute(
          sql.raw(
            \`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA \${schema} TO \${rt}, \${tenant}\`,
          ),
        );
        await d.execute(
          sql.raw(
            \`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO \${rt}, \${tenant}\`,
          ),
        );
        await d.execute(
          sql.raw(
            \`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT USAGE, SELECT ON SEQUENCES TO \${rt}, \${tenant}\`,
          ),
        );
        if (cdcRole) {
          const cdc = quoteIdent(cdcRole);
          await d.execute(
            sql.raw(\`GRANT SELECT ON ALL TABLES IN SCHEMA \${schema} TO \${cdc}\`),
          );
          await d.execute(
            sql.raw(
              \`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT SELECT ON TABLES TO \${cdc}\`,
            ),
          );
        }
      }
    });
  } finally {
    await handle.close();
  }
}

async function main(): Promise<void> {
  const args = new Set(Deno.args);
  const targetIdx = Deno.args.indexOf('--target');
  const target = targetIdx >= 0 && Deno.args[targetIdx + 1] ? Deno.args[targetIdx + 1] : TARGET;
  const ownerUrl = resolveOwnerConnectionUrl(target);
  const registeredSpaces = [appSpace] as const;

  if (args.has('--reset')) {
    const handle = await defineDatabase({
      targets: { [target]: postgres({ connection: ownerUrl, max: 1 }) },
      spaces: { [target]: [...registeredSpaces] },
    }).connect();
    try {
      await handle.transaction(async (tx) => {
        const d = unwrapPostgresDrizzle(handle, appSpace, tx);
        for (const sp of registeredSpaces) {
          await d.execute(sql.raw(\`DROP SCHEMA IF EXISTS \${quoteIdent(sp.id)} CASCADE\`));
        }
      });
    } finally {
      await handle.close();
    }
  }

  await using port = createPostgresMigrationPort({
    target,
    connection: ownerUrl,
    spaces: [...registeredSpaces],
  });

  if (args.has('--plan') || args.has('--status')) {
    const plan = await port.plan(target);
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  if (args.has('--check')) {
    const report = await port.verifyNoDrift(target);
    console.log(JSON.stringify(report, null, 2));
    if (report.changedSpaces.length > 0) {
      Deno.exitCode = 4;
    }
    return;
  }

  if (args.has('--doctor')) {
    const plan = await port.plan(target);
    const drift = await port.verifyNoDrift(target);
    console.log(JSON.stringify({ target, pending: plan.migrations.length, drift }, null, 2));
    return;
  }

  const plan = await port.plan(target);
  const receipt = await port.apply(plan);
  await provisionScopedRoles(
    target,
    ownerUrl,
    registeredSpaces.map((sp) => sp.id),
  );

  let seedResult: unknown = undefined;
  const autoSeed = Deno.env.get('NETSCRIPT_DB_AUTO_SEED');
  if (autoSeed === 'on-empty') {
    seedResult = await runSeed({ mode: 'on-empty', target, connectionUrl: ownerUrl });
  }

  console.log(JSON.stringify({ target, applied: receipt.applied, seed: seedResult }));
}

if (import.meta.main) {
  await main();
}
`;
}
