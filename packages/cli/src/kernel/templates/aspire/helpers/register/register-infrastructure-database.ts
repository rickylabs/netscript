/**
 * Database registration codegen for `.helpers/register-infrastructure.mts`.
 *
 * Handles Aspire 17 container and external database resources, isolated-start
 * data-mount suppression, logical WAL arguments, explicit-start PgWeb default,
 * three-principal role-scoped `refExpr` connection strings, and all four
 * `AutoMigrate` policies (`on-start`, `watch`, `explicit`, `off`).
 *
 * @module
 */

import { DbError } from '@netscript/database/contracts';
import type { DatabaseEntry } from '@netscript/aspire/types';
import { resolveDatabaseWritePaths } from './database-permissions.ts';

/** Maps container database engine names to Aspire SDK builder methods. */
const DB_ENGINE_METHODS: Readonly<Record<string, string>> = {
  Postgres: 'addPostgres',
  Mysql: 'addMySql',
  Mssql: 'addSqlServer',
};

const MSSQL_CONTAINER_IMAGE = 'mssql/server';
const MSSQL_CONTAINER_TAG = '2022-latest';
const MIGRATOR_PERMISSIONS = [
  '--allow-net',
  '--allow-env',
  '--allow-read',
  '--allow-write=.netscript',
] as const;

/** Aggregated codegen output and import requirements for all configured databases. */
export interface DatabaseRegistrationOutput {
  readonly blocks: readonly string[];
  readonly usesIsolatedStart: boolean;
  readonly usesContainerLifetime: boolean;
  readonly usesEndpointProperty: boolean;
  readonly usesRefExpr: boolean;
  readonly usesDenoNodeModulesDirMode: boolean;
  readonly usesListenerReadiness: boolean;
  readonly usesPostgresCredentialReadiness: boolean;
  readonly usesEnsureDatabasePassword: boolean;
  readonly usesResolvedDataPath: boolean;
  readonly usesApplyDenoPermissions: boolean;
  readonly usesResolveWorkspacePath: boolean;
  readonly usesResolveOptionalHostEnv: boolean;
}

