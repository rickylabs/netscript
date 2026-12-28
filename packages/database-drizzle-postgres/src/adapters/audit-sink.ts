import type { SystemDbAuditEntry } from '../domain/audit.ts';
import { resolvePostgresConnection } from '../domain/capabilities.ts';
import { pgIdentifier, quoteIdent, targetIdentifier } from '../domain/identifiers.ts';
import type { SystemDbAuditSink } from '../ports/audit.ts';
import type { PostgresPoolPort } from '../ports/pool.ts';
import { createNativePostgresPool } from './postgres-pool.ts';

/** Options for creating a durable PostgreSQL-backed `SystemDbAuditSink`. */
export interface PostgresAuditSinkOptions {
  /** Logical target identifier. */
  readonly target: string;
  /** PostgreSQL connection URL or lazy resolver used to commit audit entries out-of-band. */
  readonly connection: string | (() => string);
  /** Schema hosting the durable audit log table. Defaults to `'ns_audit'`. */
  readonly schema?: string;
  /** Durable audit table name. Defaults to `'system_db_audit'`. */
  readonly table?: string;
  /** Auto-create schema and table on first write. Defaults to `false`. */
  readonly ensureTable?: boolean;
}

/**
 * Create a durable PostgreSQL audit sink that commits entries via `pool.outsideTransaction(...)`
 * so audit records survive rollbacks of the privileged callback.
 *
 * @param options Target, connection and audit table coordinates.
 * @returns A `SystemDbAuditSink` writing to PostgreSQL outside any caller transaction.
 * @example
 * ```ts
 * import { createPostgresAuditSink } from '@netscript/database-drizzle-postgres';
 * const sink = createPostgresAuditSink({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 *   ensureTable: true,
 * });
 * ```
 */
export function createPostgresAuditSink(
  options: {
    readonly target: string;
    readonly connection: string | (() => string);
    readonly schema?: string;
    readonly table?: string;
    readonly ensureTable?: boolean;
  },
): SystemDbAuditSink & AsyncDisposable {
  const target = targetIdentifier(options.target);
  const schema = pgIdentifier(options.schema ?? 'ns_audit', 'schema');
  const table = pgIdentifier(options.table ?? 'system_db_audit', 'table');
  const qualified = `${quoteIdent(schema, 'schema')}.${quoteIdent(table, 'table')}`;
  const url = resolvePostgresConnection(options.connection, target);
  const pool: PostgresPoolPort = createNativePostgresPool({ target, url, max: 2 });
  let initialized = !options.ensureTable;

  return {
    async record(entry: SystemDbAuditEntry): Promise<void> {
      await pool.outsideTransaction(async (client) => {
        if (!initialized) {
          await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema, 'schema')}`);
          await client.query(
            `CREATE TABLE IF NOT EXISTS ${qualified} (
              id bigserial PRIMARY KEY,
              audit_id text NOT NULL,
              target text NOT NULL,
              operation text NOT NULL,
              actor text NOT NULL,
              outcome text NOT NULL,
              reason text,
              recorded_at timestamptz NOT NULL
            )`,
          );
          initialized = true;
        }
        await client.query(
          `INSERT INTO ${qualified} (audit_id, target, operation, actor, outcome, reason, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
          [
            entry.auditId,
            entry.target,
            entry.operation,
            entry.actor,
            entry.outcome,
            entry.reason ?? null,
            entry.timestamp,
          ],
        );
      });
    },
    async [Symbol.asyncDispose](): Promise<void> {
      await pool.end();
    },
  };
}
