import { DbError } from '@netscript/database/contracts';
import { driverFailure, settleTransaction } from '@netscript/database/driver';
import {
  freezeAllowedOperations,
  type SystemDbAuditEntry,
  type SystemDbRunOptions,
  validateSystemRunRequest,
} from '../domain/audit.ts';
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

      const { signal } = runOptions;
      const client = await pool.acquire(signal);
      let retire = false;
      let open = false;
      let failureReason: string | undefined;

      try {
        return await settleTransaction<T>({
          signal,
          async run(done) {
            await client.query('BEGIN', [], { signal, phase: 'begin' });
            open = true;
            return done(await work(client));
          },
          commit: () => client.commit({ signal }),
          rollback: async () => open && await client.rollback({ signal }),
          retire() {
            retire = true;
          },
        });
      } catch (error) {
        // An error of the application can hold anything, so the entry has only a code.
        failureReason = driverFailure(error)?.defaultError.code ??
          (error instanceof DbError ? error.code : 'db.query.failed');
        throw error;
      } finally {
        if (retire || client.closed || client.inTransaction) await client.destroy();
        pool.release(client);

        try {
          await auditSink.record(Object.freeze({
            auditId,
            target,
            operation: validated.operation,
            actor: validated.actor,
            outcome: failureReason ? 'failed' : 'committed',
            timestamp: new Date().toISOString(),
            ...(failureReason
              ? { reason: failureReason }
              : validated.reason
              ? { reason: validated.reason }
              : {}),
          }));
        } catch {
          // The transaction has ended. A missing entry must not change its result.
        }
      }
    },
  });
}
