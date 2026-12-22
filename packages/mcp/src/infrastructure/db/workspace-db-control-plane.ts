import { join, resolve } from '@std/path';
import type {
  CliExecutionIdentity,
  CommandExecutorPort,
} from '../../domain/command-executor-port.ts';
import { sha256Hex } from '../../domain/db/command-approval.ts';
import { sanitizeDbDiagnostics } from '../../domain/db/db-sanitization.ts';
import type {
  DbCheckSnapshot,
  DbCommandArtifactContext,
  DbControlPlanePort,
  DbExportDdlSnapshot,
  DbGenerateResult,
  DbMigrateResult,
  DbPlannedMigrationSummary,
  DbPlanSnapshot,
  DbPullInstallResult,
  DbPullStageSnapshot,
  DbSpaceSummary,
  DbTargetSummary,
} from '../../ports/db-control-plane-port.ts';
import { SpawnCommandExecutor } from '../spawn-command-executor.ts';
import { assertValidSpaceId, ConfinedPullStager } from './confined-pull-stager.ts';

/** Options for constructing `WorkspaceDbControlPlane`. */
export interface WorkspaceDbControlPlaneOptions {
  /** Project root directory bound to this control plane. */
  readonly projectRoot: string;
  /** CLI identity used to spawn direct 1 MiB control-plane commands when `executor` is omitted. */
  readonly cliIdentity?: CliExecutionIdentity;
  /** Optional injected high-capacity command executor for tests or custom hosts. */
  readonly executor?: CommandExecutorPort;
}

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

