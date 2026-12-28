/**
 * @module kernel/adapters/database/drizzle/db-check-fast-path
 *
 * Zero-dependency offline `netscript db check` inspector and CLI fast path.
 * Imports ONLY `./fast-schema-parser.ts` (with `./source-text.ts`) and Web Crypto, so that
 * `bin/netscript.ts` executes warm offline `db check` well under the 200 ms budget.
 * `./migration-file-findings.ts` loads only when a migration contains a `CONCURRENTLY` statement
 * or a file is not recorded.
 */

import {
  detectDependencyCycles,
  fastMigrationDigest,
  findReferencedSchemas,
  findText,
  normalizeFastSql,
  normalizeGeneratedMigrationSql,
  type ParsedMigrationEntry,
  parseDrizzleSchemaTables,
  parseMigrationsModuleDetailed,
  parseSchemaNamespace,
  parseSpaceFile,
} from './fast-schema-parser.ts';

export {
  fastMigrationDigest,
  normalizeFastSql,
  parseDrizzleSchemaTables,
  parseMigrationsModule,
  parseMigrationsModuleDetailed,
} from './fast-schema-parser.ts';

/** Single inspection finding emitted by offline `db check`. */
export interface DrizzleCheckFinding {
  readonly code:
    | 'missing_config'
    | 'invalid_config'
    | 'duplicate_schema'
    | 'multiple_public_schemas'
    | 'dependency_cycle'
    | 'unknown_dependency'
    | 'undeclared_fk_dependency'
    | 'digest_mismatch'
    | 'migration_mode'
    | 'unrecorded_migration'
    | 'snapshot_drift'
    | 'invalid_space';
  readonly space?: string;
  readonly migrationId?: string;
  readonly message: string;
}

/** Parsed metadata for one Drizzle space directory. */
export interface InspectedDrizzleSpace {
  readonly id: string;
  readonly pgSchema: string;
  readonly dir: string;
  readonly dependsOn: readonly string[];
  readonly migrationCount: number;
  readonly tables: readonly string[];
}

/** Structured result produced by offline `inspectDrizzleWorkspace()`. */
export interface DrizzleOfflineCheckReport {
  readonly ok: boolean;
  readonly exitCode: 0 | 4;
  readonly mode: 'offline';
  readonly target: string;
  readonly workspaceDir: string;
  readonly spaces: readonly InspectedDrizzleSpace[];
  readonly findings: readonly DrizzleCheckFinding[];
  readonly durationMs: number;
}

function join(...parts: string[]): string {
  return parts.filter((p) => p.length > 0).join('/').replaceAll('\\', '/')
    .replace(/\/+/g, '/');
}

function resolve(base: string, target?: string): string {
  const raw = target === undefined
    ? base
    : target.startsWith('/') || /^[A-Za-z]:[\\/]/.test(target)
    ? target
    : join(base, target);
  const normalized = raw.replaceAll('\\', '/');
  const isAbs = normalized.startsWith('/');
  const segments: string[] = [];
  for (const part of normalized.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') {
        segments.pop();
      } else if (!isAbs) segments.push('..');
    } else {
      segments.push(part);
    }
  }
  return (isAbs ? '/' : '') + segments.join('/');
}

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

async function resolveTargetWorkspace(
  projectRoot: string,
  requestedTarget?: string,
): Promise<{ readonly target: string; readonly workspaceDir: string }> {
  const appsettingsRaw = await readTextIfExists(
    join(projectRoot, 'appsettings.json'),
  );
  if (appsettingsRaw) {
    try {
      const parsed = JSON.parse(appsettingsRaw) as {
        NetScript?: {
          PrimaryDatabase?: string;
          Databases?: Record<string, { Engine?: string }>;
        };
      };
      const databases = parsed.NetScript?.Databases ?? {};
      const key = requestedTarget ?? parsed.NetScript?.PrimaryDatabase ??
        Object.keys(databases)[0];
      if (key && databases[key]) {
        return {
          target: key,
          workspaceDir: join(
            projectRoot,
            'database',
            String(databases[key].Engine ?? 'postgres').toLowerCase(),
          ),
        };
      }
    } catch {
      // Fall back to default layout.
    }
  }
  return {
    target: requestedTarget ?? 'main',
    workspaceDir: join(projectRoot, 'database', 'postgres'),
  };
}

const DIALECTS: ReadonlySet<string> = new Set(['postgresql', 'mysql', 'mssql', 'sqlite', 'turso']);

