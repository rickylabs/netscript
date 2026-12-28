/**
 * @module kernel/adapters/database/drizzle/control-plane-adapter
 *
 * Bridges `@netscript/database-drizzle/control-plane` and lazy per-engine
 * `@netscript/database-drizzle-{postgres,mysql,mssql,sqlite,turso}/migrations`
 * for all Drizzle CLI operations (`plan`, `generate`, `migrate`, `reset`,
 * `push`, `pull`, `check`, `dto-emit`, `sync`).
 */

import { basename, dirname, join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import {
  emitDto,
  type KitResult,
  normalizePull,
  recordMigrations,
  runKit,
  type WireFields,
} from '@netscript/database-drizzle/control-plane';
import type { DbEngine } from '../../../domain/db-engine.ts';
import type { CatalogDifference } from '../../../application/database/adopt-schema-plan.ts';
import { inspectDrizzleWorkspace } from './db-check-fast-path.ts';
import { normalizeGeneratedMigrationSql, parseMigrationsModule } from './fast-schema-parser.ts';
import { drizzleTargetEnvKey } from '../../../templates/drizzle/generate-drizzle-config.ts';
import {
  buildMatchesCatalogCallback,
  type ExpectedSpaceCatalog,
  joinMigrations,
  loadWorkspaceSpaces,
  parseExpectedCatalogFromDdl,
} from './catalog-matcher.ts';
import { readKitSnapshotCatalog } from './kit-snapshot.ts';
import {
  applyReadOnlyConnectionPosture,
  createMigrationPortForEngine,
  normalizeConnectionForEngine,
} from './dialect-port-loader.ts';
import { applyLatestMigrationPlan } from './migration-apply.ts';

export { applyLatestMigrationPlan, normalizeGeneratedMigrationSql };

export {
  buildMatchesCatalogCallback,
  type ExpectedSpaceCatalog,
  type LoadedWorkspaceSpace,
  loadWorkspaceSpaces,
  normalizePgTypeName,
  parseExpectedCatalogFromDdl,
  parseExpectedCatalogFromSnapshot,
} from './catalog-matcher.ts';
export {
  applyReadOnlyConnectionPosture,
  runDrizzleTursoSync as runDrizzleSync,
} from './dialect-port-loader.ts';

/** Read the current process environment via kernel adapter boundary. */
export function readProcessEnv(): Readonly<Record<string, string | undefined>> {
  return Deno.env.toObject();
}

/** Resolve and confine a candidate path inside `rootDir` using canonical realpaths. */
export async function confinePathInsideRoot(
  rootDir: string,
  candidatePath: string,
): Promise<string> {
  const realRoot = await Deno.realPath(resolve(rootDir));
  const resolvedCandidate = resolve(realRoot, candidatePath);
  const realCandidate = await resolveRealPathRefusingSymlinks(resolvedCandidate);
  const normalizedRoot = realRoot.endsWith('/') ? realRoot : `${realRoot}/`;
  if (realCandidate !== realRoot && !realCandidate.startsWith(normalizedRoot)) {
    throw new DbError('db.policy.denied', { target: candidatePath });
  }
  return realCandidate;
}

async function resolveRealPathRefusingSymlinks(absPath: string): Promise<string> {
  try {
    const info = await Deno.lstat(absPath);
    if (info.isSymlink) {
      throw new DbError('db.policy.denied', { target: absPath });
    }
    return await Deno.realPath(absPath);
  } catch (error) {
    if (error instanceof DbError) throw error;
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    let cursor = dirname(absPath);
    const tail = [basename(absPath)];
    while (true) {
      try {
        const st = await Deno.lstat(cursor);
        if (st.isSymlink) {
          throw new DbError('db.policy.denied', { target: absPath });
        }
        const realBase = await Deno.realPath(cursor);
        return resolve(realBase, ...tail.reverse());
      } catch (inner) {
        if (inner instanceof DbError) throw inner;
        if (!(inner instanceof Deno.errors.NotFound)) throw inner;
        const parent = dirname(cursor);
        if (parent === cursor) {
          throw new DbError('db.policy.denied', { target: absPath });
        }
        tail.push(basename(cursor));
        cursor = parent;
      }
    }
  }
}

/**
 * Confine a `db pull --stage-dir` path strictly inside `<realProjectRoot>/.netscript/scratch/db-pull/<stageId>`.
 * Rejects symlinks, parent escapes, workspace source paths, and the bare scratch root itself.
 */
export async function confineStageDirInsideScratch(
  projectRoot: string,
  stageDir: string,
): Promise<string> {
  const realRoot = await Deno.realPath(resolve(projectRoot));
  const scratchRoot = join(realRoot, '.netscript', 'scratch', 'db-pull');
  const resolvedStage = resolve(realRoot, stageDir);
  const realStage = await resolveRealPathRefusingSymlinks(resolvedStage);
  const normalizedScratch = scratchRoot.endsWith('/') ? scratchRoot : `${scratchRoot}/`;
  if (realStage === scratchRoot || !realStage.startsWith(normalizedScratch)) {
    throw new DbError('db.policy.denied', { target: stageDir });
  }
  return realStage;
}

/** Fail closed when both `--db` and `--target` are supplied with conflicting values. */
export function assertNoConflictingTargetFlags(
  db?: string,
  target?: string,
): string | undefined {
  if (db !== undefined && target !== undefined && db !== target) {
    throw new DbError('db.policy.denied', { target: `${db}!=${target}` });
  }
  return target ?? db;
}

/** Derive a deterministic, credential-free physical target fingerprint for approval binding. */
export function computePhysicalTargetFingerprint(
  engine: DbEngine,
  connectionUrl?: string,
  fallbackTarget = 'main',
): string {
  const trimmed = connectionUrl?.trim();
  if (!trimmed) return `${engine}://${fallbackTarget}`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
      const host = parsed.hostname.toLowerCase();
      const port = parsed.port ? `:${parsed.port}` : '';
      const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      return `${scheme}://${host}${port}${path}`;
    } catch {
      return `${engine}://${fallbackTarget}`;
    }
  }
  if (trimmed.includes('=') && trimmed.includes(';')) {
    const fields = new Map<string, string>();
    for (const part of trimmed.split(';')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const key = part.slice(0, eq).trim().toLowerCase();
      const value = part.slice(eq + 1).trim();
      if (key && value) fields.set(key, value);
    }
    const rawHost = fields.get('host') ?? fields.get('server') ?? fields.get('data source') ??
      fallbackTarget;
    const hostParts = rawHost.split(',');
    const host = (hostParts[0] ?? fallbackTarget).toLowerCase();
    const port = fields.get('port') ?? hostParts[1]?.trim();
    const database = fields.get('database') ?? fields.get('initial catalog') ?? fallbackTarget;
    return `${engine}://${host}${port ? `:${port}` : ''}/${database}`;
  }
  const stripped = trimmed.replace(/^file:/, '');
  return `${engine}://${stripped}`;
}

