import { join, resolve } from '@std/path';
import { sha256Hex } from '../../domain/db/command-approval.ts';
import { sanitizeDbDiagnostics } from '../../domain/db/db-sanitization.ts';
import type {
  DbCommandArtifactContext,
  DbExportDdlSnapshot,
  DbSpaceSummary,
  DbTargetSummary,
} from '../../ports/db-control-plane-port.ts';
import { assertValidSpaceId, ConfinedPullError } from './confined-pull-stager.ts';

interface RawAppsettings {
  readonly NetScript?: {
    readonly PrimaryDatabase?: string;
    readonly Databases?: Record<
      string,
      {
        readonly Name?: string;
        readonly Driver?: string;
        readonly Engine?: string;
        readonly RoleScoped?: boolean;
      }
    >;
  };
}

/** Read a UTF-8 file if present, returning `undefined` on `NotFound`. */
export async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readConfinedFileText(
  realRoot: string,
  filePath: string,
): Promise<string | undefined> {
  const normalizedRoot = realRoot.endsWith('/') ? realRoot : `${realRoot}/`;
  let stat: Deno.FileInfo;
  try {
    stat = await Deno.lstat(filePath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
  if (stat.isSymlink) {
    throw new ConfinedPullError(
      'untrusted_path_override',
      `Refused symlink file during database DDL export: "${filePath}".`,
    );
  }
  const realFile = await Deno.realPath(filePath);
  if (!realFile.startsWith(normalizedRoot)) {
    throw new ConfinedPullError(
      'untrusted_path_override',
      'Database DDL file escapes confined project root.',
    );
  }
  return await Deno.readTextFile(realFile);
}

/** Normalize a target key to its Drizzle environment variable name (`<KEY>_URI`). */
export function drizzleTargetEnvKey(configKey: string): string {
  const normalized = configKey
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return `${normalized || 'MAIN'}_URI`;
}

/** Resolve the connecting database URL from environment variables without echoing secrets. */
export function resolveTargetConnectionUrlFromEnv(
  configKey: string,
  env: Readonly<Record<string, string | undefined>> = Deno.env.toObject(),
): string | undefined {
  return env[`ConnectionStrings__${configKey}`] ??
    env[drizzleTargetEnvKey(configKey)] ??
    env.DATABASE_URL;
}

/** Derive the exact credential-free physical target fingerprint enforced by CLI control-plane checks. */
export function computePhysicalTargetFingerprint(
  engine: string,
  connectionUrl?: string,
  fallbackTarget = 'main',
): string {
  const normEngine = engine.toLowerCase();
  const trimmed = connectionUrl?.trim();
  if (!trimmed) return `${normEngine}://${fallbackTarget}`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
      const host = parsed.hostname.toLowerCase();
      const port = parsed.port ? `:${parsed.port}` : '';
      const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      return `${scheme}://${host}${port}${path}`;
    } catch {
      return `${normEngine}://${fallbackTarget}`;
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
    return `${normEngine}://${host}${port ? `:${port}` : ''}/${database}`;
  }
  const stripped = trimmed.replace(/^file:/, '');
  return `${normEngine}://${stripped}`;
}

/** Extract the final JSON object from CLI stdout/stderr output. */
export function parseJsonObjectFromOutput(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const lastBrace = trimmed.lastIndexOf('}');
  if (lastBrace >= 0) {
    for (
      let idx = trimmed.indexOf('{');
      idx >= 0 && idx < lastBrace;
      idx = trimmed.indexOf('{', idx + 1)
    ) {
      try {
        const parsed: unknown = JSON.parse(trimmed.slice(idx, lastBrace + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // try next opening brace
      }
    }
  }
  throw new Error(
    `Expected JSON control-plane payload from CLI; received: ${
      sanitizeDbDiagnostics(trimmed.slice(0, 240))
    }`,
  );
}

/** Read the first option value matching any flag in `names` (`--flag val` or `--flag=val`). */
export function extractOptionValue(
  args: readonly string[],
  names: readonly string[],
): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (names.includes(token)) return args[i + 1];
    for (const name of names) {
      if (token.startsWith(`${name}=`)) return token.slice(name.length + 1);
    }
  }
  return undefined;
}

const VALUE_TAKING_DB_FLAGS = new Set([
  '--db',
  '--target',
  '--project-root',
  '--mode',
  '--space',
  '--name',
  '--database-driver',
  '--stage-dir',
  '--stage-id',
  '--tool',
  '--plugin',
  '--dialect',
  '--emission',
  '--include-plugin-space',
  '--expected-digest',
  '--expected-target',
]);

function extractFirstPositionalArg(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === '--') return args[i + 1];
    if (token.startsWith('-')) {
      if (!token.includes('=') && VALUE_TAKING_DB_FLAGS.has(token)) {
        i += 1;
      }
      continue;
    }
    return token;
  }
  return undefined;
}

