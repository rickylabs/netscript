/**
 * @module kernel/adapters/database/drizzle/role-and-seed-adapter
 *
 * Executes role-scoped DML-only provisioning (`Postgres`, `Mysql`, `Mssql`),
 * idempotent workspace seed ledger execution, and cross-dialect `db doctor`
 * diagnostics (including multi-writer Local advisory warnings)
 * using lazy per-dialect driver loading.
 */

import { join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import type { DbEngine } from '../../../domain/db-engine.ts';
import {
  applyReadOnlyConnectionPosture,
  normalizeConnectionForEngine,
} from './dialect-port-loader.ts';

/** Options for owner-transaction role provisioning (`Postgres`, `Mysql`, `Mssql`). */
export interface ProvisionScopedRolesOptions {
  readonly target: string;
  readonly engine?: DbEngine;
  readonly ownerUrl: string;
  readonly schemas: readonly string[];
  readonly runtimeRole?: string;
  readonly runtimePassword?: string;
  readonly cdcRole?: string;
  readonly cdcPassword?: string;
  readonly phase?: 'roles' | 'grants' | 'all';
}

/** Options for running the idempotent workspace seed ledger. */
export interface RunWorkspaceSeedOptions {
  readonly target: string;
  readonly engine?: DbEngine;
  readonly mode?: 'on-empty' | 'manual';
  readonly tursoMode?: 'Local' | 'Sync' | 'External';
  readonly ownerUrl: string;
  readonly workspaceDir?: string;
  readonly tableName: string;
  readonly schemaName?: string;
  readonly seedId?: string;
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
  readonly engine?: DbEngine;
  readonly serverVersionNum: number;
  readonly pg18Compatible: boolean;
  readonly walLevel: string;
  readonly roleScopedExpected: boolean;
  readonly runtimeRolePresent: boolean;
  readonly runtimeRoleNoBypassRls: boolean;
  readonly cdcRoleExpected: boolean;
  readonly cdcRolePresent: boolean;
  readonly cdcRoleReplication: boolean;
  readonly cdcRoleBypassRls: boolean;
  readonly issues: readonly string[];
  readonly warnings?: readonly string[];
  readonly nextAction?: string;
}

function quotePgIdent(identifier: string): string {
  return '"' + identifier.replaceAll('"', '""') + '"';
}

function quoteMssqlIdent(identifier: string): string {
  return '[' + identifier.replaceAll(']', ']]') + ']';
}

function sqlStringLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function mysqlStringLiteral(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
}

function quoteMysqlGrantDatabase(dbName: string): string {
  return '`' +
    dbName
      .replaceAll('\\', '\\\\')
      .replaceAll('`', '``')
      .replaceAll('_', '\\_')
      .replaceAll('%', '\\%') +
    '`';
}

const FALLBACK_SAMPLE_DAY_OFFSETS = [
  0,
  0,
  1,
  2,
  2,
  2,
  4,
  5,
  6,
  6,
  9,
  10,
  12,
  12,
  13,
  16,
  17,
  17,
  19,
  20,
  21,
  21,
  22,
  25,
  27,
  29,
  31,
  33,
  33,
  36,
  38,
  40,
  42,
  45,
  45,
  48,
  50,
  54,
  57,
  59,
] as const;

function deriveFallbackModelName(tableName: string): string {
  const raw = tableName.includes('__') ? tableName.split('__').at(-1) ?? tableName : tableName;
  const parts = raw
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  if (parts.length === 0) return 'ExampleRecord';
  const last = parts[parts.length - 1]!;
  if (last.length > 3 && last.endsWith('ies')) {
    parts[parts.length - 1] = `${last.slice(0, -3)}y`;
  } else if (last.length > 1 && last.endsWith('s') && !last.endsWith('ss')) {
    parts[parts.length - 1] = last.slice(0, -1);
  }
  return parts.join('');
}

function buildFallbackSampleRecords(
  modelName = 'ExampleRecord',
  anchor: Date = new Date(),
): { readonly name: string; readonly status: 'active' | 'archived'; readonly createdAt: string }[] {
  const names = [
    'Launch checklist',
    'Integration review',
    'Workspace setup',
    'Quarterly review',
    'Support follow-up',
    'Delivery preparation',
    'Platform onboarding',
    'Account review',
  ] as const;
  const instant = anchor.getTime();
  const day = Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate());
  return FALLBACK_SAMPLE_DAY_OFFSETS.map((offset, index) => {
    const status: 'active' | 'archived' = index % 3 === 2 ? 'archived' : 'active';
    const minutes = 20 * 60 + 37 - (index % 6) * 93;
    const createdAt = new Date(
      Math.min(instant, day - offset * 86_400_000 + minutes * 60_000),
    ).toISOString();
    return {
      name: index === 0 ? `Seed ${modelName}` : names[index % names.length]!,
      status,
      createdAt,
    };
  });
}

