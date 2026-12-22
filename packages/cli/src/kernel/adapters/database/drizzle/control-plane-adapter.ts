/**
 * @module kernel/adapters/database/drizzle/control-plane-adapter
 *
 * Bridges `@netscript/database-drizzle/control-plane` and
 * `@netscript/database-drizzle-postgres/migrations` with live `pg_catalog`
 * `matchesCatalog` drift detection for Drizzle PostgreSQL 18 CLI operations.
 */

import { dirname, join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import {
  emitDto,
  type KitResult,
  normalizePull,
  runKit,
  type WireFields,
} from '@netscript/database-drizzle/control-plane';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import {
  defineDatabase,
  defineDbSpace,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { inspectDrizzleWorkspace } from './db-check-fast-path.ts';
import { parseMigrationsModule } from './fast-schema-parser.ts';
import { drizzleTargetEnvKey } from '../../../templates/drizzle/generate-drizzle-config.ts';
import {
  buildMatchesCatalogCallback,
  type ExpectedSpaceCatalog,
  loadWorkspaceSpaces,
} from './catalog-matcher.ts';

export {
  buildMatchesCatalogCallback,
  type ExpectedSpaceCatalog,
  type LoadedWorkspaceSpace,
  loadWorkspaceSpaces,
  normalizePgTypeName,
  parseExpectedCatalogFromDdl,
  parseExpectedCatalogFromSnapshot,
} from './catalog-matcher.ts';

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/** Resolved runtime context for executing Drizzle CLI verbs against a project root. */
export interface DrizzleCliContext {
  readonly projectRoot: string;
  readonly target: string;
  readonly workspaceDir: string;
  readonly autoSeed: 'on-empty' | 'manual';
  readonly roleScoped: boolean;
  readonly cdcEnabled: boolean;
  readonly defaultTableName: string;
  readonly connectionUrl?: string;
  readonly runtimePassword?: string;
  readonly cdcPassword?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Read target metadata, default app table, and connection URL for Drizzle CLI execution. */
export async function readDrizzleCliContext(options: {
  readonly projectRoot: string;
  readonly target?: string;
  readonly url?: string;
}): Promise<DrizzleCliContext> {
  const projectRoot = resolve(options.projectRoot);
  const env = Deno.env.toObject();
  let target = options.target ?? 'main';
  let workspaceDir = join(projectRoot, 'database', 'postgres');
  let autoSeed: 'on-empty' | 'manual' = 'manual';
  let roleScoped = false;
  let cdcEnabled = false;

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
              AutoSeed?: string;
              RoleScoped?: boolean;
              CdcProjections?: number;
            }
          >;
        };
      };
      const databases = parsed.NetScript?.Databases ?? {};
      const key = options.target ?? parsed.NetScript?.PrimaryDatabase ??
        Object.keys(databases)[0];
      if (key && databases[key]) {
        const entry = databases[key];
        target = key;
        workspaceDir = join(
          projectRoot,
          'database',
          String(entry.Engine ?? 'postgres').toLowerCase(),
        );
        autoSeed = entry.AutoSeed === 'on-empty' ? 'on-empty' : 'manual';
        roleScoped = entry.RoleScoped === true;
        cdcEnabled = (entry.CdcProjections ?? 0) > 0;
      }
    } catch { /* keep defaults */ }
  }

  let defaultTableName = 'example_records';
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

  const connectionUrl = options.url ??
    env[`ConnectionStrings__${target}`] ??
    env[drizzleTargetEnvKey(target)] ??
    env.DATABASE_URL;

  return {
    projectRoot,
    target,
    workspaceDir,
    autoSeed,
    roleScoped,
    cdcEnabled,
    defaultTableName,
    connectionUrl,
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
  readonly live: boolean;
  readonly connectionUrl?: string;
  readonly includePluginSpaces?: readonly string[];
}): Promise<{
  readonly ok: boolean;
  readonly exitCode: 0 | 4;
  readonly mode: 'offline' | 'live';
  readonly target: string;
  readonly offlineReport: Awaited<ReturnType<typeof inspectDrizzleWorkspace>>;
  readonly changedSpaces: readonly string[];
}> {
  const offlineReport = await inspectDrizzleWorkspace({
    projectRoot: options.projectRoot,
    target: options.target,
  });
  if (!options.live) {
    return {
      ok: offlineReport.ok,
      exitCode: offlineReport.exitCode,
      mode: 'offline',
      target: options.target,
      offlineReport,
      changedSpaces: [],
    };
  }
  if (!options.connectionUrl) {
    throw new DbError('db.connection.unavailable', { target: options.target });
  }
  const url = normalizePostgresConnectionString(options.connectionUrl);
  const loaded = await loadWorkspaceSpaces(options.workspaceDir, {
    includePluginSpaces: options.includePluginSpaces,
  });
  const expectedBySpace = new Map<string, ExpectedSpaceCatalog>();
  for (const item of loaded) {
    if (item.expectedCatalog) {
      expectedBySpace.set(item.space.id, item.expectedCatalog);
    }
  }
  await using port = createPostgresMigrationPort({
    target: options.target,
    connection: url,
    spaces: loaded.map((l) => l.space),
    matchesCatalog: buildMatchesCatalogCallback(expectedBySpace),
  });
  const report = await port.verifyNoDrift(options.target);
  const ok = offlineReport.ok && report.changedSpaces.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 4,
    mode: 'live',
    target: options.target,
    offlineReport,
    changedSpaces: report.changedSpaces,
  };
}