/**
 * Extract a consistent target argument from CLI flags (refusing conflicting `--db`/`--target`)
 * or positional arguments for `db remove <configKey>` and `db add <engine> [--name <key>]`.
 */
export function extractCommandTargetArg(
  cmd: string,
  args: readonly string[],
): string | undefined {
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === '--db' || token === '--target') {
      const next = args[i + 1];
      if (next !== undefined) seen.add(next);
      i += 1;
    } else if (token.startsWith('--db=')) {
      seen.add(token.slice('--db='.length));
    } else if (token.startsWith('--target=')) {
      seen.add(token.slice('--target='.length));
    }
  }
  if (seen.size > 1) {
    throw new ConfinedPullError(
      'untrusted_target_override',
      'Conflicting --db / --target flags are forbidden.',
    );
  }
  const flagTarget = [...seen][0];
  if (flagTarget) return flagTarget;
  if (cmd === 'db remove') return extractFirstPositionalArg(args);
  if (cmd === 'db add') {
    return extractOptionValue(args, ['--name']) ?? extractFirstPositionalArg(args);
  }
  return undefined;
}

async function readSpaceInventory(spacesRoot: string): Promise<readonly DbSpaceSummary[]> {
  if (!(await pathExists(spacesRoot))) return [];
  const names: string[] = [];
  for await (const entry of Deno.readDir(spacesRoot)) {
    if (entry.isDirectory) names.push(entry.name);
  }
  names.sort((a, b) => a.localeCompare(b));

  const summaries: DbSpaceSummary[] = [];
  for (const id of names) {
    const dir = join(spacesRoot, id);
    const migDir = join(dir, 'migrations');
    let migrationCount = 0;
    if (await pathExists(migDir)) {
      for await (const entry of Deno.readDir(migDir)) {
        if (entry.isDirectory && (await pathExists(join(migDir, entry.name, 'migration.sql')))) {
          migrationCount += 1;
        }
      }
    }
    summaries.push({
      id,
      hasSchema: await pathExists(join(dir, 'schema.ts')),
      hasSnapshot: await pathExists(join(dir, 'snapshot.json')),
      hasMigrationsModule: await pathExists(join(dir, 'migrations.generated.ts')),
      migrationCount,
    });
  }
  return summaries;
}