function parseMysqlVersionNum(rawVersion: string): number {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(rawVersion.trim());
  if (!m) return 0;
  return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
}

/**
 * Provision DML-only runtime roles across `postgres`, `mysql`, and `mssql`.
 * Fails closed on `sqlite` / `turso` when invoked explicitly.
 */
export async function provisionScopedRoles(
  options: ProvisionScopedRolesOptions,
): Promise<void> {
  const engine = options.engine ?? 'postgres';
  const url = await normalizeConnectionForEngine(engine, options.ownerUrl);

  if (engine === 'sqlite' || engine === 'turso') {
    throw new DbError('db.capability.unsupported', { target: options.target });
  }

  if (engine === 'mysql') {
    const runtimeUser = options.runtimeRole ?? 'netscript_app';
    const password = options.runtimePassword;
    if (!password) {
      throw new DbError('db.policy.denied', { target: options.target });
    }
    const { defineDatabase, defineDbSpace, mysql } = await import(
      '@netscript/database-drizzle-mysql'
    );
    const parsed = new URL(url);
    const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'mysql';
    const adminSpace = defineDbSpace('ns_role_admin', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [options.target]: mysql({ connection: url, max: 1 }) },
      spaces: { [options.target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_role_admin!.execute(async (d) => {
        const lockRes: unknown = await d.execute(
          sql.raw(`SELECT GET_LOCK('netscript:provision_roles', 30) AS acquired`),
        );
        const lockRows = Array.isArray(lockRes) && Array.isArray(lockRes[0])
          ? lockRes[0] as readonly { readonly acquired?: number | null }[]
          : [];
        if (Number(lockRows[0]?.acquired ?? 0) !== 1) {
          throw new DbError('db.connection.timeout', { target: options.target });
        }
        try {
          const userLit = mysqlStringLiteral(runtimeUser);
          const passLit = mysqlStringLiteral(password);
          await d.execute(
            sql.raw(`CREATE USER IF NOT EXISTS ${userLit}@'%' IDENTIFIED BY ${passLit}`),
          );
          await d.execute(sql.raw(`ALTER USER ${userLit}@'%' IDENTIFIED BY ${passLit}`));
          await d.execute(sql.raw(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${userLit}@'%'`));
          await d.execute(
            sql.raw(
              `GRANT SELECT, INSERT, UPDATE, DELETE ON ${
                quoteMysqlGrantDatabase(dbName)
              }.* TO ${userLit}@'%'`,
            ),
          );
        } finally {
          await d.execute(sql.raw(`SELECT RELEASE_LOCK('netscript:provision_roles')`)).catch(
            () => {},
          );
        }
      });
    } finally {
      await handle.close();
    }
    return;
  }

  if (engine === 'mssql') {
    const runtimeUser = options.runtimeRole ?? 'netscript_app';
    const password = options.runtimePassword;
    if (!password) {
      throw new DbError('db.policy.denied', { target: options.target });
    }
    const { defineDatabase, defineDbSpace, mssql } = await import(
      '@netscript/database-drizzle-mssql'
    );
    const adminSpace = defineDbSpace('ns_role_admin', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [options.target]: mssql({ connection: url, max: 1 }) },
      spaces: { [options.target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_role_admin!.execute(async (d) => {
        const lockRes = await d.execute(
          sql.raw(
            `DECLARE @rc INT;
             EXEC @rc = sp_getapplock @Resource = N'netscript:provision_roles', @LockMode = 'Exclusive', @LockOwner = 'Session', @LockTimeout = 30000;
             SELECT @rc AS rc;`,
          ),
        ) as { readonly recordset?: readonly { readonly rc?: number }[] };
        const rc = Number(lockRes.recordset?.[0]?.rc ?? -999);
        if (rc < 0) {
          throw new DbError(
            rc === -1 ? 'db.connection.timeout' : 'db.connection.unavailable',
            { target: options.target },
          );
        }
        try {
          const userQ = quoteMssqlIdent(runtimeUser);
          const userLit = sqlStringLiteral(runtimeUser);
          const passLit = sqlStringLiteral(password);
          await d.execute(
            sql.raw(
              `IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N${userLit})
               BEGIN
                 BEGIN TRY
                   CREATE LOGIN ${userQ} WITH PASSWORD = N${passLit}, CHECK_POLICY = OFF;
                 END TRY
                 BEGIN CATCH
                   IF ERROR_NUMBER() <> 15025 THROW;
                   ALTER LOGIN ${userQ} WITH PASSWORD = N${passLit};
                 END CATCH
               END
               ELSE
                 ALTER LOGIN ${userQ} WITH PASSWORD = N${passLit};`,
            ),
          );
          await d.execute(
            sql.raw(
              `IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N${userLit}) CREATE USER ${userQ} FOR LOGIN ${userQ}`,
            ),
          );
          for (const schemaName of options.schemas) {
            const schemaQ = quoteMssqlIdent(schemaName);
            await d.execute(
              sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::${schemaQ} TO ${userQ}`),
            );
          }
        } finally {
          await d.execute(
            sql.raw(
              `EXEC sp_releaseapplock @Resource = N'netscript:provision_roles', @LockOwner = 'Session';`,
            ),
          ).catch(() => {});
        }
      });
    } finally {
      await handle.close();
    }
    return;
  }

  const { defineDatabase, defineDbSpace, postgres } = await import(
    '@netscript/database-drizzle-postgres'
  );
  const { buildPrincipalProvisioningSql, TENANT_ROLE_NAME } = await import(
    '@netscript/database-drizzle-postgres/rls'
  );
  const parsed = new URL(url);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'postgres';
  const runtimeRole = options.runtimeRole ?? 'netscript_tenant_runtime';
  const cdcRole = options.cdcRole ??
    (options.cdcPassword !== undefined ? 'netscript_replication_reader' : undefined);
  const phase = options.phase ?? 'all';
  const adminSpace = defineDbSpace('ns_role_admin', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });

  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: url, max: 1 }) },
    spaces: { [options.target]: [adminSpace] },
  }).connect();

  try {
    await handle.transaction(async () => {
      await handle.spaces[adminSpace.id]!.execute(async (d) => {
        await d.execute(
          sql`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('netscript:provision_roles', 0))`,
        );
        if (phase === 'roles' || phase === 'all') {
          const statements = buildPrincipalProvisioningSql({
            tenantRuntimeRole: runtimeRole,
            ...(cdcRole ? { replicationReaderRole: cdcRole } : {}),
            schemas: phase === 'roles' ? [] : options.schemas,
            passwords: {
              ...(options.runtimePassword !== undefined
                ? { tenantRuntime: options.runtimePassword }
                : {}),
              ...(options.cdcPassword !== undefined
                ? { replicationReader: options.cdcPassword }
                : {}),
            },
          });
          for (const stmt of statements) await d.execute(sql.raw(stmt));
          await d.execute(
            sql.raw(
              `GRANT CONNECT ON DATABASE ${quotePgIdent(dbName)} TO ${quotePgIdent(runtimeRole)}`,
            ),
          );
          if (cdcRole) {
            await d.execute(
              sql.raw(
                `GRANT CONNECT ON DATABASE ${quotePgIdent(dbName)} TO ${quotePgIdent(cdcRole)}`,
              ),
            );
          }
        }
        if (phase === 'grants' || phase === 'all') {
          const rt = quotePgIdent(runtimeRole);
          const tenant = quotePgIdent(TENANT_ROLE_NAME);
          for (const schemaName of options.schemas) {
            const schema = quotePgIdent(schemaName);
            await d.execute(sql.raw(`CREATE SCHEMA IF NOT EXISTS ${schema}`));
            await d.execute(sql.raw(`GRANT USAGE ON SCHEMA ${schema} TO ${rt}, ${tenant}`));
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
              const cdc = quotePgIdent(cdcRole);
              await d.execute(sql.raw(`GRANT USAGE ON SCHEMA ${schema} TO ${cdc}`));
              await d.execute(
                sql.raw(
                  `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} REVOKE SELECT ON TABLES FROM ${cdc}`,
                ),
              );
              await d.execute(
                sql.raw(`
                DO $ns_cdc_grants$
                DECLARE tbl record;
                BEGIN
                  FOR tbl IN
                    SELECT c.relname AS tablename
                      FROM pg_catalog.pg_class c
                      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                     WHERE n.nspname = ${sqlStringLiteral(schemaName)}
                       AND c.relkind IN ('r', 'p')
                       AND NOT EXISTS (
                         SELECT 1
                           FROM pg_catalog.pg_publication_tables pt
                          WHERE pt.schemaname = n.nspname
                            AND pt.tablename = c.relname
                       )
                  LOOP
                    EXECUTE format('REVOKE SELECT ON TABLE %I.%I FROM %I', ${
                  sqlStringLiteral(schemaName)
                }, tbl.tablename, ${sqlStringLiteral(cdcRole)});
                  END LOOP;
                  FOR tbl IN
                    SELECT DISTINCT schemaname, tablename
                      FROM pg_catalog.pg_publication_tables
                     WHERE schemaname = ${sqlStringLiteral(schemaName)}
                  LOOP
                    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO %I', tbl.schemaname, tbl.tablename, ${
                  sqlStringLiteral(cdcRole)
                });
                  END LOOP;
                END $ns_cdc_grants$;
              `),
              );
            }
          }
          if (cdcRole) {
            const cdcMeta = await d.execute(
              sql`SELECT r.rolreplication,
                         r.rolbypassrls,
                         (EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rds_replication')
                          AND pg_catalog.pg_has_role(r.oid, 'rds_replication', 'USAGE')) AS has_rds_replication
                    FROM pg_catalog.pg_roles r
                   WHERE r.rolname = ${cdcRole}`,
            );
            const row = cdcMeta.rows[0] as {
              readonly rolreplication?: boolean;
              readonly rolbypassrls?: boolean;
              readonly has_rds_replication?: boolean;
            } | undefined;
            if (!row?.rolreplication && !row?.has_rds_replication) {
              console.warn(
                `[netscript/db] Warning: CDC role "${cdcRole}" on target "${options.target}" lacks REPLICATION (and rds_replication). Logical WAL CDC requires REPLICATION (or rds_replication on AWS RDS).`,
              );
            }
            if (!row?.rolbypassrls) {
              console.warn(
                `[netscript/db] Warning: CDC role "${cdcRole}" on target "${options.target}" lacks BYPASSRLS. CDC projections with initialSnapshot: true on RLS-enabled tables will fail closed with db.rls.snapshot_filtered until BYPASSRLS is granted (set initialSnapshot: false for WAL-only streaming).`,
              );
            }
          }
        }
      });
    }, { spaces: [adminSpace.id] });
  } finally {
    await handle.close();
  }
}

