import { DbError } from '@netscript/database/contracts';
import { operationIdentifier, requireNonEmptyToken, targetIdentifier } from './identifiers.ts';

/** Durable audit record written for every `SystemDbCapability` invocation. */
export interface SystemDbAuditEntry {
  /** Unique invocation correlation identifier. */
  readonly auditId: string;
  /** Logical target name. */
  readonly target: string;
  /** Registered policy operation identifier. */
  readonly operation: string;
  /** Verified actor identifier responsible for the invocation. */
  readonly actor: string;
  /** Lifecycle phase recorded durably (`started`, `committed`, or `failed`). */
  readonly outcome: 'started' | 'committed' | 'failed';
  /** ISO-8601 UTC timestamp of the audit event. */
  readonly timestamp: string;
  /** Optional sanitized reason token (never raw SQL or secrets). */
  readonly reason?: string;
}

/** Options supplied to `SystemDbCapability.run(...)`. */
export interface SystemDbRunOptions {
  /** Registered policy operation identifier (must be in `allowedOperations`). */
  readonly operation: string;
  /** Verified actor identifier (must be non-empty). */
  readonly actor: string;
  /** Optional bounded reason string recorded in the audit log. */
  readonly reason?: string;
  /** Optional cancellation signal for the privileged callback. */
  readonly signal?: AbortSignal;
}

/** Validate and normalize an allowlist of system operation IDs. */
export function freezeAllowedOperations(operations: readonly string[]): ReadonlySet<string> {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new TypeError('SystemDbCapability requires at least one allowed operation.');
  }
  const set = new Set<string>();
  for (const op of operations) set.add(operationIdentifier(op));
  return set;
}

/** Validate a `SystemDbCapability.run` request against the registered allowlist. */
export function validateSystemRunRequest(
  target: string,
  allowed: ReadonlySet<string>,
  options: SystemDbRunOptions,
): { readonly operation: string; readonly actor: string; readonly reason?: string } {
  const safeTarget = targetIdentifier(target);
  if (
    !options || typeof options !== 'object' ||
    typeof options.operation !== 'string' || !allowed.has(options.operation)
  ) {
    throw new DbError('db.policy.denied', { target: safeTarget });
  }
  const actor = requireNonEmptyToken(options.actor, 'db.policy.denied', safeTarget);
  let reason: string | undefined;
  if (options.reason !== undefined) {
    if (
      typeof options.reason !== 'string' || options.reason.includes('\0') ||
      options.reason.length > 256
    ) {
      throw new DbError('db.policy.denied', { target: safeTarget });
    }
    reason = options.reason.trim() || undefined;
  }
  return { operation: options.operation, actor, reason };
}
