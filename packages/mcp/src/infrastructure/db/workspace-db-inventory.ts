import { join, resolve } from '@std/path';
import { sha256Hex } from '../../domain/db/command-approval.ts';
import { sanitizeDbDiagnostics } from '../../domain/db/db-sanitization.ts';
import type {
  DbCommandArtifactContext,
  DbExportDdlSnapshot,
  DbSpaceSummary,
  DbTargetSummary,
} from '../../ports/db-control-plane-port.ts';
import { assertValidSpaceId } from './confined-pull-stager.ts';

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
): Promise<readonly DbTargetSummary[]> {
  const rawSettings = await readTextIfExists(join(root, 'appsettings.json'));
  const parsed = rawSettings ? (JSON.parse(rawSettings) as RawAppsettings) : {};
  const databases = parsed.NetScript?.Databases ?? {};
  const entries = Object.entries(databases);
  const filtered = target
    ? entries.filter(([key, value]) => key === target || value?.Name === target)
    : entries;

  const results: DbTargetSummary[] = [];
  for (const [configKey, cfg] of filtered) {
    const engine = (cfg?.Engine ?? 'postgres').toLowerCase();
    const driver = (cfg?.Driver ?? 'prisma').toLowerCase();
    const spacesRoot = join(root, 'database', engine, 'spaces');
    const spaces = await readSpaceInventory(spacesRoot);
    results.push({
      configKey,
      name: cfg?.Name ?? configKey,
      driver,
      engine,
      physicalTarget: `${engine}://${configKey}`,
      roleScoped: cfg?.RoleScoped === true,
      spaces,
    });
  }
  return results;
}

/** Resolve one target summary, falling back to default Drizzle metadata when absent. */
export async function resolveWorkspaceTargetSummary(
  root: string,
  requestedTarget?: string,
): Promise<DbTargetSummary> {
  const targets = await inspectWorkspaceSpaces(root, requestedTarget);
  return targets[0] ?? {
    configKey: requestedTarget ?? 'main',
    name: requestedTarget ?? 'main',
    driver: 'drizzle',
    engine: 'postgres',
    physicalTarget: `postgres://${requestedTarget ?? 'main'}`,
    roleScoped: false,
    spaces: [],
  };
}

/** Statically export ordered migration DDL from workspace spaces without dynamic imports. */
export async function exportWorkspaceDdl(
  root: string,
  input?: { readonly target?: string; readonly space?: string },
): Promise<DbExportDdlSnapshot> {
  const summary = await resolveWorkspaceTargetSummary(root, input?.target);
  const spacesRoot = join(root, 'database', summary.engine, 'spaces');
  const selectedSpaces = input?.space
    ? [assertValidSpaceId(input.space)]
    : summary.spaces.map((s) => s.id);
  const blocks: string[] = [];
  const includedSpaces: string[] = [];
  for (const spaceId of selectedSpaces) {
    const migDir = join(spacesRoot, spaceId, 'migrations');
    if (!(await pathExists(migDir))) continue;
    const migNames: string[] = [];
    for await (const entry of Deno.readDir(migDir)) {
      if (entry.isDirectory) migNames.push(entry.name);
    }
    migNames.sort((a, b) => a.localeCompare(b));
    let hadSql = false;
    for (const migId of migNames) {
      const sql = await readTextIfExists(join(migDir, migId, 'migration.sql'));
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
      await sha256Hex(
        (await readTextIfExists(join(root, 'database', summary.engine, 'seed.ts'))) ?? '',
      ),
    );
  } else if (cmd === 'db dto-emit') {
    for (const space of summary.spaces) {
      extraDigests.push(
        await sha256Hex(
          (await readTextIfExists(
            join(root, 'database', summary.engine, 'spaces', space.id, 'schema.ts'),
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
