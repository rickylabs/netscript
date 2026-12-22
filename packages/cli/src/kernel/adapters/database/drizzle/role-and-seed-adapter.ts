/**
 * @module kernel/adapters/database/drizzle/role-and-seed-adapter
 *
 * Executes three-principal role provisioning, idempotent `__ns_seeds` ledger
 * seeding, and `db doctor` PostgreSQL 18 catalog diagnostics using owner
 * `db.transaction<T>` boundaries (never `MigrationSession.commit`).
 */

import { join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import {
  defineDatabase,
  defineDbSpace,
  postgres,
} from '@netscript/database-drizzle-postgres';
import {
  buildPrincipalProvisioningSql,
  TENANT_ROLE_NAME,
} from '@netscript/database-drizzle-postgres/rls';

/** Options for owner-transaction three-principal role provisioning. */
export interface ProvisionScopedRolesOptions {
  readonly target: string;
  readonly ownerUrl: string;
  readonly schemas: readonly string[];
  readonly runtimeRole?: string;
  readonly runtimePassword?: string;
  readonly cdcRole?: string;
  readonly cdcPassword?: string;
}

/** Options for running the idempotent workspace seed ledger. */
export interface RunWorkspaceSeedOptions {
  readonly target: string;
  readonly ownerUrl: string;
  readonly workspaceDir?: string;
  readonly tableName: string;
  readonly schemaName?: string;
  readonly seedId?: string;
  readonly mode: 'on-empty' | 'manual';
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Structured result of running the workspace seed ledger. */
export interface WorkspaceSeedOutcome {
  readonly seeded: boolean;
  readonly skippedReason?: 'ci' | 'production' | 'already_seeded' | 'not_empty';
  readonly insertedRows: number;
}

/** Structured report returned by `db doctor`. */
export interface DrizzleDoctorReport {
  readonly ok: boolean;
  readonly target: string;
  readonly serverVersionNum: number;
  readonly pg18Compatible: boolean;
  readonly walLevel: string;
  readonly roleScopedExpected: boolean;
  readonly runtimeRolePresent: boolean;
  readonly runtimeRoleNoBypassRls: boolean;
  readonly cdcRoleExpected: boolean;
  readonly cdcRolePresent: boolean;
  readonly cdcRoleReplication: boolean;
  readonly issues: readonly string[];
  readonly nextAction?: string;
}

function quoteIdent(identifier: string): string {
  return '"' + identifier.replaceAll('"', '""') + '"';
}

function createAdminSpace(name = 'app') {
  return defineDbSpace(name, {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
}

/**
 * Provision `netscript_app_tenant`, `netscript_tenant_runtime`, optional
 * `netscript_replication_reader`, database CONNECT, schema USAGE, table/sequence
 * DML, and default privileges inside an owner `db.transaction<T>`.
 */
export async function provisionScopedRoles(
  options: ProvisionScopedRolesOptions,
): Promise<void> {
  const url = normalizePostgresConnectionString(options.ownerUrl);
  const parsed = new URL(url);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '')) ||
    'postgres';
  const runtimeRole = options.runtimeRole ?? 'netscript_tenant_runtime';
  const cdcRole = options.cdcPassword !== undefined
    ? (options.cdcRole ?? 'netscript_replication_reader')
    : undefined;
  const adminSpace = createAdminSpace(options.schemas[0] ?? 'app');

  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: url, max: 1 }) },
    spaces: { [options.target]: [adminSpace] },
  }).connect();

  try {
    await handle.spaces[adminSpace.id]!.execute(async (d) => {
      const statements = buildPrincipalProvisioningSql({
        tenantRuntimeRole: runtimeRole,
        ...(cdcRole ? { replicationReaderRole: cdcRole } : {}),
        schemas: options.schemas,
        passwords: {
          ...(options.runtimePassword !== undefined
            ? { tenantRuntime: options.runtimePassword }
            : {}),
          ...(options.cdcPassword !== undefined
            ? { replicationReader: options.cdcPassword }
            : {}),
        },
      });
      for (const stmt of statements) {
        await d.execute(sql.raw(stmt));
      }
      await d.execute(
        sql.raw(
          `GRANT CONNECT ON DATABASE ${quoteIdent(dbName)} TO ${
            quoteIdent(runtimeRole)
          }`,
        ),
      );
      if (cdcRole) {
        await d.execute(
          sql.raw(
            `GRANT CONNECT ON DATABASE ${quoteIdent(dbName)} TO ${
              quoteIdent(cdcRole)
            }`,
          ),
        );
      }
      for (const schemaName of options.schemas) {
        const schema = quoteIdent(schemaName);
        const rt = quoteIdent(runtimeRole);
        const tenant = quoteIdent(TENANT_ROLE_NAME);
        await d.execute(
          sql.raw(
            `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${rt}, ${tenant}`,
          ),
        );
        await d.execute(
          sql.raw(
            `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${rt}, ${tenant}`,
          ),
        );
        await d.execute(
          sql.raw(
            `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${rt}, ${tenant}`,
          ),
        );
        await d.execute(
          sql.raw(
            `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT USAGE, SELECT ON SEQUENCES TO ${rt}, ${tenant}`,
          ),
        );
        if (cdcRole) {
          const cdc = quoteIdent(cdcRole);
          await d.execute(
            sql.raw(`GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${cdc}`),
          );
          await d.execute(
            sql.raw(
              `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT SELECT ON TABLES TO ${cdc}`,
            ),
          );
        }
      }
    });
  } finally {
    await handle.close();
  }
}