async function readTextIfExists(path: string): Promise<string | undefined> {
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

function parseJsonObjectFromOutput(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const lastBrace = trimmed.lastIndexOf('}');
  if (lastBrace >= 0) {
    for (let idx = trimmed.indexOf('{'); idx >= 0 && idx < lastBrace; idx = trimmed.indexOf('{', idx + 1)) {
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
  throw new Error(`Expected JSON control-plane payload from CLI; received: ${sanitizeDbDiagnostics(trimmed.slice(0, 240))}`);
}

function extractOptionValue(args: readonly string[], names: readonly string[]): string | undefined {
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

/** Workspace-backed `DbControlPlanePort` using static file inspection, 1 MiB CLI calls, and confined staging. */
export class WorkspaceDbControlPlane implements DbControlPlanePort {
  /** Canonical project root bound to this control plane. */
  readonly projectRoot: string;
  readonly #executor: CommandExecutorPort;
  readonly #stager: ConfinedPullStager;

  /** Create a control plane bound to `projectRoot` and an optional CLI identity/executor. */
  constructor(options: WorkspaceDbControlPlaneOptions) {
    this.projectRoot = resolve(options.projectRoot);
    this.#executor = options.executor ??
      new SpawnCommandExecutor({
        ...(options.cliIdentity
          ? {
            cliCommand: options.cliIdentity.command,
            mode: options.cliIdentity.mode,
            version: options.cliIdentity.version,
          }
          : {}),
        cwd: this.projectRoot,
        outputTailBytes: 1_048_576,
        extraEnv: { NETSCRIPT_DB_GOVERNED_POLICY: '1' },
      });
    this.#stager = new ConfinedPullStager(this.projectRoot);
  }

  async #realRoot(): Promise<string> {
    try {
      return await Deno.realPath(this.projectRoot);
    } catch {
      return this.projectRoot;
    }
  }

  async #resolveTargetSummary(requestedTarget?: string): Promise<DbTargetSummary> {
    const targets = await this.inspectSpaces(
      requestedTarget ? { target: requestedTarget } : undefined,
    );
    const first = targets[0];
    if (!first) {
      return {
        configKey: requestedTarget ?? 'main',
        name: requestedTarget ?? 'main',
        driver: 'drizzle',
        engine: 'postgres',
        physicalTarget: `postgres://${requestedTarget ?? 'main'}`,
        roleScoped: false,
        spaces: [],
      };
    }
    return first;
  }

  async inspectSpaces(input?: { readonly target?: string }): Promise<readonly DbTargetSummary[]> {
    const root = await this.#realRoot();
    const rawSettings = await readTextIfExists(join(root, 'appsettings.json'));
    const parsed = rawSettings ? (JSON.parse(rawSettings) as RawAppsettings) : {};
    const databases = parsed.NetScript?.Databases ?? {};
    const entries = Object.entries(databases);
    const filtered = input?.target
      ? entries.filter(([key, value]) => key === input.target || value?.Name === input.target)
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

  async plan(input?: { readonly target?: string }): Promise<DbPlanSnapshot> {
    const root = await this.#realRoot();
    const args = ['--mode', 'direct', '--project-root', root, '--read-only', '--json'];
    if (input?.target) args.push('--db', input.target);
    const result = await this.#executor.execute({
      path: ['db', 'plan'],
      args,
      env: { NETSCRIPT_DB_GOVERNED_POLICY: '1' },
    });
    if (result.exitCode !== 0) {
      throw new Error(sanitizeDbDiagnostics(result.outputTail || 'db plan failed'));
    }
    const envelope = parseJsonObjectFromOutput(result.outputTail);
    const data = (envelope.data && typeof envelope.data === 'object'
      ? envelope.data
      : envelope) as Record<string, unknown>;
    const target = typeof envelope.target === 'string'
      ? envelope.target
      : (typeof data.target === 'string' ? data.target : input?.target ?? 'main');
    const physicalTarget = typeof data.physicalTarget === 'string'
      ? data.physicalTarget
      : (await this.#resolveTargetSummary(target)).physicalTarget;
    const planHash = typeof data.digest === 'string' ? data.digest : await sha256Hex('');
    const baselineDigest = typeof data.baselineDigest === 'string' ? data.baselineDigest : '';
    const spaceIds = Array.isArray(data.spaceIds)
      ? data.spaceIds.filter((s): s is string => typeof s === 'string')
      : [];
    const statementsRaw = Array.isArray(data.statements)
      ? data.statements as ReadonlyArray<Record<string, unknown>>
      : [];
    const migrationsRaw = Array.isArray(data.migrations)
      ? data.migrations as ReadonlyArray<Record<string, unknown>>
      : [];
    const sqlById = new Map<string, { readonly spaceId: string; readonly sql: string }>();
    for (const stmt of statementsRaw) {
      if (typeof stmt.id === 'string') {
        sqlById.set(stmt.id, {
          spaceId: typeof stmt.spaceId === 'string' ? stmt.spaceId : 'app',
          sql: typeof stmt.sql === 'string' ? stmt.sql : '',
        });
      }
    }
    const migrations: DbPlannedMigrationSummary[] = migrationsRaw.map((m) => {
      const id = typeof m.id === 'string' ? m.id : '';
      const entry = sqlById.get(id);
      const sqlText = entry?.sql ?? '';
      return {
        spaceId: entry?.spaceId ?? (id.includes('.') ? id.split('.')[0]! : 'app'),
        id,
        checksum: typeof m.digest === 'string' ? m.digest : '',
        statementCount: sqlText.split(';').map((s) => s.trim()).filter(Boolean).length,
      };
    });
    const sqlBlocks = migrations.map((m) => {
      const text = sqlById.get(m.id)?.sql ?? '';
      return `-- space: ${m.spaceId} | migration: ${m.id}\n${text}`;
    });
    return {
      target,
      physicalTarget,
      planHash,
      baselineDigest,
      spaceIds,
      migrations,
      sqlText: sqlBlocks.join('\n\n'),
    };
  }

  async check(input?: { readonly target?: string }): Promise<DbCheckSnapshot> {
    const root = await this.#realRoot();
    const args = ['--mode', 'direct', '--project-root', root, '--read-only', '--json'];
    if (input?.target) args.push('--db', input.target);
    const result = await this.#executor.execute({
      path: ['db', 'check'],
      args,
      env: { NETSCRIPT_DB_GOVERNED_POLICY: '1' },
    });
    const summaryTarget = await this.#resolveTargetSummary(input?.target);
    try {
      const envelope = parseJsonObjectFromOutput(result.outputTail);
      const data = (envelope.data && typeof envelope.data === 'object'
        ? envelope.data
        : envelope) as Record<string, unknown>;
      const ok = envelope.ok === true || (result.exitCode === 0 && data.ok !== false);
      const physicalTarget = typeof data.physicalTarget === 'string'
        ? data.physicalTarget
        : summaryTarget.physicalTarget;
      return {
        target: typeof envelope.target === 'string' ? envelope.target : summaryTarget.configKey,
        physicalTarget,
        status: ok ? 'pass' : 'fail',
        driftDetected: !ok,
        diagnosticsText: JSON.stringify(data, null, 2),
        summary: ok
          ? `Database check passed for ${summaryTarget.configKey}.`
          : `Database check detected findings for ${summaryTarget.configKey} (exit ${result.exitCode}).`,
      };
    } catch {
      return {
        target: summaryTarget.configKey,
        physicalTarget: summaryTarget.physicalTarget,
        status: result.exitCode === 0 ? 'pass' : 'fail',
        driftDetected: result.exitCode !== 0,
        diagnosticsText: result.outputTail,
        summary: result.exitCode === 0
          ? `Database check passed for ${summaryTarget.configKey}.`
          : `Database check failed for ${summaryTarget.configKey} (exit ${result.exitCode}).`,
      };
    }
  }

  async exportDdl(input?: {
    readonly target?: string;
    readonly space?: string;
  }): Promise<DbExportDdlSnapshot> {
    const root = await this.#realRoot();
    const summary = await this.#resolveTargetSummary(input?.target);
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

  async prepareGenerate(input: {
    readonly target?: string;
    readonly name?: string;
    readonly argsDigest: string;
  }): Promise<DbCommandArtifactContext> {
    const root = await this.#realRoot();
    const summary = await this.#resolveTargetSummary(input.target);
    const spaceId = summary.spaces[0]?.id ?? 'app';
    const spaceDir = join(root, 'database', summary.engine, 'spaces', spaceId);
    const schemaSrc = (await readTextIfExists(join(spaceDir, 'schema.ts'))) ?? '';
    const migSrc = (await readTextIfExists(join(spaceDir, 'migrations.generated.ts'))) ?? '';
    const artifactHash = await sha256Hex(
      JSON.stringify([
        'db-generate-v1',
        summary.physicalTarget,
        spaceId,
        await sha256Hex(schemaSrc),
        await sha256Hex(migSrc),
        input.argsDigest,
      ]),
    );
    return {
      physicalTarget: summary.physicalTarget,
      artifactKind: 'commandArgsHash',
      artifactHash,
    };
  }

  async generate(input: {
    readonly target?: string;
    readonly name?: string;
    readonly expectedTarget: string;
  }): Promise<DbGenerateResult> {
    const root = await this.#realRoot();
    const summary = await this.#resolveTargetSummary(input.target);
    const args = ['--mode', 'direct', '--project-root', root, '--json'];
    if (input.target) args.push('--db', input.target);
    if (input.name) args.push('--name', input.name);
    const result = await this.#executor.execute({
      path: ['db', 'generate'],
      args,
      env: {
        NETSCRIPT_DB_GOVERNED_POLICY: '1',
        NETSCRIPT_DB_GOVERNED_APPROVED: '1',
      },
    });
    return {
      target: summary.configKey,
      physicalTarget: input.expectedTarget,
      status: result.exitCode === 0 ? 'pass' : 'fail',
      summary: result.exitCode === 0
        ? `Generated migration artifacts for ${summary.configKey}.`
        : `db generate failed with exit code ${result.exitCode}.`,
      outputTail: sanitizeDbDiagnostics(result.outputTail),
    };
  }

  async migrate(input: {
    readonly target?: string;
    readonly expectedDigest: string;
    readonly expectedTarget: string;
  }): Promise<DbMigrateResult> {
    const root = await this.#realRoot();
    const summary = await this.#resolveTargetSummary(input.target);
    const args = [
      '--mode',
      'direct',
      '--project-root',
      root,
      '--expected-digest',
      input.expectedDigest,
      '--expected-target',
      input.expectedTarget,
      '--json',
    ];
    if (input.target) args.push('--db', input.target);
    const result = await this.#executor.execute({
      path: ['db', 'migrate'],
      args,
      env: {
        NETSCRIPT_DB_GOVERNED_POLICY: '1',
        NETSCRIPT_DB_GOVERNED_APPROVED: '1',
      },
    });
    let appliedCount = 0;
    try {
      const envelope = parseJsonObjectFromOutput(result.outputTail);
      const data = (envelope.data && typeof envelope.data === 'object'
        ? envelope.data
        : envelope) as Record<string, unknown>;
      const receipt = (data.receipt && typeof data.receipt === 'object'
        ? data.receipt
        : undefined) as Record<string, unknown> | undefined;
      if (Array.isArray(receipt?.applied)) appliedCount = receipt.applied.length;
    } catch { /* fallback count 0 */ }
    return {
      target: summary.configKey,
      physicalTarget: input.expectedTarget,
      planHash: input.expectedDigest,
      status: result.exitCode === 0 ? 'pass' : 'fail',
      appliedCount,
      summary: result.exitCode === 0
        ? `Applied ${appliedCount} approved migration(s) to ${summary.configKey}.`
        : `db migrate failed with exit code ${result.exitCode}.`,
      outputTail: sanitizeDbDiagnostics(result.outputTail),
    };
  }

  async stagePull(input: {
    readonly target?: string;
    readonly space?: string;
    readonly stageId?: string;
  }): Promise<DbPullStageSnapshot> {
    const root = await this.#realRoot();
    const summary = await this.#resolveTargetSummary(input.target);
    const space = assertValidSpaceId(input.space ?? summary.spaces[0]?.id ?? 'app');
    const prepared = await this.#stager.prepareStageDir(input.stageId);
    const args = [
      '--mode',
      'direct',
      '--project-root',
      root,
      '--read-only',
      '--space',
      space,
      '--stage-dir',
      prepared.stageDir,
      '--json',
    ];
    if (input.target) args.push('--db', input.target);
    const result = await this.#executor.execute({
      path: ['db', 'pull'],
      args,
      env: { NETSCRIPT_DB_GOVERNED_POLICY: '1' },
    });
    if (result.exitCode !== 0) {
      throw new Error(sanitizeDbDiagnostics(result.outputTail || 'db pull staging failed'));
    }
    let physicalTarget = summary.physicalTarget;
    try {
      const envelope = parseJsonObjectFromOutput(result.outputTail);
      const data = (envelope.data && typeof envelope.data === 'object'
        ? envelope.data
        : envelope) as Record<string, unknown>;
      if (typeof data.physicalTarget === 'string') physicalTarget = data.physicalTarget;
    } catch { /* fallback to summary physicalTarget */ }
    return await this.#stager.finalizeStage({
      stageId: prepared.stageId,
      target: summary.configKey,
      physicalTarget,
      engine: summary.engine,
      space,
    });
  }

  async inspectStagedPull(input: {
    readonly stageId: string;
    readonly target?: string;
    readonly space?: string;
  }): Promise<DbPullStageSnapshot> {
    return await this.#stager.inspectStage(input.stageId);
  }

  async installStagedPull(input: {
    readonly stageId: string;
    readonly target?: string;
    readonly space?: string;
    readonly expectedDiffHash: string;
  }): Promise<DbPullInstallResult> {
    return await this.#stager.installStage({
      stageId: input.stageId,
      expectedDiffHash: input.expectedDiffHash,
    });
  }

  async deriveCommandArtifact(input: {
    readonly path: readonly string[];
    readonly args: readonly string[];
    readonly argsDigest: string;
  }): Promise<DbCommandArtifactContext> {
    const root = await this.#realRoot();
    const cmd = input.path.join(' ');
    const targetArg = extractOptionValue(input.args, ['--db', '--target']);
    const summary = await this.#resolveTargetSummary(targetArg);

    if (cmd === 'db migrate' || cmd === 'db deploy') {
      const planned = await this.plan(targetArg ? { target: targetArg } : undefined);
      return {
        physicalTarget: planned.physicalTarget,
        artifactKind: 'planHash',
        artifactHash: planned.planHash,
        enforcedArgs: [
          '--expected-digest',
          planned.planHash,
          '--expected-target',
          planned.physicalTarget,
        ],
      };
    }

    if (cmd === 'db pull') {
      const stageId = extractOptionValue(input.args, ['--stage-id']);
      if (stageId) {
        const staged = await this.inspectStagedPull({ stageId });
        return {
          physicalTarget: staged.physicalTarget,
          artifactKind: 'stagedDiffHash',
          artifactHash: staged.stagedDiffHash,
        };
      }
      return {
        physicalTarget: summary.physicalTarget,
        artifactKind: 'stagedDiffHash',
        artifactHash: await sha256Hex(
          JSON.stringify(['db-pull-v1', summary.physicalTarget, input.argsDigest]),
        ),
      };
    }

    if (cmd === 'db generate') {
      return await this.prepareGenerate({
        target: targetArg,
        name: extractOptionValue(input.args, ['--name']),
        argsDigest: input.argsDigest,
      });
    }

    const extraDigests: string[] = [];
    if (cmd === 'db add' || cmd === 'db remove') {
      extraDigests.push(await sha256Hex((await readTextIfExists(join(root, 'appsettings.json'))) ?? ''));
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
      const pluginArg = extractOptionValue(input.args, ['--plugin']) ?? root;
      const dialect = extractOptionValue(input.args, ['--dialect']) ?? 'postgres';
      const emissionArg = extractOptionValue(input.args, ['--emission']);
      const emissionPath = emissionArg
        ? resolve(root, emissionArg)
        : join(resolve(root, pluginArg), 'database', dialect, 'emission.ts');
      extraDigests.push(await sha256Hex((await readTextIfExists(emissionPath)) ?? ''));
    }

    return {
      physicalTarget: summary.physicalTarget,
      artifactKind: 'commandArgsHash',
      artifactHash: await sha256Hex(
        JSON.stringify([cmd, summary.physicalTarget, ...extraDigests, input.argsDigest]),
      ),
      ...(cmd === 'db seed' ? { enforcedArgs: ['--expected-target', summary.physicalTarget] } : {}),
    };
  }
}