function assertStageRelativePath(relPath: string): void {
  if (
    relPath.length === 0 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    relPath.startsWith('/') ||
    /^[a-zA-Z]:/.test(relPath)
  ) {
    throw new DbError('db.policy.denied', { target: relPath });
  }
  const segments = relPath.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new DbError('db.policy.denied', { target: relPath });
  }
}

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

function inferEngine(workspaceDir: string, explicit?: DbEngine): DbEngine {
  if (explicit) return explicit;
  const dir = basename(resolve(workspaceDir)).toLowerCase();
  if (dir === 'mysql' || dir === 'mssql' || dir === 'sqlite' || dir === 'turso') return dir;
  return 'postgres';
}

/** Resolved runtime context for executing Drizzle CLI verbs against a project root. */
export interface DrizzleCliContext {
  readonly projectRoot: string;
  readonly target: string;
  readonly engine: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly workspaceDir: string;
  readonly autoSeed: 'on-empty' | 'manual';
  readonly roleScoped: boolean;
  readonly cdcEnabled: boolean;
  readonly writerCount: number;
  readonly defaultTableName: string;
  readonly physicalTarget: string;
  readonly usedReadOnlyUrl: boolean;
  readonly connectionUrl?: string;
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly runtimePassword?: string;
  readonly cdcPassword?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

function parseConfigEngine(raw?: string): DbEngine {
  switch ((raw ?? 'postgres').toLowerCase()) {
    case 'mysql':
      return 'mysql';
    case 'mssql':
      return 'mssql';
    case 'sqlite':
      return 'sqlite';
    case 'turso':
      return 'turso';
    default:
      return 'postgres';
  }
}

/** Read target metadata, engine, mode, writer count, and connection URL for Drizzle CLI execution. */
export async function readDrizzleCliContext(options: {
  readonly projectRoot: string;
  readonly target?: string;
  readonly url?: string;
  readonly readOnly?: boolean;
  readonly requireReadOnly?: boolean;
}): Promise<DrizzleCliContext> {
  const projectRoot = resolve(options.projectRoot);
  const env = Deno.env.toObject();
  let target = options.target ?? 'main';
  let engine: DbEngine = 'postgres';
  let mode: 'Container' | 'External' | 'Local' | 'Sync' | undefined;
  let dataPath: string | undefined;
  let databaseName: string | undefined;
  let workspaceDir = join(projectRoot, 'database', 'postgres');
  let autoSeed: 'on-empty' | 'manual' = 'manual';
  let roleScoped = false;
  let cdcEnabled = false;
  let syncUrlEnv: string | undefined;
  let authTokenEnv: string | undefined;
  let writerCount = 0;

  const raw = await readTextIfExists(join(projectRoot, 'appsettings.json'));
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        NetScript?: {
          PrimaryDatabase?: string;
          Databases?: Record<
            string,
            {
              Engine?: string;
              Mode?: 'Container' | 'External' | 'Local' | 'Sync';
              DatabaseName?: string;
              DataPath?: string;
              AutoSeed?: string;
              RoleScoped?: boolean;
              CdcProjections?: number;
              SyncUrlEnv?: string;
              AuthTokenEnv?: string;
            }
          >;
          Services?: Record<string, { Enabled?: boolean }>;
          Plugins?: Record<string, { Enabled?: boolean; RequiresDb?: boolean }>;
          BackgroundProcessors?: Record<string, { Enabled?: boolean; RequiresDb?: boolean }>;
        };
      };
      const databases = parsed.NetScript?.Databases ?? {};
      const key = options.target ?? parsed.NetScript?.PrimaryDatabase ??
        Object.keys(databases)[0];
      if (key && databases[key]) {
        const entry = databases[key];
        target = key;
        engine = parseConfigEngine(entry.Engine);
        mode = entry.Mode ?? (engine === 'sqlite' || engine === 'turso' ? 'Local' : 'Container');
        dataPath = entry.DataPath;
        databaseName = entry.DatabaseName;
        workspaceDir = join(projectRoot, 'database', engine);
        autoSeed = entry.AutoSeed === 'on-empty' ? 'on-empty' : 'manual';
        roleScoped = entry.RoleScoped === true;
        cdcEnabled = (entry.CdcProjections ?? 0) > 0;
        syncUrlEnv = entry.SyncUrlEnv;
        authTokenEnv = entry.AuthTokenEnv;
      }
      for (const svc of Object.values(parsed.NetScript?.Services ?? {})) {
        if (svc?.Enabled !== false) writerCount++;
      }
      for (const plg of Object.values(parsed.NetScript?.Plugins ?? {})) {
        if (plg?.Enabled !== false && plg?.RequiresDb) writerCount++;
      }
      for (const bg of Object.values(parsed.NetScript?.BackgroundProcessors ?? {})) {
        if (bg?.Enabled !== false && bg?.RequiresDb) writerCount++;
      }
    } catch { /* keep defaults */ }
  }

  let defaultTableName = engine === 'mysql' || engine === 'sqlite' || engine === 'turso'
    ? 'app__example_records'
    : 'example_records';
  const snapRaw = (await readTextIfExists(
    join(workspaceDir, 'spaces', 'app', 'snapshot.json'),
  )) ??
    (await readTextIfExists(
      join(workspaceDir, 'spaces', 'public', 'snapshot.json'),
    ));
  if (snapRaw) {
    try {
      const first = Object.keys(
        (JSON.parse(snapRaw) as { tables?: Record<string, unknown> })
          .tables ?? {},
      )[0];
      if (first) defaultTableName = first;
    } catch { /* keep default */ }
  }

  const readonlyEnvKey = drizzleTargetEnvKey(target).replace(/_URI$/, '_READONLY_URI');
  const readOnlyUrl = env[`ConnectionStrings__${target}__ReadOnly`] ??
    env[readonlyEnvKey] ??
    env.NETSCRIPT_DB_READONLY_URL;
  let usedReadOnlyUrl = false;
  let connectionUrl: string | undefined;
  if (options.url !== undefined) {
    connectionUrl = options.url;
  } else if (options.readOnly || options.requireReadOnly) {
    if (readOnlyUrl) {
      connectionUrl = readOnlyUrl;
      usedReadOnlyUrl = true;
    } else if (roleScoped || options.requireReadOnly) {
      throw new DbError('db.policy.denied', { target });
    } else {
      connectionUrl = env[`ConnectionStrings__${target}`] ??
        env[drizzleTargetEnvKey(target)] ??
        env.DATABASE_URL;
    }
  } else {
    connectionUrl = env[`ConnectionStrings__${target}`] ??
      env[drizzleTargetEnvKey(target)] ??
      env.DATABASE_URL;
  }
  if (
    connectionUrl === undefined &&
    !options.requireReadOnly &&
    !roleScoped &&
    (engine === 'sqlite' || (engine === 'turso' && mode !== 'External'))
  ) {
    const localPath = dataPath ?? databaseName ?? `${target}.sqlite`;
    connectionUrl = resolve(projectRoot, localPath);
  }
  const syncUrl = (syncUrlEnv ? env[syncUrlEnv] : undefined) ?? env.TURSO_DATABASE_URL;
  const authToken = (authTokenEnv ? env[authTokenEnv] : undefined) ?? env.TURSO_AUTH_TOKEN;
  const physicalTarget = computePhysicalTargetFingerprint(engine, connectionUrl, target);

  return {
    projectRoot,
    target,
    engine,
    mode,
    workspaceDir,
    autoSeed,
    roleScoped,
    cdcEnabled,
    writerCount,
    defaultTableName,
    physicalTarget,
    usedReadOnlyUrl,
    connectionUrl,
    syncUrl,
    authToken,
    runtimePassword: env.NETSCRIPT_DB_RUNTIME_PASSWORD,
    cdcPassword: env.NETSCRIPT_DB_CDC_PASSWORD,
    env,
  };
}