/** Statically inspect configured database targets and Drizzle spaces under `root`. */
export async function inspectWorkspaceSpaces(
  root: string,
  target?: string,
  env: Readonly<Record<string, string | undefined>> = Deno.env.toObject(),
): Promise<readonly DbTargetSummary[]> {
  const rawSettings = await readTextIfExists(join(root, 'appsettings.json'));
  const parsed = rawSettings ? (JSON.parse(rawSettings) as RawAppsettings) : {};
  const databases = parsed.NetScript?.Databases ?? {};
  const primaryKey = parsed.NetScript?.PrimaryDatabase;
  const entries = Object.entries(databases);
  const filtered = target
    ? entries.filter(([key, value]) => key === target || value?.Name === target)
    : entries.sort(([a], [b]) => {
      if (a === primaryKey && b !== primaryKey) return -1;
      if (b === primaryKey && a !== primaryKey) return 1;
      return 0;
    });

  const results: DbTargetSummary[] = [];
  for (const [configKey, cfg] of filtered) {
    const engine = (cfg?.Engine ?? 'postgres').toLowerCase();
    const hasDrizzleConfig = await pathExists(join(root, 'database', engine, 'drizzle.config.ts'));
    const hasLegacyPrismaSchema = !hasDrizzleConfig &&
      await hasLegacyPrismaFiles(join(root, 'database', engine, 'schema'));
    const driver = cfg?.Driver
      ? cfg.Driver.toLowerCase()
      : (hasDrizzleConfig ? 'drizzle' : (hasLegacyPrismaSchema ? 'legacy-prisma' : 'unknown'));
    const spacesRoot = join(root, 'database', engine, 'spaces');
    const spaces = await readSpaceInventory(spacesRoot);
    const connectionUrl = resolveTargetConnectionUrlFromEnv(configKey, env);
    results.push({
      configKey,
      name: cfg?.Name ?? configKey,
      driver,
      engine,
      physicalTarget: computePhysicalTargetFingerprint(engine, connectionUrl, configKey),
      roleScoped: cfg?.RoleScoped === true,
      spaces,
    });
  }
  return results;
}

/** Resolve one target summary honoring `PrimaryDatabase` and live env target fingerprints. */
export async function resolveWorkspaceTargetSummary(
  root: string,
  requestedTarget?: string,
  env: Readonly<Record<string, string | undefined>> = Deno.env.toObject(),
): Promise<DbTargetSummary> {
  const targets = await inspectWorkspaceSpaces(root, requestedTarget, env);
  if (targets[0]) return targets[0];
  const fallbackKey = requestedTarget ?? 'main';
  const connectionUrl = resolveTargetConnectionUrlFromEnv(fallbackKey, env);
  return {
    configKey: fallbackKey,
    name: fallbackKey,
    driver: 'drizzle',
    engine: 'postgres',
    physicalTarget: computePhysicalTargetFingerprint('postgres', connectionUrl, fallbackKey),
    roleScoped: false,
    spaces: [],
  };
}

/** Statically export ordered migration DDL from workspace spaces without dynamic imports. */
export async function exportWorkspaceDdl(
  root: string,
  input?: { readonly target?: string; readonly space?: string },
): Promise<DbExportDdlSnapshot> {
  const realRoot = await Deno.realPath(resolve(root));
  const summary = await resolveWorkspaceTargetSummary(realRoot, input?.target);
  const spacesRoot = join(realRoot, 'database', summary.engine, 'spaces');
  const selectedSpaces = input?.space
    ? [assertValidSpaceId(input.space)]
    : summary.spaces.map((s) => s.id);
  const blocks: string[] = [];
  const includedSpaces: string[] = [];
  for (const spaceId of selectedSpaces) {
    const migDir = join(spacesRoot, spaceId, 'migrations');
    if (!(await pathExists(migDir))) continue;
    const migDirInfo = await Deno.lstat(migDir);
    if (migDirInfo.isSymlink) {
      throw new ConfinedPullError(
        'untrusted_path_override',
        'Refused symlink migrations directory.',
      );
    }
    const migNames: string[] = [];
    for await (const entry of Deno.readDir(migDir)) {
      const entryInfo = await Deno.lstat(join(migDir, entry.name));
      if (entryInfo.isSymlink) {
        throw new ConfinedPullError('untrusted_path_override', 'Refused symlink migration entry.');
      }
      if (entryInfo.isDirectory) migNames.push(entry.name);
    }
    migNames.sort((a, b) => a.localeCompare(b));
    let hadSql = false;
    for (const migId of migNames) {
      const sql = await readConfinedFileText(realRoot, join(migDir, migId, 'migration.sql'));
      if (sql === undefined) continue;
      hadSql = true;
      blocks.push(`-- space: ${spaceId} | migration: ${migId}\n${sql.trim()}`);
    }
    if (hadSql) includedSpaces.push(spaceId);
  }
  const ddlText = blocks.join('\n\n');
  return {
    target: summary.configKey,
    physicalTarget: summary.physicalTarget,
    spaceIds: includedSpaces,
    ddlHash: await sha256Hex(ddlText),
    ddlText,
  };
}

