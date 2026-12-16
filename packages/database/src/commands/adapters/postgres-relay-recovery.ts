import { getGlobalTracingHelper, type TracingHelper } from '@prisma/instrumentation-contract';
import {
  type CommandOutboxRecoveryStore,
  type CommandOutboxSettlement,
  type CommandPendingRow,
  type CommandRecoveryClaim,
  CommandRecoveryConfigurationError,
  type CommandRecoveryRow,
} from '../../../ports/command-outbox-recovery.ts';
import { COMMAND_RELAY_FAILURE_CLASSES } from '../../../ports/command-outbox-relay.ts';
import type { CommandOutboxRetentionStore } from '../../../ports/command-outbox-retention.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import type { PostgresCommandStoreOptions } from './create-postgres-command-store.ts';
import { postgresCommandCode } from './postgres-command-errors.ts';
import { identity, instant } from './postgres-relay-values.ts';
import {
  CLAIM_DUE,
  CLAIM_PENDING,
  NEXT_DUE,
  SETTLE,
  SETTLE_PENDING,
} from './postgres-relay-statements.ts';

/** The root and the supplied transaction bridge must share one consumer-owned pool. */
export type PostgresCommandRecoveryOptions =
  & PostgresCommandStoreOptions
  & Readonly<{
    /** Requires the additive recovery migration. */ recovery: true;
    /** Root client for the autocommit due check. */
    root: Pick<PostgresCommandClient, '$queryRawUnsafe'> & {
      $transaction<TResult>(
        work: (tx: PostgresCommandClient) => Promise<TResult>,
      ): Promise<TResult>;
    };
  }>;

type Transaction<TTx> = <T>(work: (tx: TTx) => Promise<T>, signal: AbortSignal) => Promise<T>;
type Raw<T> = Omit<T, 'traceparent' | 'tracestate'> & {
  traceparent: string | null;
  tracestate: string | null;
};
type Due = {
  deliveryInMs: number | null;
  pendingInMs: number | null;
  compatible: boolean;
  migrated: boolean;
};

// Optional private capability on NetScript's compact helper. Other Prisma helpers, including
// older versions, keep tracing every statement. No tracing module or provider is installed here.
type PollHelper = TracingHelper & {
  netscriptObserveNextDue?<T>(sql: string, read: (empty: () => void) => Promise<T>): Promise<T>;
};

function bounded(value: number, max: number, min = 1): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError('Invalid command relay recovery policy');
  }
  return value;
}

function policyId(value: string | null): string | null {
  if (value === null) return null;
  if (new TextEncoder().encode(identity(value)).length > 128 || value.includes('\0')) {
    throw new TypeError('Invalid terminal policy');
  }
  return value;
}

function claimValues(input: Omit<CommandRecoveryClaim, 'maxRecoveries'>) {
  return [
    bounded(input.limit, 64),
    identity(input.claimToken),
    bounded(input.leaseMs, 60000, 2000),
  ];
}

function decodeRow<T extends Raw<CommandRecoveryRow>>({ traceparent, tracestate, ...row }: T) {
  return Object.freeze({
    ...row,
    claimUntil: instant(row.claimUntil),
    ...(traceparent === null ? {} : { traceparent }),
    ...(tracestate === null ? {} : { tracestate }),
  });
}

function serialize(row: CommandOutboxSettlement) {
  const lease = {
    id: identity(row.id),
    token: identity(row.claimToken),
    expiry: instant(row.claimUntil),
    result: row.result,
  };
  if (row.result === 'unstarted') return lease;
  if (row.result === 'published') {
    return row.acceptance === undefined ? lease : {
      ...lease,
      acceptance: identity(row.acceptance.identity),
      accepted: instant(row.acceptance.acceptedAt),
    };
  }
  if (row.result !== 'failed' || !COMMAND_RELAY_FAILURE_CLASSES.includes(row.failure)) {
    throw new TypeError('Invalid command relay outcome');
  }
  return {
    ...lease,
    failure: row.failure,
    delay: row.retryDelayMs === null ? null : bounded(row.retryDelayMs, 86400000),
  };
}

