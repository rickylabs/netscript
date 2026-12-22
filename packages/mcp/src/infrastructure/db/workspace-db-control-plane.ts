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
  DbTargetSummary,
} from '../../ports/db-control-plane-port.ts';
import { SpawnCommandExecutor } from '../spawn-command-executor.ts';
import { assertValidSpaceId, ConfinedPullStager } from './confined-pull-stager.ts';
import {
  deriveWorkspaceCommandArgsArtifact,
  exportWorkspaceDdl,
  extractCommandTargetArg,
  extractOptionValue,
  inspectWorkspaceSpaces,
  parseJsonObjectFromOutput,
  readTextIfExists,
  resolveWorkspaceTargetSummary,
} from './workspace-db-inventory.ts';

/** Options for constructing `WorkspaceDbControlPlane`. */
export interface WorkspaceDbControlPlaneOptions {
  /** Project root directory bound to this control plane. */
  readonly projectRoot: string;
  /** CLI identity used to spawn direct 1 MiB control-plane commands when `executor` is omitted. */
  readonly cliIdentity?: CliExecutionIdentity;
  /** Optional injected high-capacity command executor for tests or custom hosts. */
  readonly executor?: CommandExecutorPort;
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

  async inspectSpaces(input?: { readonly target?: string }): Promise<readonly DbTargetSummary[]> {
    return await inspectWorkspaceSpaces(await this.#realRoot(), input?.target);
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
    const data =
      (envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope) as Record<
        string,
        unknown
      >;
    const target = typeof envelope.target === 'string'
      ? envelope.target
      : (typeof data.target === 'string' ? data.target : input?.target ?? 'main');
    const physicalTarget = typeof data.physicalTarget === 'string'
      ? data.physicalTarget
      : (await resolveWorkspaceTargetSummary(root, target)).physicalTarget;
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
    const sqlBlocks = migrations.map((m) =>
      `-- space: ${m.spaceId} | migration: ${m.id}\n${sqlById.get(m.id)?.sql ?? ''}`
    );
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
    const summaryTarget = await resolveWorkspaceTargetSummary(root, input?.target);
    try {
      const envelope = parseJsonObjectFromOutput(result.outputTail);
      const data =
        (envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope) as Record<
          string,
          unknown
        >;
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
    return await exportWorkspaceDdl(await this.#realRoot(), input);
  }

  async prepareGenerate(input: {
    readonly target?: string;
    readonly space?: string;
    readonly name?: string;
    readonly argsDigest: string;
  }): Promise<DbCommandArtifactContext> {
    const root = await this.#realRoot();
    const summary = await resolveWorkspaceTargetSummary(root, input.target);
    const spaceId = assertValidSpaceId(input.space ?? 'app');
    const spaceDir = join(root, 'database', summary.engine, 'spaces', spaceId);
    const schemaSrc = (await readTextIfExists(join(spaceDir, 'schema.ts'))) ?? '';
    const migSrc = (await readTextIfExists(join(spaceDir, 'migrations.generated.ts'))) ?? '';
    return {
      physicalTarget: summary.physicalTarget,
      artifactKind: 'commandArgsHash',
      artifactHash: await sha256Hex(
        JSON.stringify([
          'db-generate-v1',
          summary.physicalTarget,
          spaceId,
          await sha256Hex(schemaSrc),
          await sha256Hex(migSrc),
          input.argsDigest,
        ]),
      ),
    };
  }

  async generate(input: {
    readonly target?: string;
    readonly name?: string;
    readonly expectedTarget: string;
  }): Promise<DbGenerateResult> {
    const root = await this.#realRoot();
    const summary = await resolveWorkspaceTargetSummary(root, input.target);
    const args = ['--mode', 'direct', '--project-root', root, '--json'];
    if (input.target) args.push('--db', input.target);
    if (input.name) args.push('--name', input.name);
    const result = await this.#executor.execute({
      path: ['db', 'generate'],
      args,
      env: { NETSCRIPT_DB_GOVERNED_POLICY: '1', NETSCRIPT_DB_GOVERNED_APPROVED: '1' },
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
    const summary = await resolveWorkspaceTargetSummary(root, input.target);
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
      env: { NETSCRIPT_DB_GOVERNED_POLICY: '1', NETSCRIPT_DB_GOVERNED_APPROVED: '1' },
    });
    let appliedCount = 0;
    try {
      const envelope = parseJsonObjectFromOutput(result.outputTail);
      const data =
        (envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope) as Record<
          string,
          unknown
        >;
      const receipt =
        (data.receipt && typeof data.receipt === 'object' ? data.receipt : undefined) as
          | Record<string, unknown>
          | undefined;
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
    const summary = await resolveWorkspaceTargetSummary(root, input.target);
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
      const data =
        (envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope) as Record<
          string,
          unknown
        >;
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
    const targetArg = extractCommandTargetArg(cmd, input.args);
    const summary = await resolveWorkspaceTargetSummary(root, targetArg);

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
        space: extractOptionValue(input.args, ['--space']),
        name: extractOptionValue(input.args, ['--name']),
        argsDigest: input.argsDigest,
      });
    }

    return await deriveWorkspaceCommandArgsArtifact(
      root,
      cmd,
      summary,
      input.args,
      input.argsDigest,
    );
  }
}