function diffSchemaAgainstSnapshot(
  spaceId: string,
  parsedTables: ReadonlyMap<string, ReadonlySet<string>>,
  snapshotRaw: string,
  snapshotPath: string,
): DrizzleCheckFinding[] {
  const findings: DrizzleCheckFinding[] = [];
  let snapshot: {
    tables?: Record<string, { columns?: Record<string, unknown> }>;
  };
  try {
    snapshot = JSON.parse(snapshotRaw);
  } catch {
    return [{
      code: 'snapshot_drift',
      space: spaceId,
      message: `Invalid JSON in ${snapshotPath}.`,
    }];
  }
  const snapTables = snapshot.tables ?? {};
  for (const [tableName, schemaCols] of parsedTables.entries()) {
    const snapTable = snapTables[tableName];
    if (!snapTable) {
      findings.push({
        code: 'snapshot_drift',
        space: spaceId,
        message: `Table "${tableName}" in schema.ts is missing from snapshot.json.`,
      });
      continue;
    }
    const snapCols = new Set(Object.keys(snapTable.columns ?? {}));
    for (const col of schemaCols) {
      if (!snapCols.has(col)) {
        findings.push({
          code: 'snapshot_drift',
          space: spaceId,
          message: `Column "${tableName}.${col}" in schema.ts is missing from snapshot.json.`,
        });
      }
    }
    for (const col of snapCols) {
      if (!schemaCols.has(col)) {
        findings.push({
          code: 'snapshot_drift',
          space: spaceId,
          message: `Column "${tableName}.${col}" in snapshot.json was removed from schema.ts.`,
        });
      }
    }
  }
  for (const tableName of Object.keys(snapTables)) {
    if (!parsedTables.has(tableName)) {
      findings.push({
        code: 'snapshot_drift',
        space: spaceId,
        message: `Table "${tableName}" in snapshot.json was removed from schema.ts.`,
      });
    }
  }
  return findings;
}

const CONCURRENT_TEXT = /\bCONCURRENTLY\b|@netscript-no-transaction/i;