/** Compose recovery with the same bounded transaction and retention implementation. */
export function postgresRelayRecovery<TTx extends PostgresCommandClient>(
  { root }: PostgresCommandRecoveryOptions,
  transaction: Transaction<TTx>,
  retention: CommandOutboxRetentionStore,
): CommandOutboxRecoveryStore {
  if (typeof root?.$queryRawUnsafe !== 'function' || typeof root.$transaction !== 'function') {
    throw new TypeError('Relay recovery requires a root query client');
  }
  return Object.freeze<CommandOutboxRecoveryStore>({
    ...retention,
    nextDue(policy, signal) {
      const helper: PollHelper | undefined = getGlobalTracingHelper();
      const observe = helper?.netscriptObserveNextDue;
      return typeof observe === 'function' ? observe(NEXT_DUE, read) : read();

      async function read(empty?: () => void) {
        signal.throwIfAborted();
        let rows: Due[];
        try {
          rows = await root.$queryRawUnsafe<Due[]>(NEXT_DUE, policyId(policy));
        } catch (error) {
          const code = postgresCommandCode(error) ??
            (error instanceof Error ? Reflect.get(error, 'code') : undefined);
          if (['42P01', '42703', 'P2021', 'P2022'].includes(code)) {
            throw new CommandRecoveryConfigurationError(
              'Apply the command outbox recovery migration',
              { cause: error },
            );
          }
          throw error;
        }
        const [due] = rows;
        if (!due.migrated) {
          throw new CommandRecoveryConfigurationError('Missing outbox recovery migration');
        }
        if (!due.compatible) {
          throw new CommandRecoveryConfigurationError('Pending terminal policy mismatch');
        }
        signal.throwIfAborted();
        const { deliveryInMs, pendingInMs } = due;
        if (
          empty && Array.isArray(rows) && rows.length === 1 &&
          due.migrated === true && due.compatible === true &&
          deliveryInMs === null && pendingInMs === null
        ) empty();
        return { deliveryInMs, pendingInMs };
      }
    },
    async claimDue(input, signal) {
      const { onParked } = input;
      const values = [...claimValues(input), bounded(input.maxRecoveries, 10000)];
      const rows = await transaction(
        (tx) =>
          tx.$queryRawUnsafe<(Raw<CommandRecoveryRow> & { park: boolean })[]>(CLAIM_DUE, ...values),
        signal,
      );
      const claimed = [];
      for (const { park, ...row } of rows) {
        if (park) {
          try {
            onParked?.(row.id);
          } catch { /* Diagnostics cannot undo a committed park. */ }
        } else claimed.push(decodeRow(row));
      }
      return Object.freeze(claimed);
    },
    async settle(rows, policy, signal) {
      bounded(rows.length, 64);
      const entries = rows.map(serialize);
      if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
        throw new TypeError('Duplicate settlement');
      }
      const values = [
        JSON.stringify(entries),
        bounded(policy.maxFailures, 10000),
        policyId(policy.terminalPolicy),
      ];
      const changed = await transaction(
        (tx) => tx.$queryRawUnsafe<{ id: string }[]>(SETTLE, ...values),
        signal,
      );
      return Object.freeze(changed.map(({ id }) => id));
    },
    async claimPending(input, signal) {
      const policy = policyId(input.terminalPolicy);
      if (!policy) throw new TypeError('Missing terminal policy');
      const values = [...claimValues(input), policy];
      const rows = await transaction(
        (tx) => tx.$queryRawUnsafe<Raw<CommandPendingRow>[]>(CLAIM_PENDING, ...values),
        signal,
      );
      return Object.freeze(rows.map(decodeRow));
    },
    async settlePending(lease, outcome, signal) {
      const values = [
        identity(lease.id),
        identity(lease.claimToken),
        instant(lease.claimUntil).toISOString(),
        outcome === 'ack' || outcome === 'unstarted'
          ? null
          : bounded(outcome.retryDelayMs, 86400000),
        outcome === 'unstarted',
      ];
      return await transaction((tx) => tx.$executeRawUnsafe(SETTLE_PENDING, ...values), signal) ===
        1;
    },
  });
}