/** Plan pending PostgreSQL 18 migrations without mutating the database. */
export async function runDrizzlePlan(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly connectionUrl: string;
}) {
  const loaded = await loadWorkspaceSpaces(options.workspaceDir);
  await using port = createPostgresMigrationPort({
    target: options.target,
    connection: normalizePostgresConnectionString(options.connectionUrl),
    spaces: loaded.map((l) => l.space),
  });
  return await port.plan(options.target);
}

/** Apply planned PostgreSQL 18 migrations under the target advisory lock. */
export async function runDrizzleMigrate(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly connectionUrl: string;
}) {
  const loaded = await loadWorkspaceSpaces(options.workspaceDir);
  await using port = createPostgresMigrationPort({
    target: options.target,
    connection: normalizePostgresConnectionString(options.connectionUrl),
    spaces: loaded.map((l) => l.space),
  });
  const plan = await port.plan(options.target);
  const receipt = await port.apply(plan);
  return { plan, receipt, schemas: loaded.map((l) => l.space.id) };
}

/** Reset registered spaces cleanly via owner transaction (safe for `public`-only workspaces). */
export async function runDrizzleReset(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly connectionUrl: string;
}) {
  const url = normalizePostgresConnectionString(options.connectionUrl);
  const loaded = await loadWorkspaceSpaces(options.workspaceDir);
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
  return await runDrizzleMigrate(options);
}

