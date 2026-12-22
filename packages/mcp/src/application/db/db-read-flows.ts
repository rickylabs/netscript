import {
  sanitizeDbDiagnostics,
  sanitizeReviewableArtifact,
  type UntrustedDbText,
  wrapUntrustedDbData,
} from '../../domain/db/db-sanitization.ts';
import { isRecord } from '../../domain/schema.ts';
import type { ToolExecutionResult, ToolFailure, ToolFlow } from '../../domain/tool-types.ts';
import type { DbControlPlanePort } from '../../ports/db-control-plane-port.ts';
import { ConfinedPullError } from '../../infrastructure/db/confined-pull-stager.ts';
import type { DbPolicyBoundary } from './db-policy-boundary.ts';

/** Per-page UTF-8 byte ceiling for reviewable SQL, DDL, and staged pull diffs (12 KiB). */
export const DB_REVIEW_PAGE_BYTES = 12_288;

const CURSOR_PATTERN = /^p:(\d+)$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Paginated slice of sanitized, untrusted-delimited database text. */
export interface PagedUntrustedDbText {
  /** Wrapped untrusted data envelope for this page. */
  readonly wrapped: UntrustedDbText;
  /** Total UTF-8 byte length of the full sanitized artifact. */
  readonly totalBytes: number;
  /** Cursor for the next page when more bytes remain. */
  readonly nextCursor?: string;
}

/** Sanitize full text, slice a UTF-8-safe 12 KiB cursor page, and wrap as untrusted database data. */
export function paginateUntrustedDbText(
  rawText: string,
  cursor?: string,
  pageBytes: number = DB_REVIEW_PAGE_BYTES,
): { readonly ok: true; readonly page: PagedUntrustedDbText } | ToolFailure {
  const sanitized = sanitizeReviewableArtifact(rawText);
  const bytes = encoder.encode(sanitized);
  const totalBytes = bytes.byteLength;

  let offset = 0;
  if (cursor !== undefined) {
    const match = CURSOR_PATTERN.exec(cursor);
    if (!match) {
      return {
        ok: false,
        error: {
          code: 'invalid_cursor',
          message: 'Cursor must match p:<byteOffset>.',
        },
      };
    }
    offset = Number(match[1]);
    if (
      !Number.isSafeInteger(offset) || offset < 0 || (totalBytes > 0 && offset >= totalBytes) ||
      (totalBytes === 0 && offset > 0)
    ) {
      return {
        ok: false,
        error: {
          code: 'invalid_cursor',
          message: `Cursor offset ${offset} is out of range for ${totalBytes} total bytes.`,
        },
      };
    }
  }

  let end = Math.min(totalBytes, offset + Math.max(128, pageBytes));
  while (end < totalBytes && end > offset && ((bytes[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  const sliceText = decoder.decode(bytes.subarray(offset, end));
  return {
    ok: true,
    page: {
      wrapped: wrapUntrustedDbData(sliceText),
      totalBytes,
      ...(end < totalBytes ? { nextCursor: `p:${end}` } : {}),
    },
  };
}

function readOptionalString(input: unknown, key: string): string | undefined {
  return isRecord(input) && typeof input[key] === 'string' ? input[key] : undefined;
}

function dbToolError(code: string, error: unknown): ToolFailure {
  if (error instanceof ConfinedPullError) {
    return {
      ok: false,
      error: { code: error.code, message: sanitizeDbDiagnostics(error.message) },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    error: { code, message: sanitizeDbDiagnostics(message) },
  };
}

/** Create the four read-only governed database tool flows (`db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`). */
export function createDbReadFlows(
  controlPlane: DbControlPlanePort,
  boundary: DbPolicyBoundary,
): Readonly<Record<'db_inspect_spaces' | 'db_plan' | 'db_check' | 'db_export_ddl', ToolFlow>> {
  return {
    db_inspect_spaces: async (input: unknown): Promise<ToolExecutionResult> => {
      const target = readOptionalString(input, 'target');
      const auth = await boundary.authorize({
        path: ['db', 'list'],
        args: target ? ['--db', target] : [],
      });
      if (!auth.ok) return auth;
      try {
        const targets = await controlPlane.inspectSpaces(target ? { target } : undefined);
        return { ok: true, value: { targets } };
      } catch (error) {
        return dbToolError('db_inspect_failed', error);
      }
    },

    db_plan: async (input: unknown): Promise<ToolExecutionResult> => {
      const target = readOptionalString(input, 'target');
      const cursor = readOptionalString(input, 'cursor');
      const auth = await boundary.authorize({
        path: ['db', 'plan'],
        args: target ? ['--db', target] : [],
      });
      if (!auth.ok) return auth;
      try {
        const planned = await controlPlane.plan(target ? { target } : undefined);
        const paged = paginateUntrustedDbText(planned.sqlText, cursor);
        if (!paged.ok) return paged;
        return {
          ok: true,
          value: {
            target: planned.target,
            physicalTarget: planned.physicalTarget,
            environment: boundary.environment,
            planHash: planned.planHash,
            baselineDigest: planned.baselineDigest,
            pendingCount: planned.migrations.length,
            spaceIds: planned.spaceIds,
            migrations: planned.migrations,
            sql: paged.page.wrapped,
            totalBytes: paged.page.totalBytes,
            ...(paged.page.nextCursor ? { nextCursor: paged.page.nextCursor } : {}),
          },
        };
      } catch (error) {
        return dbToolError('db_plan_failed', error);
      }
    },

    db_check: async (input: unknown): Promise<ToolExecutionResult> => {
      const target = readOptionalString(input, 'target');
      const auth = await boundary.authorize({
        path: ['db', 'check'],
        args: target ? ['--db', target] : [],
      });
      if (!auth.ok) return auth;
      try {
        const checked = await controlPlane.check(target ? { target } : undefined);
        return {
          ok: true,
          value: {
            target: checked.target,
            physicalTarget: checked.physicalTarget,
            status: checked.status,
            driftDetected: checked.driftDetected,
            diagnostics: wrapUntrustedDbData(checked.diagnosticsText),
            summary: sanitizeDbDiagnostics(checked.summary),
          },
        };
      } catch (error) {
        return dbToolError('db_check_failed', error);
      }
    },

    db_export_ddl: async (input: unknown): Promise<ToolExecutionResult> => {
      const target = readOptionalString(input, 'target');
      const space = readOptionalString(input, 'space');
      const cursor = readOptionalString(input, 'cursor');
      const args: string[] = [];
      if (target) args.push('--db', target);
      if (space) args.push('--space', space);
      const auth = await boundary.authorize({
        path: ['db', 'plan'],
        args,
      });
      if (!auth.ok) return auth;
      try {
        const exported = await controlPlane.exportDdl({ target, space });
        const paged = paginateUntrustedDbText(exported.ddlText, cursor);
        if (!paged.ok) return paged;
        return {
          ok: true,
          value: {
            target: exported.target,
            physicalTarget: exported.physicalTarget,
            spaceIds: exported.spaceIds,
            ddlHash: exported.ddlHash,
            ddl: paged.page.wrapped,
            totalBytes: paged.page.totalBytes,
            ...(paged.page.nextCursor ? { nextCursor: paged.page.nextCursor } : {}),
          },
        };
      } catch (error) {
        return dbToolError('db_export_ddl_failed', error);
      }
    },
  };
}