/** Start the explicit-start PgWeb container resource through Aspire CLI. */
export async function startPgWebResource(input: {
  readonly projectRoot: string;
  readonly target: string;
}): Promise<{ readonly exitCode: number; readonly message: string }> {
  const apphostPath = join(resolve(input.projectRoot), 'aspire', 'apphost.mts');
  if ((await readTextIfExists(apphostPath)) === undefined) {
    throw new DbError('db.connection.unavailable', { target: input.target });
  }
  const pgwebResource = `${input.target}-pgweb`;
  const out = await new Deno.Command('aspire', {
    args: [
      'resource',
      pgwebResource,
      'start',
      '--include-hidden',
      '--apphost',
      apphostPath,
      '--non-interactive',
    ],
    cwd: join(resolve(input.projectRoot), 'aspire'),
  }).output();
  return {
    exitCode: out.code,
    message: out.code === 0
      ? `Started PgWeb resource "${pgwebResource}".`
      : new TextDecoder().decode(out.stderr).trim() ||
        `Failed to start PgWeb resource "${pgwebResource}".`,
  };
}

/** Run `db check` (offline, plus live `verifyNoDrift` + `matchesCatalog` when `live: true`). */
export async function runDrizzleCheck(options: {
  readonly projectRoot: string;
  readonly target: string;
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly live: boolean;
  readonly readOnly?: boolean;
  readonly connectionUrl?: string;
  readonly includePluginSpaces?: readonly string[];
}): Promise<{
  readonly ok: boolean;
  readonly exitCode: 0 | 4;
  readonly mode: 'offline' | 'live';
  readonly target: string;
  readonly physicalTarget: string;
  readonly offlineReport: Awaited<ReturnType<typeof inspectDrizzleWorkspace>>;
  readonly changedSpaces: readonly string[];
  /** Tables and columns that differ between the schema and the live database. */
  readonly differences: readonly CatalogDifference[];
}> {
  const engine = inferEngine(options.workspaceDir, options.engine);
  const physicalTarget = computePhysicalTargetFingerprint(
    engine,
    options.connectionUrl,
    options.target,
  );
  const offlineReport = await inspectDrizzleWorkspace({
    projectRoot: options.projectRoot,
    target: options.target,
  });
  // Without the settings of every space, a comparison with the database would be wrong.
  const isReadable = offlineReport.findings.every(({ code }) => code !== 'invalid_space');
  if (!options.live || !isReadable) {
    return {
      ok: offlineReport.ok,
      exitCode: offlineReport.exitCode,
      mode: options.live ? 'live' : 'offline',
      target: options.target,
      physicalTarget,
      offlineReport,
      changedSpaces: [],
      differences: [],
    };
  }
  if (!options.connectionUrl) {
    throw new DbError('db.connection.unavailable', { target: options.target });
  }
  const loaded = await loadWorkspaceSpaces(options.workspaceDir, {
    engine,
    includePluginSpaces: options.includePluginSpaces,
  });
  const expectedBySpace = new Map<string, ExpectedSpaceCatalog>();
  for (const item of loaded) {
    if (item.expectedCatalog) {
      expectedBySpace.set(item.space.id, item.expectedCatalog);
      expectedBySpace.set(item.space.namespace, item.expectedCatalog);
    }
  }
  const differences = new Map<string, readonly CatalogDifference[]>();
  const normalizedUrl = await normalizeConnectionForEngine(engine, options.connectionUrl);
  const effectiveUrl = options.readOnly
    ? applyReadOnlyConnectionPosture(engine, normalizedUrl)
    : normalizedUrl;
  await using port = await createMigrationPortForEngine({
    engine,
    target: options.target,
    connectionUrl: effectiveUrl,
    spaces: loaded.map((l) => l.space),
    readOnly: options.readOnly,
    matchesCatalog: buildMatchesCatalogCallback(
      expectedBySpace,
      engine,
      {
        unmanagedTables: new Map(loaded.map((item) => [item.space.id, item.unmanagedTables])),
        onDifferences: (space, found) => differences.set(space, found),
      },
    ),
    ...(engine === 'turso'
      ? {
        tursoMode: options.mode === 'Sync' || options.mode === 'External' ? options.mode : 'Local',
        syncUrl: options.syncUrl,
        authToken: options.authToken,
      }
      : {}),
  });
  const report = await port.verifyNoDrift(options.target);
  const ok = offlineReport.ok && report.changedSpaces.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 4,
    mode: 'live',
    target: options.target,
    physicalTarget,
    offlineReport,
    changedSpaces: report.changedSpaces,
    differences: [...differences.values()].flat(),
  };
}