/** Text of every `migration.sql` by the path of its folder. */
async function readMigrationFiles(
  dir: string,
  folder = '',
): Promise<ReadonlyMap<string, string>> {
  const files = new Map<string, string>();
  try {
    for await (const { name, isDirectory, isFile } of Deno.readDir(join(dir, folder))) {
      const path = join(folder, name);
      if (isDirectory) {
        for (const [id, sql] of await readMigrationFiles(dir, path)) files.set(id, sql);
      } else if (isFile && name === 'migration.sql') {
        files.set(folder, normalizeFastSql(await Deno.readTextFile(join(dir, path))));
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return files;
}

/** Find migrations that cannot run, and files that `migrations.generated.ts` does not match. */
async function inspectMigrationFiles(
  config: string,
  spaceId: string,
  dir: string,
  entries: readonly ParsedMigrationEntry[],
): Promise<readonly DrizzleCheckFinding[]> {
  const dialect =
    (['mysql', 'mssql', 'sqlite', 'turso'] as const).find((name) =>
      new RegExp(`dialect\\s*:\\s*['"]${name}['"]`).test(config)
    ) ?? 'postgres';
  const recorded = new Map(entries.map(({ id, sql }) => [id, normalizeFastSql(sql)]));
  const files = new Map(
    [...await readMigrationFiles(join(dir, 'migrations'))]
      .map(([id, sql]) => [id, normalizeGeneratedMigrationSql(dialect, sql)] as const)
      .filter(([id, sql]) => recorded.get(id) !== sql),
  );
  const ids = [
    ...new Set([
      ...files.keys(),
      ...[...recorded].filter(([, sql]) => CONCURRENT_TEXT.test(sql)).map(([id]) => id),
    ]),
  ].sort();
  if (!ids.length) return [];

  // Deno reads everything behind a literal `import()` before it runs the first line. A URL keeps
  // that away from every check that has nothing to ask.
  const url = new URL('./migration-file-findings.ts', import.meta.url).href;
  const { migrationFileFindings } = await import(
    url
  ) as typeof import('./migration-file-findings.ts');
  return await migrationFileFindings({ dialect, space: spaceId, entries, files, ids });
}

/** Run complete offline Drizzle PG 18 workspace integrity checks. */
export async function inspectDrizzleWorkspace(options: {
  readonly projectRoot: string;
  readonly target?: string;
}): Promise<DrizzleOfflineCheckReport> {
  const started = performance.now();
  const projectRoot = resolve(options.projectRoot);
  const { target, workspaceDir } = await resolveTargetWorkspace(
    projectRoot,
    options.target,
  );
  const findings: DrizzleCheckFinding[] = [];
  const spaces: InspectedDrizzleSpace[] = [];

  const drizzleConfigRaw = await readTextIfExists(
    join(workspaceDir, 'drizzle.config.ts'),
  );
  if (!drizzleConfigRaw) {
    findings.push({
      code: 'missing_config',
      message: `Missing drizzle.config.ts in ${workspaceDir}.`,
    });
  } else if (!DIALECTS.has(findText(drizzleConfigRaw, /(?<![\w$.])dialect\s*:/g) ?? '')) {
    findings.push({
      code: 'invalid_config',
      message:
        `drizzle.config.ts must declare a supported dialect ('postgresql' | 'mysql' | 'mssql' | 'sqlite' | 'turso').`,
    });
  }

  const spacesRoot = join(workspaceDir, 'spaces');
  const spaceDirs: string[] = [];
  try {
    for await (const entry of Deno.readDir(spacesRoot)) {
      if (entry.isDirectory) spaceDirs.push(entry.name);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  spaceDirs.sort();

  const schemaOwners = new Map<string, string>();
  let publicSchemaCount = 0;
  const fkRefsBySpace = new Map<
    string,
    { pgSchema: string; dependsOn: readonly string[]; refs: Set<string> }
  >();

  for (const dirName of spaceDirs) {
    const dir = join(spacesRoot, dirName);
    const ownSpace = await readTextIfExists(join(dir, 'space.ts'));
    const spacePath = join(dir, ownSpace === undefined ? 'space.generated.ts' : 'space.ts');
    const spaceSource = ownSpace ?? await readTextIfExists(spacePath);
    const schemaSource = await readTextIfExists(join(dir, 'schema.ts'));
    const migrationsSource = await readTextIfExists(
      join(dir, 'migrations.generated.ts'),
    );
    const snapshotRaw = await readTextIfExists(join(dir, 'snapshot.json'));
    if (!spaceSource && !schemaSource) continue;

    const settings = spaceSource === undefined ? undefined : parseSpaceFile(spaceSource);
    const spaceId = settings?.id ?? dirName;
    for (const problem of settings?.problems ?? []) {
      findings.push({ code: 'invalid_space', space: spaceId, message: `${spacePath}: ${problem}` });
    }
    const pgSchemaName = (schemaSource && parseSchemaNamespace(schemaSource)) || spaceId;
    const dependsOn = settings?.dependsOn ?? [];

    if (pgSchemaName === 'public' && ++publicSchemaCount > 1) {
      findings.push({
        code: 'multiple_public_schemas',
        space: spaceId,
        message:
          `At most one adopted space may target pgSchema "public" (duplicate on "${spaceId}").`,
      });
    }
    const existingOwner = schemaOwners.get(pgSchemaName);
    if (existingOwner && existingOwner !== spaceId) {
      findings.push({
        code: 'duplicate_schema',
        space: spaceId,
        message:
          `Duplicate pgSchema "${pgSchemaName}" shared by "${existingOwner}" and "${spaceId}".`,
      });
    } else {
      schemaOwners.set(pgSchemaName, spaceId);
    }

    const parsedMigrations = migrationsSource
      ? parseMigrationsModuleDetailed(migrationsSource)
      : { entries: [], malformedCount: 0 };
    if (parsedMigrations.malformedCount > 0) {
      findings.push({
        code: 'invalid_space',
        space: spaceId,
        message:
          `Space "${spaceId}" has ${parsedMigrations.malformedCount} malformed migration entry(ies).`,
      });
    }
    for (const entry of parsedMigrations.entries) {
      const actual = await fastMigrationDigest(entry.sql);
      if (actual !== entry.digest) {
        findings.push({
          code: 'digest_mismatch',
          space: spaceId,
          migrationId: entry.id,
          message:
            `Migration "${spaceId}.${entry.id}" digest mismatch (expected ${entry.digest}, computed ${actual}).`,
        });
      }
    }

    findings.push(
      ...await inspectMigrationFiles(
        drizzleConfigRaw ?? '',
        spaceId,
        dir,
        parsedMigrations.entries,
      ),
    );

    const parsedTables = schemaSource
      ? parseDrizzleSchemaTables(schemaSource)
      : new Map<string, Set<string>>();
    if (snapshotRaw && schemaSource) {
      findings.push(
        ...diffSchemaAgainstSnapshot(
          spaceId,
          parsedTables,
          snapshotRaw,
          join(dir, 'snapshot.json'),
        ),
      );
    }

    fkRefsBySpace.set(spaceId, {
      pgSchema: pgSchemaName,
      dependsOn,
      refs: findReferencedSchemas(
        parsedMigrations.entries.map((m) => m.sql),
        schemaSource ?? '',
      ),
    });
    spaces.push({
      id: spaceId,
      pgSchema: pgSchemaName,
      dir,
      dependsOn,
      migrationCount: parsedMigrations.entries.length,
      tables: [...parsedTables.keys()].sort(),
    });
  }

  findings.push(...detectDependencyCycles(spaces));
  for (const [spaceId, info] of fkRefsBySpace.entries()) {
    for (const refSchema of info.refs) {
      if (refSchema === info.pgSchema || refSchema === spaceId) continue;
      const targetSpaceId = schemaOwners.get(refSchema) ?? refSchema;
      if (!info.dependsOn.includes(targetSpaceId)) {
        findings.push({
          code: 'undeclared_fk_dependency',
          space: spaceId,
          message:
            `Space "${spaceId}" references "${refSchema}" without declaring "${targetSpaceId}" in dependsOn.`,
        });
      }
    }
  }

  const exitCode: 0 | 4 = findings.length === 0 ? 0 : 4;
  return {
    ok: findings.length === 0,
    exitCode,
    mode: 'offline',
    target,
    workspaceDir,
    spaces,
    findings,
    durationMs: Math.round((performance.now() - started) * 100) / 100,
  };
}

/** Format an offline check report for human terminal display. */
export function formatDrizzleCheckHuman(
  report: DrizzleOfflineCheckReport,
): string {
  if (report.ok) {
    return `db check (${report.target}): OK — ${report.spaces.length} space(s) verified in ${report.durationMs}ms.`;
  }
  return [
    `db check (${report.target}): ${report.findings.length} finding(s) detected in ${report.durationMs}ms:`,
    ...report.findings.map((f) => `  - (${f.code}) ${f.space ? `[${f.space}] ` : ''}${f.message}`),
  ].join('\n');
}

/** Fast-path offline `db check` dispatcher called by `bin/netscript.ts`. */
export async function tryRunDbCheckFastPath(
  args: readonly string[],
  cwd: string,
  writers: {
    readonly writeStdout?: (line: string) => void;
    readonly writeStderr?: (line: string) => void;
  } = {},
): Promise<{ readonly handled: boolean; readonly exitCode: number }> {
  if (args[0] !== 'db' || args[1] !== 'check') {
    return { handled: false, exitCode: 0 };
  }

  let json = false;
  let target: string | undefined;
  let projectRoot = cwd;

  for (let i = 2; i < args.length; i++) {
    const arg = args[i];
    if (
      arg === '--live' || arg === '-h' || arg === '--help' ||
      arg === '--mode' || arg.startsWith('--mode=')
    ) {
      return { handled: false, exitCode: 0 };
    }
    if (arg === '--json') json = true;
    else if (arg === '--db' || arg === '--target') {
      const value = args[++i];
      if (!value) {
        return emitUsageError(`Missing value for ${arg}.`, json, writers);
      }
      target = value;
    } else if (arg.startsWith('--db=') || arg.startsWith('--target=')) {
      target = arg.slice(arg.indexOf('=') + 1);
    } else if (arg === '--project-root' || arg === '--cwd') {
      const value = args[++i];
      if (!value) {
        return emitUsageError(`Missing value for ${arg}.`, json, writers);
      }
      projectRoot = resolve(cwd, value);
    } else if (arg.startsWith('--project-root=') || arg.startsWith('--cwd=')) {
      projectRoot = resolve(cwd, arg.slice(arg.indexOf('=') + 1));
    } else {
      return { handled: false, exitCode: 0 };
    }
  }

  const resolved = await resolveTargetWorkspace(projectRoot, target);
  if (
    (await readTextIfExists(
      join(resolved.workspaceDir, 'drizzle.config.ts'),
    )) === undefined
  ) {
    return { handled: false, exitCode: 0 };
  }

  const report = await inspectDrizzleWorkspace({ projectRoot, target });
  (writers.writeStdout ?? ((line: string) => console.log(line)))(
    json ? JSON.stringify(report) : formatDrizzleCheckHuman(report),
  );
  return { handled: true, exitCode: report.exitCode };
}

function emitUsageError(
  message: string,
  json: boolean,
  writers: {
    readonly writeStdout?: (line: string) => void;
    readonly writeStderr?: (line: string) => void;
  },
): { readonly handled: true; readonly exitCode: 2 } {
  if (json) {
    (writers.writeStdout ?? ((l: string) => console.log(l)))(
      JSON.stringify({ ok: false, kind: 'usage_error', exitCode: 2, message }),
    );
  } else {
    (writers.writeStderr ?? ((l: string) => console.error(l)))(
      `Error: ${message}`,
    );
  }
  return { handled: true, exitCode: 2 };
}