/** Generate Aspire registration blocks and import needs for every configured database. */
export function buildDatabaseRegistrationBlocks(
  databases: Record<string, DatabaseEntry>,
  hasLegacyPrismaStudio: boolean,
): DatabaseRegistrationOutput {
  const entries = Object.entries(databases);
  const blocks: string[] = [];

  let usesIsolatedStart = false;
  let usesContainerLifetime = false;
  let usesEndpointProperty = false;
  let usesRefExpr = false;
  let usesDenoNodeModulesDirMode = false;
  let usesListenerReadiness = false;
  let usesPostgresCredentialReadiness = false;
  let usesEnsureDatabasePassword = false;
  let usesResolvedDataPath = false;
  let usesApplyDenoPermissions = false;
  let usesResolveWorkspacePath = false;
  let usesResolveOptionalHostEnv = false;

  for (const [databaseIndex, [name, entry]] of entries.entries()) {
    const id = `db_${databaseIndex}`;
    const mode = entry.Mode ??
      (entry.Engine === 'Turso' || entry.Engine === 'Sqlite' ? 'Local' : 'Container');

    if (entry.Engine === 'Turso' && mode === 'Container') {
      throw new DbError('db.capability.unsupported', { target: name });
    }
    if (mode === 'Sync' && entry.Engine !== 'Turso') {
      throw new DbError('db.capability.unsupported', { target: name });
    }
    if (mode === 'Local' && entry.Engine !== 'Sqlite' && entry.Engine !== 'Turso') {
      throw new DbError('db.capability.unsupported', { target: name });
    }

    if (entry.Studio === 'drizzle-studio') {
      throw new DbError('db.capability.unsupported', { target: name });
    }

    if (entry.Engine === 'Sqlite') {
      usesResolvedDataPath = true;
      const sqlitePath = entry.DataPath ?? entry.DatabaseName ??
        `${name}.sqlite`;
      const lines: string[] = [
        `  // database ${databaseIndex} (Sqlite, resolved file-backed resource)`,
        `  const ${id} = await builder.addParameter(${JSON.stringify(name)}, {`,
        `    value: resolveDataPath(appHostDir, ${JSON.stringify(sqlitePath)}, ${
          JSON.stringify(name)
        }),`,
        `    secret: false,`,
        `  });`,
        `  databases.set(${JSON.stringify(name)}, ${id});`,
      ];
      if (hasAutoMigrateResource(entry)) {
        usesDenoNodeModulesDirMode = true;
        usesApplyDenoPermissions = true;
        usesResolveWorkspacePath = true;
        appendAutoMigrateLines(lines, id, name, entry, false, false);
      }
      blocks.push(lines.join('\n'));
      continue;
    }

    if (entry.Engine === 'Turso' && mode !== 'External') {
      usesResolvedDataPath = true;
      const tursoPath = entry.DataPath ?? entry.DatabaseName ??
        `${name}.db`;
      const lines: string[] = [
        `  // database ${databaseIndex} (Turso, ${mode} file-backed resource)`,
        `  const ${id} = await builder.addParameter(${JSON.stringify(name)}, {`,
        `    value: resolveDataPath(appHostDir, ${JSON.stringify(tursoPath)}, ${
          JSON.stringify(name)
        }),`,
        `    secret: false,`,
        `  });`,
        `  databases.set(${JSON.stringify(name)}, ${id});`,
      ];
      if (hasAutoMigrateResource(entry)) {
        usesDenoNodeModulesDirMode = true;
        usesApplyDenoPermissions = true;
        usesResolveWorkspacePath = true;
        usesResolveOptionalHostEnv = true;
        appendAutoMigrateLines(lines, id, name, entry, false, false);
      }
      blocks.push(lines.join('\n'));
      continue;
    }

    if (mode === 'External') {
      const lines: string[] = [
        `  // database ${databaseIndex} (External)`,
        `  const ${id} = await builder.addConnectionString(${JSON.stringify(name)});`,
        `  databases.set(${JSON.stringify(name)}, ${id});`,
        `  databaseConnectionStrings.set(`,
        `    ${JSON.stringify(name)},`,
        `    async () => {`,
        `      const value = await builder.getConfiguration().getConnectionString(${
          JSON.stringify(name)
        });`,
        `      if (!value) {`,
        `        throw new Error(${
          JSON.stringify(
            `Connection string for database '${name}' is not configured.`,
          )
        });`,
        `      }`,
        `      return value;`,
        `    },`,
        `  );`,
      ];
      if (hasAutoMigrateResource(entry)) {
        usesDenoNodeModulesDirMode = true;
        usesApplyDenoPermissions = true;
        usesResolveWorkspacePath = true;
        if (entry.Engine === 'Turso') usesResolveOptionalHostEnv = true;
        appendAutoMigrateLines(lines, id, name, entry, false, false);
      }
      blocks.push(lines.join('\n'));
      continue;
    }

    const method = DB_ENGINE_METHODS[entry.Engine] ?? 'addConnectionString';
    const isPostgres = entry.Engine === 'Postgres';
    const isServerEngine = isPostgres || entry.Engine === 'Mysql' ||
      entry.Engine === 'Mssql';
    const hasCdc = isPostgres && (entry.CdcProjections ?? 0) > 0;
    const isRoleScoped = isServerEngine && entry.RoleScoped === true;
    const emitPgWeb = isPostgres &&
      (entry.Studio === 'pgweb' ||
        (entry.Studio === undefined && !hasLegacyPrismaStudio));

    if (entry.Persistent || entry.DataPath !== undefined) {
      usesIsolatedStart = true;
    }
    if (entry.Persistent) {
      usesContainerLifetime = true;
    }
    if (entry.DataPath !== undefined) {
      usesResolvedDataPath = true;
    }
    if (isServerEngine) {
      usesEnsureDatabasePassword = true;
      usesListenerReadiness = true;
    }
    if (isPostgres) {
      usesPostgresCredentialReadiness = true;
    }
    if (isRoleScoped) {
      usesEndpointProperty = true;
      usesRefExpr = true;
    }

    const lines: string[] = [];
    lines.push(`  // database ${databaseIndex} (Container)`);

    if (isServerEngine) {
      const passwordCall = entry.Engine === 'Mssql'
        ? `ensureDatabasePassword(appHostDir, ${JSON.stringify(name)}, { requireComplexity: true })`
        : `ensureDatabasePassword(appHostDir, ${JSON.stringify(name)})`;
      lines.push(`  const ${id}_password_value = ${passwordCall};`);
      lines.push(
        `  const ${id}_password = await builder.addParameter(${
          JSON.stringify(`${name}-password`)
        }, {`,
      );
      lines.push(`    value: ${id}_password_value,`);
      lines.push(`    secret: true,`);
      lines.push(`  });`);
    }

    if (isRoleScoped) {
      const runtimePwCall = entry.Engine === 'Mssql'
        ? `ensureDatabasePassword(appHostDir, ${
          JSON.stringify(`${name}-runtime`)
        }, { requireComplexity: true })`
        : `ensureDatabasePassword(appHostDir, ${JSON.stringify(`${name}-runtime`)})`;
      lines.push(
        `  const ${id}_runtime_password_value = ${runtimePwCall};`,
      );
      lines.push(
        `  const ${id}_runtime_password = await builder.addParameter(${
          JSON.stringify(`${name}-runtime-password`)
        }, {`,
      );
      lines.push(`    value: ${id}_runtime_password_value,`);
      lines.push(`    secret: true,`);
      lines.push(`  });`);
      if (hasCdc) {
        lines.push(
          `  const ${id}_cdc_password_value = ensureDatabasePassword(appHostDir, ${
            JSON.stringify(`${name}-cdc`)
          });`,
        );
        lines.push(
          `  const ${id}_cdc_password = await builder.addParameter(${
            JSON.stringify(`${name}-cdc-password`)
          }, {`,
        );
        lines.push(`    value: ${id}_cdc_password_value,`);
        lines.push(`    secret: true,`);
        lines.push(`  });`);
      }
    }

    const serverCreateLines: string[] = [];
    if (isServerEngine) {
      serverCreateLines.push(`builder.${method}(${JSON.stringify(name)}, {`);
      if (entry.Port !== undefined) {
        serverCreateLines.push(`    port: ${entry.Port},`);
      }
      serverCreateLines.push(`    password: ${id}_password,`);
      serverCreateLines.push(`  })`);
    } else {
      serverCreateLines.push(`builder.${method}(${JSON.stringify(name)})`);
    }

    const chainLines: string[] = [];
    if (entry.Persistent) {
      chainLines.push(
        `    // Isolated starts randomize ports, so a configured-persistent container must remain session-scoped.`,
      );
      chainLines.push(
        `    .withLifetime(isolatedStart ? ContainerLifetime.Session : ContainerLifetime.Persistent)`,
      );
    }
    if (entry.Engine === 'Mssql') {
      chainLines.push(`    .withImage('${MSSQL_CONTAINER_IMAGE}')`);
      chainLines.push(
        `    .withImageTag(${JSON.stringify(entry.ImageTag ?? MSSQL_CONTAINER_TAG)})`,
      );
      chainLines.push(`    .withEnvironment('ACCEPT_EULA', 'Y')`);
      chainLines.push(
        `    .withEnvironment('SA_PASSWORD', ${id}_password_value)`,
      );
      chainLines.push(
        `    .withEnvironment('MSSQL_SA_PASSWORD', ${id}_password_value)`,
      );
    }
    if (hasCdc) {
      const slots = Math.max(10, (entry.CdcProjections ?? 0) * 2 + 4);
      const args = [
        '-c',
        'wal_level=logical',
        '-c',
        `max_replication_slots=${slots}`,
        '-c',
        `max_wal_senders=${slots}`,
      ];
      chainLines.push(`    .withArgs(${JSON.stringify(args)})`);
    }
    if (isServerEngine) {
      chainLines.push(`    .withRepl()`);
    }
    if (emitPgWeb) {
      chainLines.push(
        `    .withPgWeb({ containerName: ${
          JSON.stringify(`${name}-pgweb`)
        }, configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })`,
      );
    }

    if (entry.DataPath !== undefined) {
      lines.push(`  let ${id}_server_promise = ${serverCreateLines[0]}`);
      for (const line of serverCreateLines.slice(1)) lines.push(`  ${line}`);
      for (const line of chainLines) lines.push(line);
      lines[lines.length - 1] = `${lines[lines.length - 1]};`;
      lines.push(`  if (!isolatedStart) {`);
      lines.push(`    ${id}_server_promise = ${id}_server_promise`);
      lines.push(
        `      .withDataBindMount(resolveDataPath(appHostDir, ${JSON.stringify(entry.DataPath)}, ${
          JSON.stringify(name)
        }));`,
      );
      lines.push(`  }`);
      lines.push(`  const ${id}_server = await ${id}_server_promise;`);
    } else {
      lines.push(`  const ${id}_server = await ${serverCreateLines[0]}`);
      for (const line of serverCreateLines.slice(1)) lines.push(`  ${line}`);
      for (const line of chainLines) lines.push(line);
      lines[lines.length - 1] = `${lines[lines.length - 1]};`;
    }

    if (isServerEngine) {
      const healthCheckKey = `${name}_listener`;
      lines.push(
        `  builder.addHealthCheck(${JSON.stringify(healthCheckKey)}, async () => {`,
      );
      lines.push(`    return await createEndpointListenerReadinessCheck({`);
      lines.push(`      kind: ${JSON.stringify(entry.Engine.toLowerCase())},`);
      lines.push(`      endpoint: () => ${id}_server.getEndpoint('tcp'),`);
      lines.push(`      containerBacked: true,`);
      lines.push(`    })();`);
      lines.push(`  });`);
      lines.push(
        `  await ${id}_server.withHealthCheck(${JSON.stringify(healthCheckKey)});`,
      );
    }
    if (isPostgres) {
      appendPostgresCredentialReadinessLines(lines, id, name);
    }

    if (entry.DatabaseName) {
      lines.push(
        `  const ${id} = await ${id}_server.addDatabase(${JSON.stringify(entry.DatabaseName)});`,
      );
    } else {
      lines.push(`  const ${id} = ${id}_server;`);
    }

    if (isRoleScoped) {
      const dbName = entry.DatabaseName ?? name;
      lines.push(
        `  const ${id}_tcpEndpoint = await ${id}_server.getEndpoint('tcp');`,
      );
      lines.push(
        `  const ${id}_tcpHost = await ${id}_tcpEndpoint.property(EndpointProperty.Host);`,
      );
      lines.push(
        `  const ${id}_tcpPort = await ${id}_tcpEndpoint.property(EndpointProperty.Port);`,
      );
      if (entry.Engine === 'Postgres') {
        lines.push(
          `  const ${id}_runtime_conn = refExpr\`postgresql://netscript_tenant_runtime:\${${id}_runtime_password}@\${${id}_tcpHost}:\${${id}_tcpPort}/${dbName}\`;`,
        );
      } else if (entry.Engine === 'Mysql') {
        lines.push(
          `  const ${id}_runtime_conn = refExpr\`mysql://netscript_app:\${${id}_runtime_password}@\${${id}_tcpHost}:\${${id}_tcpPort}/${dbName}?sslMode=required\`;`,
        );
      } else if (entry.Engine === 'Mssql') {
        lines.push(
          `  const ${id}_runtime_conn = refExpr\`Server=\${${id}_tcpHost},\${${id}_tcpPort};Database=${dbName};User ID=netscript_app;Password=\${${id}_runtime_password};Encrypt=true;TrustServerCertificate=true\`;`,
        );
      }
      lines.push(
        `  databaseRuntimeConnectionStrings.set(${JSON.stringify(name)}, ${id}_runtime_conn);`,
      );
      if (hasCdc) {
        lines.push(
          `  const ${id}_cdc_conn = refExpr\`postgresql://netscript_replication_reader:\${${id}_cdc_password}@\${${id}_tcpHost}:\${${id}_tcpPort}/${dbName}\`;`,
        );
        lines.push(
          `  databaseReplicationConnectionStrings.set(${JSON.stringify(name)}, ${id}_cdc_conn);`,
        );
      }
      lines.push(
        `  databaseRoleProvisioningParams.set(${
          JSON.stringify(name)
        }, { runtimePassword: ${id}_runtime_password${
          hasCdc ? `, cdcPassword: ${id}_cdc_password` : ''
        } });`,
      );
    }

    lines.push(`  databases.set(${JSON.stringify(name)}, ${id});`);

    if (hasAutoMigrateResource(entry)) {
      usesDenoNodeModulesDirMode = true;
      usesApplyDenoPermissions = true;
      usesResolveWorkspacePath = true;
      appendAutoMigrateLines(lines, id, name, entry, isRoleScoped, hasCdc);
    }

    blocks.push(lines.join('\n'));
  }

  return {
    blocks,
    usesIsolatedStart,
    usesContainerLifetime,
    usesEndpointProperty,
    usesRefExpr,
    usesDenoNodeModulesDirMode,
    usesListenerReadiness,
    usesPostgresCredentialReadiness,
    usesEnsureDatabasePassword,
    usesResolvedDataPath,
    usesApplyDenoPermissions,
    usesResolveWorkspacePath,
    usesResolveOptionalHostEnv,
  };
}

