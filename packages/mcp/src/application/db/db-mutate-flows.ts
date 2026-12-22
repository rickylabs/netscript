import { sanitizeDbDiagnostics } from '../../domain/db/db-sanitization.ts';
import { isRecord } from '../../domain/schema.ts';
import type { ToolExecutionResult, ToolFailure, ToolFlow } from '../../domain/tool-types.ts';
import type { DbControlPlanePort } from '../../ports/db-control-plane-port.ts';
import { ConfinedPullError } from '../../infrastructure/db/confined-pull-stager.ts';
import {
  type DbPolicyBoundary,
  parseSignedApprovalInput,
} from './db-policy-boundary.ts';
import { paginateUntrustedDbText } from './db-read-flows.ts';

function readOptionalString(input: unknown, key: string): string | undefined {
  return isRecord(input) && typeof input[key] === 'string' ? input[key] : undefined;
}

function mapDbError(fallbackCode: string, error: unknown): ToolFailure {
  if (error instanceof ConfinedPullError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: sanitizeDbDiagnostics(error.message),
      },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    error: {
      code: fallbackCode,
      message: sanitizeDbDiagnostics(message),
    },
  };
}

/** Create the three mutating governed database tool flows (`db_generate`, `db_migrate`, `db_pull`). */
export function createDbMutateFlows(
  controlPlane: DbControlPlanePort,
  boundary: DbPolicyBoundary,
): Readonly<Record<'db_generate' | 'db_migrate' | 'db_pull', ToolFlow>> {
  return {
    db_generate: async (input: unknown): Promise<ToolExecutionResult> => {
      const target = readOptionalString(input, 'target');
      const name = readOptionalString(input, 'name');
      const approval = isRecord(input) ? parseSignedApprovalInput(input.approval) : undefined;
      const args: string[] = [];
      if (target) args.push('--db', target);
      if (name) args.push('--name', name);

      try {
        const auth = await boundary.authorize({
          path: ['db', 'generate'],
          args,
          approval,
          resolveArtifact: async (argsDigest) =>
            await controlPlane.prepareGenerate({ target, name, argsDigest }),
        });
        if (!auth.ok) return auth;
        if (auth.tier !== 'confirm') {
          return {
            ok: false,
            error: {
              code: 'confirmation_required',
              message: 'db_generate must pass confirm-tier approval verification.',
            },
          };
        }
        const generated = await controlPlane.generate({
          target,
          name,
          expectedTarget: auth.approvalAudit.physicalTarget,
        });
        return {
          ok: true,
          value: {
            ...generated,
            summary: sanitizeDbDiagnostics(generated.summary),
            outputTail: sanitizeDbDiagnostics(generated.outputTail),
            approvalAudit: auth.approvalAudit,
          },
        };
      } catch (error) {
        return mapDbError('db_generate_failed', error);
      }
    },

    db_migrate: async (input: unknown): Promise<ToolExecutionResult> => {
      const target = readOptionalString(input, 'target');
      const expectedDigest = readOptionalString(input, 'expectedDigest');
      const approval = isRecord(input) ? parseSignedApprovalInput(input.approval) : undefined;
      const args: string[] = [];
      if (target) args.push('--db', target);

      try {
        let plannedHash = '';
        let plannedTarget = '';
        const auth = await boundary.authorize({
          path: ['db', 'migrate'],
          args,
          approval,
          resolveArtifact: async () => {
            const planned = await controlPlane.plan(target ? { target } : undefined);
            if (expectedDigest !== undefined && expectedDigest !== planned.planHash) {
              throw new ConfinedPullError(
                'plan_digest_mismatch',
                'Requested expectedDigest does not match the current database migration plan.',
              );
            }
            plannedHash = planned.planHash;
            plannedTarget = planned.physicalTarget;
            return {
              physicalTarget: planned.physicalTarget,
              artifactKind: 'planHash',
              artifactHash: planned.planHash,
            };
          },
        });
        if (!auth.ok) return auth;
        if (auth.tier !== 'confirm') {
          return {
            ok: false,
            error: {
              code: 'confirmation_required',
              message: 'db_migrate must pass confirm-tier approval verification.',
            },
          };
        }
        const migrated = await controlPlane.migrate({
          target,
          expectedDigest: plannedHash,
          expectedTarget: plannedTarget,
        });
        return {
          ok: true,
          value: {
            ...migrated,
            summary: sanitizeDbDiagnostics(migrated.summary),
            outputTail: sanitizeDbDiagnostics(migrated.outputTail),
            approvalAudit: auth.approvalAudit,
          },
        };
      } catch (error) {
        return mapDbError('db_migrate_failed', error);
      }
    },

    db_pull: async (input: unknown): Promise<ToolExecutionResult> => {
      const action = readOptionalString(input, 'action');
      const target = readOptionalString(input, 'target');
      const space = readOptionalString(input, 'space');
      const stageId = readOptionalString(input, 'stageId');
      const cursor = readOptionalString(input, 'cursor');
      const approval = isRecord(input) ? parseSignedApprovalInput(input.approval) : undefined;

      if (action === 'stage') {
        const readAuth = await boundary.authorize({
          path: ['db', 'plan'],
          args: target ? ['--db', target] : [],
        });
        if (!readAuth.ok) return readAuth;
        try {
          const snapshot = cursor !== undefined && stageId !== undefined
            ? await controlPlane.inspectStagedPull({ stageId, target, space })
            : await controlPlane.stagePull({ target, space, stageId });
          const paged = paginateUntrustedDbText(snapshot.diffText, cursor);
          if (!paged.ok) return paged;
          return {
            ok: true,
            value: {
              action: 'stage',
              target: snapshot.target,
              physicalTarget: snapshot.physicalTarget,
              environment: boundary.environment,
              space: snapshot.space,
              stageId: snapshot.stageId,
              destinationDir: snapshot.destinationDir,
              stagedDiffHash: snapshot.stagedDiffHash,
              fileCount: snapshot.files.length,
              files: snapshot.files,
              diff: paged.page.wrapped,
              totalBytes: paged.page.totalBytes,
              ...(paged.page.nextCursor ? { nextCursor: paged.page.nextCursor } : {}),
              installed: false,
            },
          };
        } catch (error) {
          return mapDbError('db_pull_stage_failed', error);
        }
      }

      if (action !== 'install') {
        return {
          ok: false,
          error: {
            code: 'invalid_action',
            message: 'db_pull action must be "stage" or "install".',
          },
        };
      }
      if (!stageId) {
        return {
          ok: false,
          error: {
            code: 'invalid_stage_id',
            message: 'db_pull action "install" requires a stageId from a prior stage call.',
          },
        };
      }

      const args = ['--stage-id', stageId];
      if (target) args.push('--db', target);
      if (space) args.push('--space', space);

      try {
        let verifiedDiffHash = '';
        const auth = await boundary.authorize({
          path: ['db', 'pull'],
          args,
          approval,
          resolveArtifact: async () => {
            const staged = await controlPlane.inspectStagedPull({ stageId, target, space });
            verifiedDiffHash = staged.stagedDiffHash;
            return {
              physicalTarget: staged.physicalTarget,
              artifactKind: 'stagedDiffHash',
              artifactHash: staged.stagedDiffHash,
            };
          },
        });
        if (!auth.ok) return auth;
        if (auth.tier !== 'confirm') {
          return {
            ok: false,
            error: {
              code: 'confirmation_required',
              message: 'db_pull install must pass confirm-tier approval verification.',
            },
          };
        }
        const installed = await controlPlane.installStagedPull({
          stageId,
          target,
          space,
          expectedDiffHash: verifiedDiffHash,
        });
        return {
          ok: true,
          value: {
            action: 'install',
            target: installed.target,
            physicalTarget: installed.physicalTarget,
            environment: boundary.environment,
            space: installed.space,
            stageId: installed.stageId,
            destinationDir: installed.destinationDir,
            stagedDiffHash: installed.stagedDiffHash,
            fileCount: installed.files.length,
            files: installed.files,
            installed: true,
            approvalAudit: auth.approvalAudit,
          },
        };
      } catch (error) {
        return mapDbError('db_pull_install_failed', error);
      }
    },
  };
}