/** Plan pending migrations without mutating the database across any Drizzle engine. */
export async function runDrizzlePlan(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly readOnly?: boolean;
  readonly connectionUrl: string;
}) {
  const engine = inferEngine(options.workspaceDir, options.engine);
  const loaded = await loadWorkspaceSpaces(options.workspaceDir, { engine });
  const normalizedUrl = await normalizeConnectionForEngine(engine, options.connectionUrl);
  const effectiveUrl = options.readOnly
    ? applyReadOnlyConnectionPosture(engine, normalizedUrl)
    : normalizedUrl;
  const physicalTarget = computePhysicalTargetFingerprint(
    engine,
    options.connectionUrl,
    options.target,
  );
  await using port = await createMigrationPortForEngine({
    engine,
    target: options.target,
    connectionUrl: effectiveUrl,
    spaces: loaded.map((l) => l.space),
    readOnly: options.readOnly,
    ...(engine === 'turso'
      ? {
        tursoMode: options.mode === 'Sync' || options.mode === 'External' ? options.mode : 'Local',
        syncUrl: options.syncUrl,
        authToken: options.authToken,
      }
      : {}),
  });
  const plan = await port.plan(options.target);
  const sqlByQualifiedId = new Map<string, { readonly spaceId: string; readonly sql: string }>();
  for (const item of loaded) {
    for (const migration of item.space.migrations) {
      sqlByQualifiedId.set(`${item.space.namespace}.${migration.id}`, {
        spaceId: item.space.id,
        sql: migration.sql,
      });
    }
  }
  const statements = plan.migrations.map((migration) => {
    const entry = sqlByQualifiedId.get(migration.id);
    return {
      spaceId: entry?.spaceId ?? migration.id.split('.')[0] ?? 'app',
      id: migration.id,
      digest: migration.digest,
      sql: entry?.sql ?? '',
    };
  });
  return { ...plan, physicalTarget, statements };
}