function hasAutoMigrateResource(entry: DatabaseEntry): boolean {
  return entry.AutoMigrate === 'on-start' ||
    entry.AutoMigrate === 'watch' ||
    entry.AutoMigrate === 'explicit';
}

function appendPostgresCredentialReadinessLines(
  lines: string[],
  id: string,
  name: string,
): void {
  const healthCheckKey = `${name}_auth`;
  lines.push(
    `  builder.addHealthCheck(${
      JSON.stringify(healthCheckKey)
    }, createPostgresCredentialReadinessCheck({`,
  );
  lines.push(`    endpoint: () => ${id}_server.getEndpoint('tcp'),`);
  lines.push(`    password: ${id}_password_value,`);
  lines.push(`  }));`);
  lines.push(
    `  await ${id}_server.withHealthCheck(${JSON.stringify(healthCheckKey)});`,
  );
}

function buildMigratorPermissionExprs(entry: DatabaseEntry, name: string): readonly string[] {
  const exprs: string[] = [
    ...MIGRATOR_PERMISSIONS.map((flag) =>
      flag.startsWith('--allow-write=')
        ? `\`--allow-write=\${resolveWorkspacePath(appHostDir, ${
          JSON.stringify(flag.slice('--allow-write='.length))
        })}\``
        : JSON.stringify(flag)
    ),
  ];
  const mode = entry.Mode ??
    (entry.Engine === 'Turso' || entry.Engine === 'Sqlite' ? 'Local' : 'Container');
  if (entry.Engine === 'Turso' && mode !== 'External') {
    exprs.push(JSON.stringify('--allow-ffi'));
  }
  if (entry.Engine === 'Mssql') {
    exprs.push(JSON.stringify('--allow-sys=hostname,osRelease'));
  }
  const seenDirs = new Set<string>(['.netscript']);
  for (const dir of resolveDatabaseWritePaths(entry, name)) {
    if (seenDirs.has(dir)) continue;
    seenDirs.add(dir);
    exprs.push(`\`--allow-write=\${resolveWorkspacePath(appHostDir, ${JSON.stringify(dir)})}\``);
  }
  return exprs;
}