/** Run idempotent `__ns_seeds` ledger inside an owner `db.transaction<T>`. */
export async function runWorkspaceSeed(
  options: RunWorkspaceSeedOptions,
): Promise<WorkspaceSeedOutcome> {
  const env = options.env ?? Deno.env.toObject();
  if (options.mode === 'on-empty') {
    if (env.CI === 'true') {
      return { seeded: false, skippedReason: 'ci', insertedRows: 0 };
    }
    if (env.NETSCRIPT_ENV === 'production') {
      return { seeded: false, skippedReason: 'production', insertedRows: 0 };
    }
  }

  const schemaName = options.schemaName ?? 'app';
  const seedId = options.seedId ?? '0001_initial_records';
  const url = normalizePostgresConnectionString(options.ownerUrl);

  // Respect the workspace's own `scripts/seed.ts` when present.
  if (options.workspaceDir) {
    const seedScript = join(
      resolve(options.workspaceDir),
      'scripts',
      'seed.ts',
    );
    const scriptExists = await Deno.stat(seedScript).then((s) => s.isFile)
      .catch(() => false);
    if (scriptExists) {
      const childEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(env)) {
        if (v !== undefined) childEnv[k] = v;
      }
      childEnv.DATABASE_URL = url;
      childEnv[`ConnectionStrings__${options.target}`] = url;
      childEnv.NETSCRIPT_DB_TARGET = options.target;
      childEnv.NETSCRIPT_DB_AUTO_SEED = options.mode;
      const out = await new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--allow-net',
          '--allow-env',
          '--allow-read',
          seedScript,
          '--mode',
          options.mode,
          '--target',
          options.target,
        ],
        cwd: resolve(options.workspaceDir),
        env: childEnv,
        clearEnv: true,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      if (!out.success) {
        const stderr = new TextDecoder().decode(out.stderr).trim();
        throw new Error(
          `Workspace seed script failed (${out.code}): ${stderr}`,
        );
      }
      const stdout = new TextDecoder().decode(out.stdout).trim();
      const lastLine = stdout.split(/\r?\n/).filter(Boolean).at(-1) ?? '{}';
      try {
        const parsed = JSON.parse(lastLine) as Partial<WorkspaceSeedOutcome>;
        if (typeof parsed.seeded === 'boolean') {
          return {
            seeded: parsed.seeded,
            ...(parsed.skippedReason
              ? { skippedReason: parsed.skippedReason }
              : {}),
            insertedRows: typeof parsed.insertedRows === 'number'
              ? parsed.insertedRows
              : 0,
          };
        }
      } catch {
        // Non-JSON custom seed script succeeded cleanly.
      }
      return { seeded: true, insertedRows: 0 };
    }
  }

  const adminSpace = createAdminSpace(schemaName);

  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: url, max: 1 }) },
    spaces: { [options.target]: [adminSpace] },
  }).connect();

  try {
    return await handle.spaces[adminSpace.id]!.execute(async (d) => {
      const schemaQ = quoteIdent(schemaName);
      const tableQ = quoteIdent(options.tableName);
      await d.execute(
        sql.raw(`
          CREATE TABLE IF NOT EXISTS ${schemaQ}."__ns_seeds" (
            "id" text PRIMARY KEY NOT NULL,
            "applied_at" timestamptz(3) DEFAULT now() NOT NULL
          )
        `),
      );
      const recorded = await d.execute(
        sql`SELECT 1 AS ok FROM ${
          sql.raw(schemaQ)
        }."__ns_seeds" WHERE "id" = ${seedId} LIMIT 1`,
      );
      if (recorded.rows.length > 0) {
        return {
          seeded: false,
          skippedReason: 'already_seeded',
          insertedRows: 0,
        } as const;
      }
      if (options.mode === 'on-empty') {
        const existing = await d.execute(
          sql.raw(`SELECT 1 AS ok FROM ${schemaQ}.${tableQ} LIMIT 1`),
        );
        if (existing.rows.length > 0) {
          return {
            seeded: false,
            skippedReason: 'not_empty',
            insertedRows: 0,
          } as const;
        }
      }

      const samples = [
        { name: 'Primary example record', status: 'active' },
        { name: 'Secondary example record', status: 'active' },
        { name: 'Archived example record', status: 'archived' },
      ];
      for (const sample of samples) {
        await d.execute(
          sql`INSERT INTO ${sql.raw(schemaQ)}.${
            sql.raw(tableQ)
          } ("name", "status") VALUES (${sample.name}, ${sample.status})`,
        );
      }
      await d.execute(
        sql`INSERT INTO ${
          sql.raw(schemaQ)
        }."__ns_seeds" ("id") VALUES (${seedId}) ON CONFLICT ("id") DO NOTHING`,
      );
      return { seeded: true, insertedRows: samples.length } as const;
    });
  } finally {
    await handle.close();
  }
}