/** Run idempotent workspace seed ledger inside an owner transaction. */
export async function runWorkspaceSeed(
  options: RunWorkspaceSeedOptions,
): Promise<WorkspaceSeedOutcome> {
  const mode = options.mode ?? 'manual';
  const env = options.env ?? Deno.env.toObject();
  if (mode === 'on-empty') {
    if (env.CI === 'true') return { seeded: false, skippedReason: 'ci', insertedRows: 0 };
    if (env.NETSCRIPT_ENV === 'production') {
      return { seeded: false, skippedReason: 'production', insertedRows: 0 };
    }
  }

  const engine = options.engine ?? 'postgres';
  const schemaName = options.schemaName ?? 'app';
  const seedId = options.seedId ?? '0001_initial_records';
  const url = await normalizeConnectionForEngine(engine, options.ownerUrl);

  if (options.workspaceDir) {
    const seedScript = join(resolve(options.workspaceDir), 'scripts', 'seed.ts');
    const scriptExists = await Deno.stat(seedScript).then((s) => s.isFile).catch(() => false);
    if (scriptExists) {
      const childEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(env)) {
        if (v !== undefined) childEnv[k] = v;
      }
      childEnv.DATABASE_URL = url;
      childEnv[`ConnectionStrings__${options.target}`] = url;
      childEnv.NETSCRIPT_DB_TARGET = options.target;
      childEnv.NETSCRIPT_DB_AUTO_SEED = mode;
      const handoffDir = resolve(options.workspaceDir, '..', '..', '.netscript');
      const isFileBacked = engine === 'sqlite' ||
        (engine === 'turso' && options.tursoMode !== 'External');
      const permFlags = [
        '--allow-net',
        '--allow-env',
        '--allow-read',
        ...(isFileBacked ? ['--allow-write'] : [`--allow-write=${handoffDir}`]),
        ...(engine === 'turso' && options.tursoMode !== 'External' ? ['--allow-ffi'] : []),
        ...(engine === 'mssql' ? ['--allow-sys'] : []),
      ];
      const out = await new Deno.Command(Deno.execPath(), {
        args: ['run', ...permFlags, seedScript, '--mode', mode, '--target', options.target],
        cwd: resolve(options.workspaceDir),
        env: childEnv,
        clearEnv: true,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      if (!out.success) {
        const stderr = new TextDecoder().decode(out.stderr).trim();
        throw new Error(`Workspace seed script failed (${out.code}): ${stderr}`);
      }
      const stdout = new TextDecoder().decode(out.stdout).trim();
      const lastLine = stdout.split(/\r?\n/).filter(Boolean).at(-1) ?? '{}';
      try {
        const parsed = JSON.parse(lastLine) as Partial<WorkspaceSeedOutcome>;
        if (typeof parsed.seeded === 'boolean') {
          return {
            seeded: parsed.seeded,
            ...(parsed.skippedReason ? { skippedReason: parsed.skippedReason } : {}),
            insertedRows: typeof parsed.insertedRows === 'number' ? parsed.insertedRows : 0,
          };
        }
      } catch { /* non-JSON custom script */ }
      return { seeded: true, insertedRows: 0 };
    }
  }

  if (engine !== 'postgres') {
    return { seeded: false, insertedRows: 0 };
  }

  const { defineDatabase, defineDbSpace, postgres } = await import(
    '@netscript/database-drizzle-postgres'
  );
  const adminSpace = defineDbSpace(schemaName, {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: url, max: 1 }) },
    spaces: { [options.target]: [adminSpace] },
  }).connect();

  try {
    return await handle.transaction(async () => {
      return await handle.spaces[adminSpace.id]!.execute(async (d) => {
        await d.execute(
          sql`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('netscript:seed', 0))`,
        );
        const schemaQ = quotePgIdent(schemaName);
        const tableQ = quotePgIdent(options.tableName);
        await d.execute(
          sql.raw(`
            CREATE TABLE IF NOT EXISTS ${schemaQ}."__ns_seeds" (
              "id" text PRIMARY KEY NOT NULL,
              "applied_at" timestamptz(3) DEFAULT now() NOT NULL
            )
          `),
        );
        const recorded = await d.execute(
          sql`SELECT 1 AS ok FROM ${sql.raw(schemaQ)}."__ns_seeds" WHERE "id" = ${seedId} LIMIT 1`,
        );
        if (recorded.rows.length > 0) {
          return { seeded: false, skippedReason: 'already_seeded', insertedRows: 0 } as const;
        }
        if (mode === 'on-empty') {
          const existing = await d.execute(
            sql.raw(`SELECT 1 AS ok FROM ${schemaQ}.${tableQ} LIMIT 1`),
          );
          if (existing.rows.length > 0) {
            return { seeded: false, skippedReason: 'not_empty', insertedRows: 0 } as const;
          }
        }

        const samples = buildFallbackSampleRecords(
          deriveFallbackModelName(options.tableName),
        ).toReversed();
        for (const sample of samples) {
          await d.execute(
            sql`INSERT INTO ${sql.raw(schemaQ)}.${
              sql.raw(tableQ)
            } ("name", "status", "created_at") VALUES (${sample.name}, ${sample.status}, ${new Date(
              sample.createdAt,
            )})`,
          );
        }
        await d.execute(
          sql`INSERT INTO ${
            sql.raw(schemaQ)
          }."__ns_seeds" ("id") VALUES (${seedId}) ON CONFLICT ("id") DO NOTHING`,
        );
        return { seeded: true, insertedRows: samples.length } as const;
      });
    }, { spaces: [adminSpace.id] });
  } finally {
    await handle.close();
  }
}