async function hasLegacyPrismaFiles(schemaDir: string): Promise<boolean> {
  if (!(await pathExists(schemaDir))) return false;
  for await (const entry of Deno.readDir(schemaDir)) {
    if (entry.isFile && entry.name.endsWith('.prisma')) return true;
  }
  return false;
}

async function hashPrismaSchemaFiles(schemaDir: string): Promise<string> {
  if (!(await pathExists(schemaDir))) return await sha256Hex('[]');
  const names: string[] = [];
  for await (const entry of Deno.readDir(schemaDir)) {
    if (entry.isFile && entry.name.endsWith('.prisma')) names.push(entry.name);
  }
  names.sort((a, b) => a.localeCompare(b));
  const pairs: Array<readonly [string, string]> = [];
  for (const name of names) {
    pairs.push([name, (await readTextIfExists(join(schemaDir, name))) ?? '']);
  }
  return await sha256Hex(JSON.stringify(pairs));
}

/** Compute server-derived `commandArgsHash` context for non-plan, non-pull `confirm` verbs. */
export async function deriveWorkspaceCommandArgsArtifact(
  root: string,
  cmd: string,
  summary: DbTargetSummary,
  args: readonly string[],
  argsDigest: string,
): Promise<DbCommandArtifactContext> {
  const extraDigests: string[] = [];
  if (cmd === 'db add' || cmd === 'db remove') {
    extraDigests.push(
      await sha256Hex((await readTextIfExists(join(root, 'appsettings.json'))) ?? ''),
    );
  } else if (cmd === 'db seed') {
    extraDigests.push(
      await sha256Hex((await readTextIfExists(join(root, 'appsettings.json'))) ?? ''),
      await sha256Hex(
        (await readTextIfExists(join(root, 'database', summary.engine, 'scripts', 'seed.ts'))) ??
          '',
      ),
    );
  } else if (cmd === 'db adopt') {
    extraDigests.push(
      await sha256Hex((await readTextIfExists(join(root, 'appsettings.json'))) ?? ''),
      await hashPrismaSchemaFiles(join(root, 'database', summary.engine, 'schema')),
    );
  } else if (cmd === 'db dto-emit') {
    const requestedSpace = extractOptionValue(args, ['--space']);
    const spaceIds = requestedSpace
      ? [assertValidSpaceId(requestedSpace)]
      : summary.spaces.map((s) => s.id);
    for (const spaceId of spaceIds) {
      extraDigests.push(
        await sha256Hex(
          (await readTextIfExists(
            join(root, 'database', summary.engine, 'spaces', spaceId, 'schema.ts'),
          )) ?? '',
        ),
      );
    }
  } else if (cmd === 'plugin db emit') {
    const pluginArg = extractOptionValue(args, ['--plugin']) ?? root;
    const dialect = extractOptionValue(args, ['--dialect']) ?? 'postgres';
    const emissionArg = extractOptionValue(args, ['--emission']);
    const emissionPath = emissionArg
      ? resolve(root, emissionArg)
      : join(resolve(root, pluginArg), 'database', dialect, 'emission.ts');
    extraDigests.push(await sha256Hex((await readTextIfExists(emissionPath)) ?? ''));
  }
  return {
    physicalTarget: summary.physicalTarget,
    artifactKind: 'commandArgsHash',
    artifactHash: await sha256Hex(
      JSON.stringify([cmd, summary.physicalTarget, ...extraDigests, argsDigest]),
    ),
    ...(cmd === 'db seed' ? { enforcedArgs: ['--expected-target', summary.physicalTarget] } : {}),
  };
}