/** Apply planned migrations under the engine's advisory/exclusive lock. */
export async function runDrizzleMigrate(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly expectedDigest?: string;
  readonly expectedTarget?: string;
  readonly connectionUrl: string;
  readonly beforeApply?: () => Promise<void>;
}) {
  const engine = inferEngine(options.workspaceDir, options.engine);
  const physicalTarget = computePhysicalTargetFingerprint(
    engine,
    options.connectionUrl,
    options.target,
  );
  if (options.expectedTarget !== undefined && options.expectedTarget !== physicalTarget) {
    throw new DbError('db.policy.denied', { target: options.target });
  }
  const loaded = await loadWorkspaceSpaces(options.workspaceDir, { engine });
  await using port = await createMigrationPortForEngine({
    engine,
    target: options.target,
    connectionUrl: options.connectionUrl,
    spaces: loaded.map((l) => l.space),
    ...(engine === 'turso'
      ? {
        tursoMode: options.mode === 'Sync' || options.mode === 'External' ? options.mode : 'Local',
        syncUrl: options.syncUrl,
        authToken: options.authToken,
      }
      : {}),
  });
  const { plan, receipt } = await applyLatestMigrationPlan(port, options.target, {
    expectedDigest: options.expectedDigest,
    beforeApply: options.beforeApply,
  });
  return {
    ...(plan !== undefined ? { plan } : {}),
    receipt,
    physicalTarget,
    schemas: loaded.map((l) => l.space.id),
  };
}