/** Diagnose PostgreSQL 18 version, `wal_level`, and `pg_roles` for `netscript db doctor`. */
export async function diagnoseDrizzleTarget(options: {
  readonly target: string;
  readonly ownerUrl: string;
  readonly roleScopedExpected: boolean;
  readonly cdcRoleExpected: boolean;
  readonly runtimeRole?: string;
  readonly cdcRole?: string;
}): Promise<DrizzleDoctorReport> {
  const runtimeRole = options.runtimeRole ?? 'netscript_tenant_runtime';
  const cdcRole = options.cdcRole ?? 'netscript_replication_reader';
  const url = normalizePostgresConnectionString(options.ownerUrl);
  const adminSpace = createAdminSpace('app');

  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: url, max: 1 }) },
    spaces: { [options.target]: [adminSpace] },
  }).connect();

  try {
    return await handle.spaces[adminSpace.id]!.execute(async (d) => {
      const verRes = await d.execute(sql`SHOW server_version_num`);
      const walRes = await d.execute(sql`SHOW wal_level`);
      const roleRes = await d.execute(
        sql`SELECT rolname, rolsuper, rolbypassrls, rolreplication FROM pg_catalog.pg_roles WHERE rolname IN (${runtimeRole}, ${cdcRole})`,
      );

      const serverVersionNum = Number(
        (verRes.rows[0] as { server_version_num?: string } | undefined)
          ?.server_version_num ?? 0,
      );
      const walLevel = String(
        (walRes.rows[0] as { wal_level?: string } | undefined)?.wal_level ??
          'unknown',
      );
      const roles = new Map<
        string,
        { rolsuper: boolean; rolbypassrls: boolean; rolreplication: boolean }
      >();
      for (const raw of roleRes.rows) {
        const row = raw as {
          rolname: string;
          rolsuper: boolean;
          rolbypassrls: boolean;
          rolreplication: boolean;
        };
        roles.set(String(row.rolname), {
          rolsuper: Boolean(row.rolsuper),
          rolbypassrls: Boolean(row.rolbypassrls),
          rolreplication: Boolean(row.rolreplication),
        });
      }

      const rt = roles.get(runtimeRole);
      const cdc = roles.get(cdcRole);
      const pg18Compatible = serverVersionNum >= 180000;
      const runtimeRolePresent = rt !== undefined;
      const runtimeRoleNoBypassRls = rt !== undefined && !rt.rolsuper &&
        !rt.rolbypassrls;
      const cdcRolePresent = cdc !== undefined;
      const cdcRoleReplication = cdc !== undefined && cdc.rolreplication &&
        !cdc.rolsuper;

      const issues: string[] = [];
      let nextAction: string | undefined;

      if (!pg18Compatible) {
        issues.push(
          `PostgreSQL server_version_num=${serverVersionNum} is below 180000 (PG 18).`,
        );
      }
      if (options.roleScopedExpected && !runtimeRolePresent) {
        issues.push(
          `Scoped runtime role "${runtimeRole}" is missing from pg_roles.`,
        );
        nextAction =
          `Run 'netscript db migrate --db ${options.target}' (or start 'db-migrate-${options.target}' in Aspire Dashboard) to provision scoped roles.`;
      } else if (options.roleScopedExpected && !runtimeRoleNoBypassRls) {
        issues.push(
          `Scoped runtime role "${runtimeRole}" must be NOSUPERUSER NOBYPASSRLS.`,
        );
        nextAction =
          `Run 'netscript db migrate --db ${options.target}' to repair role attributes.`;
      }
      if (options.cdcRoleExpected && (!cdcRolePresent || !cdcRoleReplication)) {
        issues.push(
          `CDC replication role "${cdcRole}" is missing or lacks REPLICATION attribute.`,
        );
        nextAction ??=
          `Run 'netscript db migrate --db ${options.target}' to provision the CDC role.`;
      }
      if (options.cdcRoleExpected && walLevel !== 'logical') {
        issues.push(`wal_level is "${walLevel}" but CDC requires "logical".`);
      }

      return {
        ok: issues.length === 0,
        target: options.target,
        serverVersionNum,
        pg18Compatible,
        walLevel,
        roleScopedExpected: options.roleScopedExpected,
        runtimeRolePresent,
        runtimeRoleNoBypassRls,
        cdcRoleExpected: options.cdcRoleExpected,
        cdcRolePresent,
        cdcRoleReplication,
        issues,
        ...(nextAction ? { nextAction } : {}),
      };
    });
  } finally {
    await handle.close();
  }
}