/** Diagnose target engine version, role health, and Local multi-writer advisory warnings. */
export async function diagnoseDrizzleTarget(options: {
  readonly target: string;
  readonly engine?: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly writerCount?: number;
  readonly ownerUrl: string;
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly readOnly?: boolean;
  readonly roleScopedExpected: boolean;
  readonly cdcRoleExpected: boolean;
  readonly runtimeRole?: string;
  readonly cdcRole?: string;
}): Promise<DrizzleDoctorReport> {
  const engine = options.engine ?? 'postgres';
  const url = await normalizeConnectionForEngine(engine, options.ownerUrl);
  const warnings: string[] = [];

  if (engine === 'sqlite' || engine === 'turso') {
    const effectiveMode = options.mode ?? 'Local';
    if (effectiveMode === 'Local' && (options.writerCount ?? 0) > 1) {
      warnings.push(
        `Target "${options.target}" uses ${engine} Mode "Local" with ${options.writerCount} writer services/processors. ` +
          `Prefer a single writer process, Turso Mode "External", or PostgreSQL for heavy multi-process writes.`,
      );
    }
    const issues: string[] = [];
    if (engine === 'sqlite') {
      const { defineDatabase, defineDbSpace, sqlite } = await import(
        '@netscript/database-drizzle-sqlite'
      );
      const sp = defineDbSpace('ns_doctor', { schema: {}, migrations: [] });
      try {
        const handle = await defineDatabase({
          targets: {
            [options.target]: sqlite({
              connection: url,
              ...(options.readOnly ? { readOnly: true } : {}),
            }),
          },
          spaces: { [options.target]: [sp] },
        }).connect();
        try {
          const h = await handle.checkHealth();
          if (!h.healthy) issues.push(`SQLite target "${options.target}" failed health probe.`);
        } finally {
          await handle.close();
        }
      } catch (error) {
        if (options.readOnly) {
          issues.push(
            `SQLite target "${options.target}" failed read-only health probe (${
              error instanceof Error ? error.message : String(error)
            }).`,
          );
        } else {
          throw error;
        }
      }
    } else {
      const { defineDatabase, defineDbSpace, turso } = await import(
        '@netscript/database-drizzle-turso'
      );
      const sp = defineDbSpace('ns_doctor', { schema: {}, migrations: [] });
      const tursoMode = effectiveMode === 'Sync' || effectiveMode === 'External'
        ? effectiveMode
        : 'Local';
      const handle = await defineDatabase({
        targets: {
          [options.target]: turso({
            mode: tursoMode,
            connection: url,
            ...(tursoMode === 'Sync' && options.syncUrl
              ? {
                sync: {
                  remoteUrl: options.syncUrl,
                  ...(options.authToken ? { authToken: options.authToken } : {}),
                  pullOnConnect: false,
                },
              }
              : {}),
            ...(tursoMode === 'External' && options.authToken
              ? { authToken: options.authToken }
              : {}),
          }),
        },
        spaces: { [options.target]: [sp] },
      }).connect();
      try {
        const h = await handle.checkHealth();
        if (!h.healthy) issues.push(`Turso target "${options.target}" failed health probe.`);
      } finally {
        await handle.close();
      }
    }
    return {
      ok: issues.length === 0,
      target: options.target,
      engine,
      serverVersionNum: 0,
      pg18Compatible: false,
      walLevel: 'n/a',
      roleScopedExpected: false,
      runtimeRolePresent: false,
      runtimeRoleNoBypassRls: false,
      cdcRoleExpected: false,
      cdcRolePresent: false,
      cdcRoleReplication: false,
      cdcRoleBypassRls: false,
      issues,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  if (engine === 'mysql') {
    const { defineDatabase, defineDbSpace, mysql } = await import(
      '@netscript/database-drizzle-mysql'
    );
    const sp = defineDbSpace('ns_doctor', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [options.target]: mysql({ connection: url, max: 1 }) },
      spaces: { [options.target]: [sp] },
    }).connect();
    try {
      const issues: string[] = [];
      let runtimeRolePresent = false;
      let serverVersionNum = 0;
      const runtimeUser = options.runtimeRole ?? 'netscript_app';
      await handle.spaces.ns_doctor!.execute(async (d) => {
        if (options.readOnly) {
          await d.execute(sql.raw('SET SESSION TRANSACTION READ ONLY'));
        }
        const [verRows] = await d.execute(sql`SELECT VERSION() AS version`) as unknown as [
          readonly { readonly version?: unknown }[],
        ];
        const rawVer = String(verRows[0]?.version ?? '');
        serverVersionNum = parseMysqlVersionNum(rawVer);
        if (serverVersionNum < 80000) {
          issues.push(
            `MySQL server version "${rawVer || 'unknown'}" is below 8.0.0.`,
          );
        }
        if (options.roleScopedExpected) {
          const [rows] = await d.execute(
            sql`SELECT user FROM mysql.user WHERE user = ${runtimeUser} LIMIT 1`,
          ) as unknown as [unknown[]];
          runtimeRolePresent = rows.length > 0;
          if (!runtimeRolePresent) {
            issues.push(`Scoped MySQL runtime user "${runtimeUser}" is missing.`);
          }
        }
      });
      return {
        ok: issues.length === 0,
        target: options.target,
        engine,
        serverVersionNum,
        pg18Compatible: false,
        walLevel: 'n/a',
        roleScopedExpected: options.roleScopedExpected,
        runtimeRolePresent,
        runtimeRoleNoBypassRls: false,
        cdcRoleExpected: false,
        cdcRolePresent: false,
        cdcRoleReplication: false,
        cdcRoleBypassRls: false,
        issues,
      };
    } finally {
      await handle.close();
    }
  }

  if (engine === 'mssql') {
    const { defineDatabase, defineDbSpace, mssql } = await import(
      '@netscript/database-drizzle-mssql'
    );
    const sp = defineDbSpace('ns_doctor', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [options.target]: mssql({ connection: url, max: 1 }) },
      spaces: { [options.target]: [sp] },
    }).connect();
    try {
      const issues: string[] = [];
      let runtimeRolePresent = false;
      let majorVer = 0;
      const runtimeUser = options.runtimeRole ?? 'netscript_app';
      await handle.spaces.ns_doctor!.execute(async (d) => {
        const verRes = await d.execute(
          sql`SELECT CAST(SERVERPROPERTY('ProductMajorVersion') AS INT) AS major`,
        ) as { recordset?: { major?: number }[] };
        majorVer = Number(verRes.recordset?.[0]?.major ?? 0);
        if (majorVer < 16) {
          issues.push(`SQL Server major version ${majorVer} is below 16 (SQL Server 2022).`);
        }
        if (options.roleScopedExpected) {
          const roleRes = await d.execute(
            sql`SELECT name FROM sys.database_principals WHERE name = ${runtimeUser}`,
          ) as { recordset?: unknown[] };
          runtimeRolePresent = (roleRes.recordset?.length ?? 0) > 0;
          if (!runtimeRolePresent) {
            issues.push(`Scoped SQL Server runtime principal "${runtimeUser}" is missing.`);
          }
        }
      });
      return {
        ok: issues.length === 0,
        target: options.target,
        engine,
        serverVersionNum: majorVer,
        pg18Compatible: false,
        walLevel: 'n/a',
        roleScopedExpected: options.roleScopedExpected,
        runtimeRolePresent,
        runtimeRoleNoBypassRls: false,
        cdcRoleExpected: false,
        cdcRolePresent: false,
        cdcRoleReplication: false,
        cdcRoleBypassRls: false,
        issues,
      };
    } finally {
      await handle.close();
    }
  }

  const runtimeRole = options.runtimeRole ?? 'netscript_tenant_runtime';
  const cdcRole = options.cdcRole ?? 'netscript_replication_reader';
  const { defineDatabase, defineDbSpace, postgres } = await import(
    '@netscript/database-drizzle-postgres'
  );
  const adminSpace = defineDbSpace('app', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });

  const effectivePgUrl = options.readOnly ? applyReadOnlyConnectionPosture('postgres', url) : url;
  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: effectivePgUrl, max: 1 }) },
    spaces: { [options.target]: [adminSpace] },
  }).connect();

  try {
    return await handle.spaces[adminSpace.id]!.execute(async (d) => {
      const verRes = await d.execute(sql`SHOW server_version_num`);
      const walRes = await d.execute(sql`SHOW wal_level`);
      const roleRes = await d.execute(
        sql`SELECT r.rolname,
                   r.rolsuper,
                   r.rolbypassrls,
                   r.rolreplication,
                   (EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rds_replication')
                    AND pg_catalog.pg_has_role(r.oid, 'rds_replication', 'USAGE')) AS has_rds_replication
              FROM pg_catalog.pg_roles r
             WHERE r.rolname IN (${runtimeRole}, ${cdcRole})`,
      );

      const serverVersionNum = Number(
        (verRes.rows[0] as { server_version_num?: string } | undefined)?.server_version_num ?? 0,
      );
      const walLevel = String(
        (walRes.rows[0] as { wal_level?: string } | undefined)?.wal_level ?? 'unknown',
      );
      const roles = new Map<
        string,
        {
          rolsuper: boolean;
          rolbypassrls: boolean;
          rolreplication: boolean;
          hasRdsReplication: boolean;
        }
      >();
      for (const raw of roleRes.rows) {
        const row = raw as {
          rolname: string;
          rolsuper: boolean;
          rolbypassrls: boolean;
          rolreplication: boolean;
          has_rds_replication: boolean;
        };
        roles.set(String(row.rolname), {
          rolsuper: Boolean(row.rolsuper),
          rolbypassrls: Boolean(row.rolbypassrls),
          rolreplication: Boolean(row.rolreplication),
          hasRdsReplication: Boolean(row.has_rds_replication),
        });
      }

      const rt = roles.get(runtimeRole);
      const cdc = roles.get(cdcRole);
      const pg18Compatible = serverVersionNum >= 180000;
      const runtimeRolePresent = rt !== undefined;
      const runtimeRoleNoBypassRls = rt !== undefined && !rt.rolsuper && !rt.rolbypassrls;
      const cdcRolePresent = cdc !== undefined;
      const cdcRoleReplication = cdc !== undefined &&
        (cdc.rolreplication || cdc.hasRdsReplication) && !cdc.rolsuper;
      const cdcRoleBypassRls = cdc !== undefined && cdc.rolbypassrls && !cdc.rolsuper;

      const issues: string[] = [];
      let nextAction: string | undefined;

      if (!pg18Compatible) {
        issues.push(`PostgreSQL server_version_num=${serverVersionNum} is below 180000 (PG 18).`);
      }
      if (options.roleScopedExpected && !runtimeRolePresent) {
        issues.push(`Scoped runtime role "${runtimeRole}" is missing from pg_roles.`);
        nextAction =
          `Run 'netscript db migrate --db ${options.target}' (or start 'db-migrate-${options.target}' in Aspire Dashboard) to provision scoped roles.`;
      } else if (options.roleScopedExpected && !runtimeRoleNoBypassRls) {
        issues.push(`Scoped runtime role "${runtimeRole}" must be NOSUPERUSER NOBYPASSRLS.`);
        nextAction = `Run 'netscript db migrate --db ${options.target}' to repair role attributes.`;
      }
      if (options.cdcRoleExpected && (!cdcRolePresent || !cdcRoleReplication)) {
        issues.push(
          `CDC replication role "${cdcRole}" is missing or lacks REPLICATION (or rds_replication) privilege.`,
        );
        nextAction ??=
          `Run 'netscript db migrate --db ${options.target}' to provision the CDC role.`;
      }
      if (options.cdcRoleExpected && cdcRolePresent && !cdcRoleBypassRls) {
        warnings.push(
          `CDC replication role "${cdcRole}" lacks BYPASSRLS; projections with initialSnapshot: true on RLS-enabled tables will fail closed with db.rls.snapshot_filtered until BYPASSRLS is granted.`,
        );
      }
      if (options.cdcRoleExpected && cdcRolePresent) {
        const missingSelectRes = await d.execute(
          sql`SELECT DISTINCT pt.schemaname, pt.tablename
                FROM pg_catalog.pg_publication_tables pt
                JOIN pg_catalog.pg_namespace n ON n.nspname = pt.schemaname
                JOIN pg_catalog.pg_class c
                  ON c.relnamespace = n.oid AND c.relname = pt.tablename
               WHERE pt.schemaname NOT IN ('pg_catalog', 'information_schema')
                 AND NOT pg_catalog.has_table_privilege(${cdcRole}, c.oid, 'SELECT')
               ORDER BY pt.schemaname, pt.tablename`,
        );
        if (missingSelectRes.rows.length > 0) {
          const tables = missingSelectRes.rows
            .map((r) => {
              const row = r as { schemaname: string; tablename: string };
              return `${row.schemaname}.${row.tablename}`;
            })
            .join(', ');
          warnings.push(
            `CDC replication role "${cdcRole}" lacks SELECT on published table(s): ${tables}. Run 'netscript db migrate --db ${options.target}' after creating or updating publications to grant SELECT.`,
          );
        }
      }
      if (options.cdcRoleExpected && walLevel !== 'logical') {
        issues.push(`wal_level is "${walLevel}" but CDC requires "logical".`);
      }

      return {
        ok: issues.length === 0,
        target: options.target,
        engine,
        serverVersionNum,
        pg18Compatible,
        walLevel,
        roleScopedExpected: options.roleScopedExpected,
        runtimeRolePresent,
        runtimeRoleNoBypassRls,
        cdcRoleExpected: options.cdcRoleExpected,
        cdcRolePresent,
        cdcRoleReplication,
        cdcRoleBypassRls,
        issues,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(nextAction ? { nextAction } : {}),
      };
    });
  } finally {
    await handle.close();
  }
}
