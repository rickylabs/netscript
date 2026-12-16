import type {
  CommandOutboxAcceptance,
  CommandOutboxRecoveryStore,
  CommandRelayFailureClass,
} from '@netscript/database/commands';
import type { CommandJson } from '../domain/values.ts';
import type {
  CommandOutboxDelivery,
  CommandOutboxRelayOptions,
  CommandRelayTelemetryPort,
} from './relay-ports.ts';

/** Attempt counts claims including crash replacements, independent of verified failures. */
export type CommandRelayDelivery = CommandOutboxDelivery & { readonly attempt: number };

/** Callback input for idempotent terminal handling. Malformed rows never expose raw bytes. */
export type CommandTerminalEvent = Readonly<
  & {
    /** Stable deduplication identity. */ id: string;
    /** Original sink. */ destination: string;
    /** Original delivery claim number. */ attempt: number;
    /** Terminal reason. */ failure: CommandRelayFailureClass;
  }
  & (
    | { decoded: true; topic: string; payload: CommandJson }
    | { decoded: false; topic?: never; payload?: never }
  )
>;

/** A subscription wakes the runner after reconnect and owns its cleanup. */
export interface CommandRelayWakeup {
  /** Subscribe before the first scan. */
  listen(wake: () => void, signal: AbortSignal): Promise<() => Promise<void>>;
}

/** Bounded, payload-free diagnostics. */
export type CommandRelayAlert =
  | 'database'
  | 'subscription'
  | 'invalid-delay'
  | 'notification'
  | 'parked'
  | 'lost-lease'
  | 'retention-unconfigured'
  | 'incomplete-stop';

/** Registered handler, invoked inside the restored command context. */
export interface CommandRelaySink {
  /** Registry key. */ readonly id: string;
  /** Resolve after acceptance. Repeated stable event IDs must be idempotent. */
  publish(
    event: CommandRelayDelivery,
    signal: AbortSignal,
  ): Promise<void | CommandOutboxAcceptance>;
}

/** Explicit host lifecycle. Use the same terminal policy on all replicas. */
export type RunCommandRelayOptions =
  & Partial<Pick<CommandOutboxRelayOptions, 'clock' | 'ids' | 'classify' | 'maxRetryDelayMs'>>
  & {
    /** Enhanced recovery store only. */ store: CommandOutboxRecoveryStore;
    /** One to 64 distinct registered destinations. */ sinks: ReadonlyMap<string, CommandRelaySink>;
    /** Stops claims before starting the graceful drain. */ signal: AbortSignal;
    /** Optional wake hints, always backed by periodic scans. */ wakeup?: CommandRelayWakeup;
    /** Cap on concurrency, 1–64, default 32. No prefetch. */ batchSize?: number;
    /** Claim limit per wave, default four. Pending callbacks each settle separately. */
    concurrency?: number;
    /** Default 30 seconds. */ leaseMs?: number;
    /** In-flight work budget, default ten seconds. Listener cleanup is awaited separately. */
    drainMs?: number;
    /** Verified failures before terminal settlement, default three. */ maxFailures?: number;
    /** Interrupted lease replacements before parking, default three. */ maxRecoveries?: number;
    /** Relative milliseconds for this failure or notification attempt. */ retryDelayMs?: (
      count: number,
    ) => number;
    /** Injectable deadline clock and interruptible sleep. */ scheduler?: {
      monotonicMs(): number;
      sleep(ms: number, signal: AbortSignal): Promise<void>;
    };
    /** Optional operator diagnostics. */ onAlert?: (
      alert: CommandRelayAlert,
      parkedId?: string,
    ) => void;
    /** The host has configured a separate pruning job. */ retentionConfigured?: boolean;
  }
  & (
    | { telemetry: CommandRelayTelemetryPort; provider: 'postgres' }
    | { telemetry?: never; provider?: never }
  )
  & (
    | {
      terminalPolicy: string;
      onTerminal: (event: CommandTerminalEvent, signal: AbortSignal) => Promise<void>;
    }
    | { terminalPolicy?: never; onTerminal?: never }
  );
