import type { SystemDbAuditEntry, SystemDbRunOptions } from '../domain/audit.ts';
import type { PostgresQueryOptions, PostgresQueryResult } from './pool.ts';

/** Durable sink receiving immutable audit entries for privileged system database access. */
export interface SystemDbAuditSink {
  /** Persist an audit entry durably before returning. Failure blocks execution fail-closed. */
  record(entry: SystemDbAuditEntry): Promise<void>;
}

/** Separately injected capability for audited, cross-tenant system operations. */
export interface SystemDbCapability {
  /** Target bound to this system capability. */
  readonly target: string;
  /** Execute a policy-registered system operation with durable pre/post audit records. */
  run<T>(
    options: SystemDbRunOptions,
    work: (client: {
      readonly backendPid: number | undefined;
      query<Row = Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
        options?: {
          readonly mode?: 'object' | 'array';
          readonly signal?: AbortSignal;
          readonly timeout?: number;
        },
      ): Promise<{
        readonly rows: readonly Row[];
        readonly rowCount: number | null;
        readonly command?: string | null;
      }>;
    }) => Promise<T>,
  ): Promise<T>;
}

export type { PostgresQueryOptions, PostgresQueryResult };