/** Push Drizzle schema directly against a local dev DB (refuses CI and production). */
export async function runDrizzlePush(options: {
  readonly target: string;
  readonly workspaceDir: string;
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
  const url = normalizePostgresConnectionString(options.connectionUrl);
  const schema = await Deno.readTextFile(
    join(resolve(options.workspaceDir), 'spaces', options.spaceId, 'schema.ts'),
  );
  return await runKit({
    operation: 'push',
    live: true,
    space: options.spaceId,
    url,
    schema,
  });
}

/** Pull live PostgreSQL schema via Drizzle Kit + `normalizePull`, writing pulled files on `ok`. */
export async function runDrizzlePull(options: {
  readonly target: string;
  readonly workspaceDir: string;
  readonly spaceId: string;
  readonly connectionUrl: string;
}): Promise<KitResult & { readonly filesWritten?: readonly string[] }> {
  const result = await runKit({
    operation: 'pull',
    live: true,
    url: normalizePostgresConnectionString(options.connectionUrl),
    space: options.spaceId,
  });
  if (result.status !== 'ok') return result;
  const normalized = normalizePull(result.files);
  const outRoot = join(
    resolve(options.workspaceDir),
    'spaces',
    options.spaceId,
    'pulled',
  );
  const filesWritten: string[] = [];
  for (const [relPath, text] of Object.entries(normalized)) {
    const dest = join(outRoot, relPath);
    await Deno.mkdir(dirname(dest), { recursive: true });
    await Deno.writeTextFile(dest, text);
    filesWritten.push(dest);
  }
  return { ...result, files: normalized, filesWritten };
}

/** Generate staged migration SQL via Drizzle Kit and persist SQL + `migrations.generated.ts`. */
export async function runDrizzleGenerate(options: {
  readonly workspaceDir: string;
  readonly spaceId: string;
  readonly name?: string;
}): Promise<KitResult & { readonly filesWritten?: readonly string[] }> {
  const spaceDir = join(
    resolve(options.workspaceDir),
    'spaces',
    options.spaceId,
  );
  const schema = await Deno.readTextFile(join(spaceDir, 'schema.ts'));
  const existingSource = await readTextIfExists(
    join(spaceDir, 'migrations.generated.ts'),
  );
  const existingEntries = existingSource
    ? parseMigrationsModule(existingSource)
    : [];
  const stagedMigrations: Record<string, string> = {};
  for (const entry of existingEntries) {
    stagedMigrations[`${entry.id}/migration.sql`] = entry.sql;
  }
  const nextSeq = String(existingEntries.length + 1).padStart(4, '0');
  const slug =
    (options.name ?? 'generated').replace(/[^a-zA-Z0-9_]+/g, '_').replace(
      /^_+|_+$/g,
      '',
    ) || 'generated';
  const migrationName = /^\d{4}_/.test(slug) ? slug : `${nextSeq}_${slug}`;

  const result = await runKit({
    operation: 'generate',
    space: options.spaceId,
    name: migrationName,
    schema,
    migrations: stagedMigrations,
  });
  if (result.status !== 'ok') return result;

  const filesWritten: string[] = [];
  const updated = [...existingEntries];
  for (
    const [relPath, content] of Object.entries(result.files).sort(([a], [b]) =>
      a.localeCompare(b)
    )
  ) {
    const outFile = join(spaceDir, 'migrations', relPath);
    await Deno.mkdir(dirname(outFile), { recursive: true });
    await Deno.writeTextFile(outFile, content);
    filesWritten.push(outFile);
    if (relPath.endsWith('.sql')) {
      const id = relPath.split('/')[0] || migrationName;
      if (!updated.some((m) => m.id === id)) {
        updated.push({
          id,
          sql: content,
          digest: await migrationDigest(content),
        });
      }
    }
  }
  const genPath = join(spaceDir, 'migrations.generated.ts');
  const genSrc =
    `// deno-fmt-ignore-file\nimport type { SpaceMigration } from '@netscript/database-drizzle';\n\nexport const migrations: readonly SpaceMigration[] = ${
      JSON.stringify(updated, null, 2)
    };\n`;
  await Deno.writeTextFile(genPath, genSrc);
  filesWritten.push(genPath);
  return { ...result, filesWritten };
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
    /(?:\bpgTable|\w+\.table)\s*\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]\s*,\s*\{/g;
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
      const t = match[1];
      const singular = t.endsWith('s') && t.length > 1 ? t.slice(0, -1) : t;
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
    case 'integer':
    case 'smallint':
      return { kind: 'integer' };
    case 'boolean':
      return { kind: 'boolean' };
    case 'timestamp':
    case 'timestamptz':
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
    case 'varchar': {
      const l = /length\s*:\s*(\d+)/.exec(args);
      return { kind: 'string', min: 0, max: l ? Number(l[1]) : 255 };
    }
    default:
      return { kind: 'string', min: 0, max: 4096 };
  }
}
