import { DbError } from '@netscript/database/contracts';
import {
  freezeAllowedOperations,
  type SystemDbAuditEntry,
  type SystemDbRunOptions,
  validateSystemRunRequest,
} from '../domain/audit.ts';
import { mapPostgresError } from '../domain/errors.ts';
import { targetIdentifier } from '../domain/identifiers.ts';
import type { SystemDbAuditSink, SystemDbCapability } from '../ports/audit.ts';
import type { PostgresClientPort, PostgresPoolPort } from '../ports/pool.ts';

/** Configuration for constructing an audited `SystemDbCapability`. */
export interface CreateSystemDbCapabilityOptions {
  /** Logical target name bound to this capability. */
  readonly target: string;
  /** Physical PostgreSQL pool used for privileged execution. */
  readonly pool: PostgresPoolPort;
  /** Explicit allowlist of permitted dotted operation identifiers. */
  readonly allowedOperations: readonly string[];
  /** Durable audit sink invoked before and after every privileged execution. */
  readonly auditSink: SystemDbAuditSink;
}

/**
 * Construct a separately injected `SystemDbCapability` for privileged cross-tenant work.
 * Unregistered operations, blank actors, or failing durable audit writes fail closed with
 * `DbError('db.policy.denied')` before running any privileged SQL.
 */
export function buildSystemDbCapability(
  options: CreateSystemDbCapabilityOptions,
): SystemDbCapability {
  const target = targetIdentifier(options.target);
  const allowed = freezeAllowedOperations(options.allowedOperations);
  const { pool, auditSink } = options;

  async function recordOrFailClosed(entry: SystemDbAuditEntry): Promise<void> {
    try {
      await auditSink.record(Object.freeze(entry));
    } catch {
      throw new DbError('db.policy.denied', { target });
    }
  }

  return Object.freeze({
    target,
    async run<T>(
      runOptions: SystemDbRunOptions,
      work: (client: PostgresClientPort) => Promise<T>,
    ): Promise<T> {
      const validated = validateSystemRunRequest(target, allowed, runOptions);
      if (runOptions.signal?.aborted) {
        throw new DbError('db.connection.timeout', { target });
      }
      const auditId = crypto.randomUUID();

      await recordOrFailClosed({
        auditId,
        target,
        operation: validated.operation,
        actor: validated.actor,
        outcome: 'started',
        timestamp: new Date().toISOString(),
        ...(validated.reason ? { reason: validated.reason } : {}),
      });

      const client = await pool.acquire(runOptions.signal);
      let retire = false;
      let committed = false;
      let failureReason: string | undefined;

      try {
        await client.query('BEGIN', [], { signal: runOptions.signal, phase: 'begin' });
        const result = await work(client);
        if (client.closed) {
          retire = true;
          const mapped = new DbError('db.connection.unavailable', { target });
          failureReason = mapped.code;
          throw mapped;
        }
        if (runOptions.signal?.aborted) {
          retire = true;
          const mapped = new DbError('db.connection.timeout', { target });
          failureReason = mapped.code;
          throw mapped;
        }
        let commitPhase = false;
        try {
          commitPhase = true;
          await client.query('COMMIT', [], {
            signal: runOptions.signal,
            phase: 'commit',
            commitPhase: true,
          });
          committed = true;
        } catch (error) {
          retire = true;
          const mapped = mapPostgresError(error, { target, commitPhase });
          failureReason = mapped.code;
          throw mapped;
        }
        return result;
      } catch (error) {
        const mapped = mapPostgresError(error, { target });
        failureReason = failureReason ?? mapped.code;
        if (!committed) {
          if (runOptions.signal?.aborted || client.closed) {
            retire = true;
          } else {
            try {
              await client.query('ROLLBACK');
            } catch {
              retire = true;
            }
          }
        }
        throw mapped;
      } finally {
        if (retire || runOptions.signal?.aborted || client.closed || client.inTransaction) {
          await client.destroy();
        }
        pool.release(client);

        try {
          await auditSink.record(Object.freeze({
            auditId,
            target,
            operation: validated.operation,
            actor: validated.actor,
            outcome: committed ? 'committed' : 'failed',
            timestamp: new Date().toISOString(),
            ...(failureReason
              ? { reason: failureReason }
              : validated.reason
              ? { reason: validated.reason }
              : {}),
          }));
        } catch {
          if (committed) {
            // Preserve the committed outcome; do not throw over a committed write.
          }
        }
      }
    },
  });
}