/** Reset registered spaces cleanly via owner transaction (dev-only). */
export async function runDrizzleReset(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly connectionUrl: string;
  readonly beforeApply?: () => Promise<void>;
}) {
  const engine = inferEngine(options.workspaceDir, options.engine);
  const url = await normalizeConnectionForEngine(engine, options.connectionUrl);
  const loaded = await loadWorkspaceSpaces(options.workspaceDir, { engine });

  if (engine === 'postgres') {
    const { defineDatabase, defineDbSpace, postgres } = await import(
      '@netscript/database-drizzle-postgres'
    );
    const adminSpace = defineDbSpace('ns_reset_admin', {
      schema: {},
      migrations: [],
      rls: { enabled: false },
    });
    const handle = await defineDatabase({
      targets: { [options.target]: postgres({ connection: url, max: 1 }) },
      spaces: { [options.target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_reset_admin!.execute(async (d) => {
        for (const item of loaded) {
          const quoted = '"' + item.space.id.replaceAll('"', '""') + '"';
          await d.execute(sql.raw(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`));
          if (item.space.id === 'public') {
            await d.execute(sql.raw('CREATE SCHEMA "public"'));
          }
        }
      });
    } finally {
      await handle.close();
    }
  } else if (engine === 'sqlite') {
    const filePath = url.replace(/^file:/, '');
    if (filePath !== ':memory:') {
      await Deno.remove(filePath).catch(() => {});
      await Deno.remove(`${filePath}-wal`).catch(() => {});
      await Deno.remove(`${filePath}-shm`).catch(() => {});
    }
  } else if (engine === 'turso') {
    if (options.mode === 'External' || options.mode === 'Sync') {
      throw new DbError('db.capability.unsupported', { target: options.target });
    }
    const filePath = url.replace(/^file:/, '');
    if (filePath !== ':memory:') {
      await Deno.remove(filePath).catch(() => {});
      await Deno.remove(`${filePath}-wal`).catch(() => {});
      await Deno.remove(`${filePath}-shm`).catch(() => {});
    }
  } else if (engine === 'mysql') {
    const { defineDatabase, defineDbSpace, mysql } = await import(
      '@netscript/database-drizzle-mysql'
    );
    const adminSpace = defineDbSpace('ns_reset_admin', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [options.target]: mysql({ connection: url, max: 1 }) },
      spaces: { [options.target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_reset_admin!.execute(async (d) => {
        await d.execute(sql.raw('SET FOREIGN_KEY_CHECKS = 0'));
        for (const item of loaded) {
          const escapedPrefix = item.space.id
            .replaceAll('\\', '\\\\')
            .replaceAll('%', '\\%')
            .replaceAll('_', '\\_');
          const likePattern = `${escapedPrefix}\\_\\_%`;
          const rawResult: unknown = await d.execute(
            sql`SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE ${likePattern} ESCAPE '\\\\'`,
          );
          const rows: readonly Record<string, unknown>[] =
            Array.isArray(rawResult) && Array.isArray(rawResult[0])
              ? (rawResult[0] as Record<string, unknown>[])
              : [];
          for (const row of rows) {
            const name = String(row.table_name ?? row.TABLE_NAME ?? '');
            if (name) {
              await d.execute(sql.raw(`DROP TABLE IF EXISTS \`${name.replaceAll('`', '``')}\``));
            }
          }
        }
        await d.execute(sql.raw('SET FOREIGN_KEY_CHECKS = 1'));
      });
    } finally {
      await handle.close();
    }
  } else if (engine === 'mssql') {
    const { defineDatabase, defineDbSpace, mssql } = await import(
      '@netscript/database-drizzle-mssql'
    );
    const adminSpace = defineDbSpace('ns_reset_admin', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [options.target]: mssql({ connection: url, max: 1 }) },
      spaces: { [options.target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_reset_admin!.execute(async (d) => {
        for (const item of loaded) {
          const schemaName = item.space.id.replaceAll("'", "''");
          await d.execute(
            sql.raw(
              `DECLARE @fkSql NVARCHAR(MAX) = N'';
               SELECT @fkSql += N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(fk.parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
               FROM sys.foreign_keys fk
               WHERE OBJECT_SCHEMA_NAME(fk.parent_object_id) = N'${schemaName}'
                  OR OBJECT_SCHEMA_NAME(fk.referenced_object_id) = N'${schemaName}';
               EXEC sp_executesql @fkSql;
               DECLARE @tblSql NVARCHAR(MAX) = N'';
               SELECT @tblSql += N'DROP TABLE ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + N';'
               FROM sys.tables t INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
               WHERE s.name = N'${schemaName}';
               EXEC sp_executesql @tblSql;`,
            ),
          );
        }
      });
    } finally {
      await handle.close();
    }
  }

  return await runDrizzleMigrate(options);
}

/** Push Drizzle schema directly against a local dev DB (refuses CI and production). */
export async function runDrizzlePush(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly authToken?: string;
  readonly spaceId: string;
  readonly connectionUrl: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): Promise<KitResult> {
  const env = options.env ?? Deno.env.toObject();
  if (env.CI === 'true' || env.NETSCRIPT_ENV === 'production') {
    throw new DbError('db.policy.denied', {
      target: options.target,
      space: options.spaceId,
    });
  }
  const engine = inferEngine(options.workspaceDir, options.engine);
  const url = await normalizeConnectionForEngine(engine, options.connectionUrl);
  const schema = await Deno.readTextFile(
    join(resolve(options.workspaceDir), 'spaces', options.spaceId, 'schema.ts'),
  );
  return await runKit({
    operation: 'push',
    dialect: engine,
    live: true,
    space: options.spaceId,
    url,
    ...(options.authToken ? { authToken: options.authToken } : {}),
    schema,
  });
}

/** Pull live schema via Drizzle Kit + `normalizePull`, writing pulled files on `ok`. */
export async function runDrizzlePull(options: {
  readonly projectRoot?: string;
  readonly target: string;
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly authToken?: string;
  readonly spaceId: string;
  readonly stageDir?: string;
  readonly readOnly?: boolean;
  readonly connectionUrl: string;
}): Promise<
  KitResult & {
    readonly physicalTarget: string;
    readonly filesWritten?: readonly string[];
    readonly staged?: boolean;
  }
> {
  const engine = inferEngine(options.workspaceDir, options.engine);
  const env = Deno.env.toObject();
  const governed = env.NETSCRIPT_DB_GOVERNED_POLICY === '1' ||
    env.NETSCRIPT_DB_GOVERNED_POLICY === 'true';
  let confinedStageDir: string | undefined;
  if (options.stageDir !== undefined) {
    if (governed) {
      const rootForConfinement = options.projectRoot ?? resolve(options.workspaceDir, '..', '..');
      confinedStageDir = await confineStageDirInsideScratch(rootForConfinement, options.stageDir);
    } else {
      confinedStageDir = resolve(options.stageDir);
    }
  }
  const normalizedUrl = await normalizeConnectionForEngine(engine, options.connectionUrl);
  const effectiveUrl = options.readOnly
    ? applyReadOnlyConnectionPosture(engine, normalizedUrl)
    : normalizedUrl;
  const physicalTarget = computePhysicalTargetFingerprint(
    engine,
    options.connectionUrl,
    options.target,
  );
  const result = await runKit({
    operation: 'pull',
    dialect: engine,
    live: true,
    url: effectiveUrl,
    ...(options.authToken ? { authToken: options.authToken } : {}),
    space: options.spaceId,
  });
  if (result.status !== 'ok') return { ...result, physicalTarget };
  const normalized = normalizePull(result.files);
  const outRoot = confinedStageDir !== undefined
    ? confinedStageDir
    : join(resolve(options.workspaceDir), 'spaces', options.spaceId, 'pulled');
  await Deno.mkdir(outRoot, { recursive: true });
  const realOutRoot = await Deno.realPath(outRoot);
  const filesWritten: string[] = [];
  for (const [relPath, text] of Object.entries(normalized)) {
    assertStageRelativePath(relPath);
    const dest = resolve(realOutRoot, relPath);
    const normalizedRoot = realOutRoot.endsWith('/') ? realOutRoot : `${realOutRoot}/`;
    if (!dest.startsWith(normalizedRoot)) {
      throw new DbError('db.policy.denied', { target: relPath });
    }
    await Deno.mkdir(dirname(dest), { recursive: true });
    await Deno.writeTextFile(dest, text);
    filesWritten.push(options.stageDir !== undefined ? relPath : dest);
  }
  return {
    ...result,
    physicalTarget,
    files: normalized,
    filesWritten,
    staged: options.stageDir !== undefined,
  };
}

/** Normalize a migration slug to match Drizzle Kit's `^[a-z][a-z0-9_]{0,62}$` rule. */
export function normalizeKitMigrationName(raw?: string): string {
  const cleaned = (raw ?? 'generated')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return 'generated';
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `m_${cleaned}`;
  return prefixed.slice(0, 63);
}

/** Build the fast-path `spaces/<space>/snapshot.json` document from canonical SQL DDL. */
export function buildSpaceSnapshotJson(
  spaceId: string,
  engine: DbEngine,
  sqlText: string,
): string {
  return renderSpaceSnapshotJson(spaceId, engine, parseExpectedCatalogFromDdl(sqlText, engine));
}

/** Render `spaces/<space>/snapshot.json` from the expected tables of a space. */
export function renderSpaceSnapshotJson(
  spaceId: string,
  engine: DbEngine,
  catalog: ExpectedSpaceCatalog,
): string {
  const tables: Record<
    string,
    { columns: Record<string, { type: string; notNull: boolean }> }
  > = {};
  for (const [tableName, cols] of [...catalog.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const columns: Record<string, { type: string; notNull: boolean }> = {};
    for (const [colName, colSpec] of cols.entries()) {
      columns[colName] = { type: colSpec.typeNorm, notNull: colSpec.notNull };
    }
    tables[tableName] = { columns };
  }
  const dialect = engine === 'postgres' ? 'postgresql' : engine;
  return JSON.stringify(
    {
      version: 1,
      dialect,
      space: spaceId,
      tables,
    },
    null,
    2,
  ) + '\n';
}

/** Build `snapshot.json` from the last Drizzle Kit snapshot of a space, or else from its SQL. */
function buildSnapshotAfterMigrations(
  spaceId: string,
  engine: DbEngine,
  migrationFiles: Readonly<Record<string, string>>,
  migrations: readonly { readonly id: string; readonly sql: string }[],
): string {
  const lastId = migrations.at(-1)?.id;
  const kitSnapshot = lastId && migrationFiles[`${lastId}/snapshot.json`];
  const catalog = engine === 'postgres' && kitSnapshot
    ? readKitSnapshotCatalog(kitSnapshot)
    : undefined;
  return catalog
    ? renderSpaceSnapshotJson(spaceId, engine, catalog)
    : buildSpaceSnapshotJson(spaceId, engine, joinMigrations(migrations));
}

async function collectStagedMigrations(
  spaceDir: string,
  existingEntries: readonly { readonly id: string; readonly sql: string }[],
): Promise<Record<string, string>> {
  const staged: Record<string, string> = {};
  const migrationsRoot = join(spaceDir, 'migrations');
  const walk = async (dir: string, prefix: string): Promise<void> => {
    try {
      for await (const entry of Deno.readDir(dir)) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = join(dir, entry.name);
        if (entry.isDirectory) {
          await walk(full, rel);
        } else if (entry.isFile && (entry.name.endsWith('.sql') || entry.name.endsWith('.json'))) {
          staged[rel] = await Deno.readTextFile(full);
        }
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  };
  await walk(migrationsRoot, '');
  for (const entry of existingEntries) {
    const sqlKey = `${entry.id}/migration.sql`;
    if (!(sqlKey in staged)) {
      staged[sqlKey] = entry.sql;
    }
  }
  return staged;
}

/** Generate staged migration SQL via Drizzle Kit and persist SQL + `migrations.generated.ts` + `snapshot.json`. */
export async function runDrizzleGenerate(options: {
  readonly workspaceDir: string;
  readonly engine?: DbEngine;
  readonly spaceId: string;
  readonly name?: string;
}): Promise<
  KitResult & {
    readonly filesWritten?: readonly string[];
    /** What to know about recorded migrations whose text changed. */
    readonly warnings?: readonly string[];
  }
> {
  const engine = inferEngine(options.workspaceDir, options.engine);
  const spaceDir = join(
    resolve(options.workspaceDir),
    'spaces',
    options.spaceId,
  );
  const schema = await Deno.readTextFile(join(spaceDir, 'schema.ts'));
  const existingSource = await readTextIfExists(
    join(spaceDir, 'migrations.generated.ts'),
  );
  const existingEntries = existingSource ? parseMigrationsModule(existingSource) : [];
  const migrationName = normalizeKitMigrationName(options.name);
  const normalize = (input: Readonly<Record<string, string>>): Record<string, string> =>
    Object.fromEntries(
      Object.entries(input).map(([path, text]) => [
        path,
        path.endsWith('.sql') ? normalizeGeneratedMigrationSql(engine, text) : text,
      ]),
    );
  // Before Drizzle Kit, which does not say which folder it rejects.
  const stagedMigrations = normalize(await collectStagedMigrations(spaceDir, existingEntries));
  const recorded = await recordMigrations({
    dialect: engine,
    space: options.spaceId,
    entries: existingEntries,
    files: stagedMigrations,
  });

  const result = await runKit({
    operation: 'generate',
    dialect: engine,
    space: options.spaceId,
    name: migrationName,
    schema,
    migrations: stagedMigrations,
    recorded: recorded.entries.map(({ id }) => id),
  });
  if (result.status !== 'ok' && result.status !== 'no_changes') return result;

  const files = normalize(result.files);
  const { entries, changed: generated } = await recordMigrations({
    dialect: engine,
    space: options.spaceId,
    entries: recorded.entries,
    files,
  });
  const changed = [...recorded.changed, ...generated];
  const snapshot = buildSnapshotAfterMigrations(
    options.spaceId,
    engine,
    { ...stagedMigrations, ...files },
    entries,
  );
  const snapPath = join(spaceDir, 'snapshot.json');
  if (result.status === 'no_changes' && !changed.length) {
    if (await readTextIfExists(snapPath) === snapshot) return result;
    await Deno.writeTextFile(snapPath, snapshot);
    return { ...result, filesWritten: [snapPath] };
  }

  // Without a schema change only the files that a person wrote or edited are new.
  const output = result.status === 'ok' ? files : Object.fromEntries(
    changed.map((id) => [`${id}/migration.sql`, files[`${id}/migration.sql`]]),
  );
  const filesWritten: string[] = [];
  const write = async (path: string, text: string): Promise<void> => {
    await Deno.mkdir(dirname(path), { recursive: true });
    await Deno.writeTextFile(path, text);
    filesWritten.push(path);
  };
  for (const path of Object.keys(output).sort((a, b) => a.localeCompare(b))) {
    await write(join(spaceDir, 'migrations', path), output[path]);
  }
  await write(
    join(spaceDir, 'migrations.generated.ts'),
    `// deno-fmt-ignore-file\nimport type { SpaceMigration } from '@netscript/database-drizzle';\n\nexport const migrations: readonly SpaceMigration[] = ${
      JSON.stringify(entries, null, 2)
    };\n`,
  );
  await write(snapPath, snapshot);
  const { warnings } = recorded;
  return {
    status: 'ok',
    files: output,
    statements: result.statements,
    filesWritten,
    ...(warnings.length ? { warnings } : {}),
  };
}

/** Emit pure-Zod `dto.ts` from a space's `schema.ts` declarations (zero ORM imports). */
export async function runDrizzleDtoEmit(options: {
  readonly workspaceDir: string;
  readonly spaceId?: string;
}): Promise<
  {
    readonly emittedSpaces: readonly string[];
    readonly files: readonly string[];
  }
> {
  const spacesRoot = join(resolve(options.workspaceDir), 'spaces');
  const targets: string[] = [];
  if (options.spaceId) targets.push(options.spaceId);
  else {
    for await (const entry of Deno.readDir(spacesRoot)) {
      if (entry.isDirectory) targets.push(entry.name);
    }
    targets.sort();
  }
  const emittedSpaces: string[] = [];
  const files: string[] = [];
  for (const spaceId of targets) {
    const dir = join(spacesRoot, spaceId);
    const schemaSource = await readTextIfExists(join(dir, 'schema.ts'));
    if (!schemaSource) continue;
    const entities = extractWireEntitiesFromSchema(schemaSource);
    if (Object.keys(entities).length === 0) continue;
    const blocks = [
      `// Emitted standalone Zod DTOs for the \`${spaceId}\` space (browser-safe, zero ORM imports).`,
      "import { z } from 'zod';",
      '',
      ...Object.entries(entities).map(([name, fields]) =>
        emitDto(`${name}Schema`, fields).replace(
          /^import \{ z \} from 'zod';\n/,
          '',
        )
      ),
    ];
    const dtoPath = join(dir, 'dto.ts');
    await Deno.writeTextFile(dtoPath, blocks.join('\n'));
    emittedSpaces.push(spaceId);
    files.push(dtoPath);
  }
  return { emittedSpaces, files };
}

function extractWireEntitiesFromSchema(
  schemaSource: string,
): Record<string, WireFields> {
  const entities: Record<string, WireFields> = {};
  const tableStartRe =
    /(?:\b(?:pgTable|mysqlTable|mssqlTable|sqliteTable)|\w+\.table)\s*\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]\s*,\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = tableStartRe.exec(schemaSource)) !== null) {
    const bodyStart = match.index + match[0].length;
    let depth = 1;
    let pos = bodyStart;
    while (pos < schemaSource.length && depth > 0) {
      if (schemaSource[pos] === '{') depth++;
      else if (schemaSource[pos] === '}') depth--;
      pos++;
    }
    const body = schemaSource.slice(bodyStart, Math.max(bodyStart, pos - 1));
    const fields: Record<string, WireFields[string]> = {};
    for (const rawLine of body.split('\n')) {
      const fm =
        /^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*['"][^'"]+['"]([^)]*)\)(.*)$/
          .exec(rawLine.trim());
      if (!fm) continue;
      const [, prop, kindFn, args, chain] = fm;
      const nullable = !/\.notNull\(\)/.test(chain) &&
        !/\.primaryKey\(\)/.test(chain);
      const base = mapDrizzleColumnToWireField(kindFn, args);
      fields[prop] = /\.array\(\)/.test(chain)
        ? {
          kind: 'array',
          items: base,
          ...(nullable ? { nullable: true } : {}),
        }
        : { ...base, ...(nullable ? { nullable: true } : {}) };
    }
    if (Object.keys(fields).length > 0) {
      const rawTable = match[1].includes('__') ? match[1].split('__').slice(1).join('_') : match[1];
      const singular = rawTable.endsWith('s') && rawTable.length > 1
        ? rawTable.slice(0, -1)
        : rawTable;
      const entity = singular.split(/[^A-Za-z0-9]+/).filter(Boolean).map((p) =>
        p[0].toUpperCase() + p.slice(1)
      ).join('');
      entities[entity] = fields;
    }
  }
  return entities;
}

function mapDrizzleColumnToWireField(
  kindFn: string,
  args: string,
): WireFields[string] {
  switch (kindFn) {
    case 'uuid':
      return { kind: 'uuid' };
    case 'serial':
    case 'int':
    case 'integer':
    case 'smallint':
      return { kind: 'integer' };
    case 'boolean':
    case 'bit':
      return { kind: 'boolean' };
    case 'timestamp':
    case 'timestamptz':
    case 'datetime':
    case 'datetime2':
      return { kind: 'timestamp' };
    case 'date':
      return { kind: 'date' };
    case 'numeric':
    case 'decimal': {
      const p = /precision\s*:\s*(\d+)/.exec(args);
      const s = /scale\s*:\s*(\d+)/.exec(args);
      return {
        kind: 'decimal',
        precision: p ? Number(p[1]) : 18,
        scale: s ? Number(s[1]) : 4,
      };
    }
    case 'varchar':
    case 'nvarchar': {
      const l = /length\s*:\s*(\d+)/.exec(args);
      return { kind: 'string', min: 0, max: l ? Number(l[1]) : 255 };
    }
    default:
      return { kind: 'string', min: 0, max: 4096 };
  }
}