function appendAutoMigrateLines(
  lines: string[],
  id: string,
  name: string,
  entry: DatabaseEntry,
  isRoleScoped: boolean,
  hasCdc: boolean,
): void {
  const engineSubdir = entry.Engine.toLowerCase();
  const envKey = `${toEnvPrefix(name)}_URI`;
  const autoSeed = entry.AutoSeed ?? 'manual';
  const migrateName = `db-migrate-${name}`;
  const migratorPermExprs = buildMigratorPermissionExprs(entry, name);
  const mode = entry.Mode ??
    (entry.Engine === 'Turso' || entry.Engine === 'Sqlite' ? 'Local' : 'Container');
  const isFileParam = entry.Engine === 'Sqlite' ||
    (entry.Engine === 'Turso' && mode !== 'External');

  lines.push(
    `  const ${id}_migrate_workdir = resolveWorkspacePath(appHostDir, ${
      JSON.stringify(`database/${engineSubdir}`)
    });`,
  );
  lines.push(
    `  const ${id}_migrate_perms = [${migratorPermExprs.join(', ')}];`,
  );
  lines.push(
    `  const ${id}_migrate = builder.addDenoApp(${
      JSON.stringify(migrateName)
    }, ${id}_migrate_workdir, 'scripts/migrate.ts');`,
  );
  lines.push(
    `  await applyDenoPermissions(${id}_migrate, ${id}_migrate_perms);`,
  );
  lines.push(
    `  await ${id}_migrate.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });`,
  );
  lines.push(
    `  await ${id}_migrate.withDenoRuntimeArgs(['--minimum-dependency-age=0']);`,
  );
  lines.push(
    `  await ${id}_migrate.withEnvironment(${
      JSON.stringify(`ConnectionStrings__${name}`)
    }, ${id});`,
  );
  lines.push(`  await ${id}_migrate.withEnvironment('DATABASE_URL', ${id});`);
  lines.push(
    `  await ${id}_migrate.withEnvironment(${JSON.stringify(envKey)}, ${id});`,
  );
  lines.push(
    `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_TARGET', ${JSON.stringify(name)});`,
  );
  lines.push(
    `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_AUTO_SEED', ${JSON.stringify(autoSeed)});`,
  );
  if (entry.Engine === 'Turso') {
    lines.push(
      `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_TURSO_MODE', ${JSON.stringify(mode)});`,
    );
    if (entry.SyncUrlEnv) {
      lines.push(
        `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_SYNC_URL_ENV', ${
          JSON.stringify(entry.SyncUrlEnv)
        });`,
      );
    }
    lines.push(
      `  const ${id}_sync_url = resolveOptionalHostEnv(${
        entry.SyncUrlEnv ? JSON.stringify(entry.SyncUrlEnv) : 'undefined'
      }, 'TURSO_DATABASE_URL');`,
    );
    lines.push(
      `  if (${id}_sync_url) await ${id}_migrate.withEnvironment('NETSCRIPT_DB_SYNC_URL', ${id}_sync_url);`,
    );
    if (entry.AuthTokenEnv) {
      lines.push(
        `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_AUTH_TOKEN_ENV', ${
          JSON.stringify(entry.AuthTokenEnv)
        });`,
      );
    }
    lines.push(
      `  const ${id}_auth_token = resolveOptionalHostEnv(${
        entry.AuthTokenEnv ? JSON.stringify(entry.AuthTokenEnv) : 'undefined'
      }, 'TURSO_AUTH_TOKEN');`,
    );
    lines.push(
      `  if (${id}_auth_token) await ${id}_migrate.withEnvironment('NETSCRIPT_DB_AUTH_TOKEN', ${id}_auth_token);`,
    );
  }
  if (isRoleScoped) {
    lines.push(
      `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_ROLE_SCOPED', 'true');`,
    );
    lines.push(
      `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_RUNTIME_PASSWORD', ${id}_runtime_password);`,
    );
    if (hasCdc) {
      lines.push(
        `  await ${id}_migrate.withEnvironment('NETSCRIPT_DB_CDC_PASSWORD', ${id}_cdc_password);`,
      );
    }
  }
  if (!isFileParam) {
    lines.push(`  await ${id}_migrate.withReference(${id}).waitFor(${id});`);
  }

  if (entry.AutoMigrate === 'explicit') {
    lines.push(`  await ${id}_migrate.withExplicitStart();`);
  } else {
    lines.push(
      `  databaseStartupMigrators.set(${JSON.stringify(name)}, ${id}_migrate);`,
    );
  }

  if (entry.AutoMigrate === 'watch') {
    const watchName = `db-watch-${name}`;
    lines.push(
      `  const ${id}_watch = builder.addDenoApp(${
        JSON.stringify(watchName)
      }, ${id}_migrate_workdir, 'scripts/migrate.ts');`,
    );
    lines.push(
      `  await applyDenoPermissions(${id}_watch, ['--watch', ...${id}_migrate_perms]);`,
    );
    lines.push(
      `  await ${id}_watch.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });`,
    );
    lines.push(
      `  await ${id}_watch.withDenoRuntimeArgs(['--minimum-dependency-age=0']);`,
    );
    lines.push(
      `  await ${id}_watch.withEnvironment(${
        JSON.stringify(`ConnectionStrings__${name}`)
      }, ${id});`,
    );
    lines.push(`  await ${id}_watch.withEnvironment('DATABASE_URL', ${id});`);
    lines.push(
      `  await ${id}_watch.withEnvironment(${JSON.stringify(envKey)}, ${id});`,
    );
    lines.push(
      `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_TARGET', ${JSON.stringify(name)});`,
    );
    lines.push(
      `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_AUTO_SEED', 'manual');`,
    );
    if (entry.Engine === 'Turso') {
      lines.push(
        `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_TURSO_MODE', ${JSON.stringify(mode)});`,
      );
      if (entry.SyncUrlEnv) {
        lines.push(
          `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_SYNC_URL_ENV', ${
            JSON.stringify(entry.SyncUrlEnv)
          });`,
        );
      }
      lines.push(
        `  if (${id}_sync_url) await ${id}_watch.withEnvironment('NETSCRIPT_DB_SYNC_URL', ${id}_sync_url);`,
      );
      if (entry.AuthTokenEnv) {
        lines.push(
          `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_AUTH_TOKEN_ENV', ${
            JSON.stringify(entry.AuthTokenEnv)
          });`,
        );
      }
      lines.push(
        `  if (${id}_auth_token) await ${id}_watch.withEnvironment('NETSCRIPT_DB_AUTH_TOKEN', ${id}_auth_token);`,
      );
    }
    if (isRoleScoped) {
      lines.push(
        `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_ROLE_SCOPED', 'true');`,
      );
      lines.push(
        `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_RUNTIME_PASSWORD', ${id}_runtime_password);`,
      );
      if (hasCdc) {
        lines.push(
          `  await ${id}_watch.withEnvironment('NETSCRIPT_DB_CDC_PASSWORD', ${id}_cdc_password);`,
        );
      }
    }
    if (isFileParam) {
      lines.push(`  await ${id}_watch.waitForCompletion(${id}_migrate);`);
    } else {
      lines.push(
        `  await ${id}_watch.withReference(${id}).waitForCompletion(${id}_migrate);`,
      );
    }
  }
}

function toEnvPrefix(configKey: string): string {
  return configKey.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '')
    .toUpperCase();
}
