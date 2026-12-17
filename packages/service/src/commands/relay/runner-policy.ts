import { createServiceLogger } from '@netscript/logger';
import {
  COMMAND_RELAY_FAILURE_CLASSES,
  CommandRecoveryConfigurationError,
  type CommandRelayFailureClass,
} from '@netscript/database/commands';
import { commandString } from '../application/command-identity.ts';
import { CommandRelayError } from './command-relay-error.ts';
import type {
  CommandRelayAlert,
  CommandRelaySink,
  RunCommandRelayOptions,
} from './runner-ports.ts';

type Scheduler = NonNullable<RunCommandRelayOptions['scheduler']>;
const system: Scheduler = {
  monotonicMs: () => performance.now(),
  sleep(ms, signal) {
    return new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done, { once: true });
    });
  },
};

function range(n: number, max: number, min = 1) {
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new RangeError('Invalid command relay limit');
  }
  return n;
}

/** Immutable configuration for one active relay. */
export type Runner = Readonly<
  & Pick<
    RunCommandRelayOptions,
    'store' | 'sinks' | 'signal' | 'telemetry' | 'wakeup' | 'onTerminal'
  >
  & Required<
    Pick<
      RunCommandRelayOptions,
      'concurrency' | 'leaseMs' | 'drainMs' | 'maxFailures' | 'maxRecoveries'
    >
  >
  & {
    terminalPolicy: string | null;
    alert(code: CommandRelayAlert, id?: string): void;
    delay(count: number, custom?: boolean): number;
    failure(error: unknown): CommandRelayFailureClass;
    sleep(ms: number, signal: AbortSignal): Promise<void>;
    now(): number;
    token(): string;
  }
>;

/** Validate the entire composition before subscribing to hints or opening a transaction. */
export function runnerPolicy(options: RunCommandRelayOptions): Runner {
  const {
    store,
    scheduler = system,
    telemetry,
    provider,
    signal,
    wakeup,
    classify,
    onTerminal,
    terminalPolicy,
    retryDelayMs,
    onAlert,
    ids,
    clock,
    batchSize = 32,
    concurrency = 4,
    leaseMs = 30000,
    drainMs = 10000,
    maxFailures = 3,
    maxRecoveries = 3,
    maxRetryDelayMs = 30000,
  } = options;
  range(batchSize, 64);
  range(concurrency, batchSize);
  range(leaseMs, 60000, 2000);
  range(drainMs, 60000);
  range(maxFailures, 10000);
  range(maxRecoveries, 10000);
  range(maxRetryDelayMs, 86400000);
  for (
    const key of [
      'nextDue',
      'claimDue',
      'claimPending',
      'settle',
      'settlePending',
      'pruneSettled',
    ] as const
  ) {
    if (typeof store?.[key] !== 'function') {
      throw new TypeError('Command relay requires a recovery store');
    }
  }
  if (
    !(signal instanceof AbortSignal) || typeof scheduler?.monotonicMs !== 'function' ||
    typeof scheduler.sleep !== 'function' ||
    (ids !== undefined && typeof ids?.next !== 'function') ||
    (clock !== undefined && typeof clock?.now !== 'function') ||
    (wakeup !== undefined && typeof wakeup?.listen !== 'function') ||
    (telemetry === undefined ? provider !== undefined : (provider !== 'postgres' ||
      typeof telemetry?.traceRelay !== 'function' ||
      typeof telemetry.tracePublish !== 'function')) ||
    [retryDelayMs, classify, onAlert].some((fn) => fn !== undefined && typeof fn !== 'function') ||
    (terminalPolicy === undefined ? onTerminal !== undefined : (typeof onTerminal !== 'function' ||
      !commandString(terminalPolicy, 128) || !terminalPolicy.trim() ||
      terminalPolicy.includes('\0')))
  ) throw new TypeError('Invalid command relay composition');
  const sinks = new Map<string, CommandRelaySink>();
  for (const [key, sink] of options.sinks) {
    if (
      !commandString(key) || !key.trim() || key !== sink?.id ||
      typeof sink.publish !== 'function' ||
      sinks.has(key) || sinks.size >= 64
    ) throw new TypeError('Invalid command relay sinks');
    sinks.set(key, Object.freeze({ id: key, publish: sink.publish.bind(sink) }));
  }
  if (!sinks.size) throw new TypeError('Missing command relay sinks');
  const logger = createServiceLogger('command-relay');
  function alert(code: CommandRelayAlert, id?: string) {
    try {
      if (onAlert) onAlert(code, id);
      else logger.warn('Command relay alert', { code, id, at: clock?.now() ?? new Date() });
    } catch { /* Reporting cannot change an outcome. */ }
  }
  function delay(count: number, custom = true): number {
    if (custom && retryDelayMs) {
      try {
        return range(retryDelayMs(count), maxRetryDelayMs);
      } catch {
        alert('invalid-delay');
      }
    }
    const ceiling = Math.min(maxRetryDelayMs, 250 * 2 ** Math.min(20, count - 1));
    return Math.ceil(ceiling * (0.5 + Math.random() * 0.5));
  }
  function failure(error: unknown): CommandRelayFailureClass {
    if (error instanceof CommandRelayError) return error.failure;
    try {
      const value = classify?.(error);
      if (value && COMMAND_RELAY_FAILURE_CLASSES.includes(value)) return value;
    } catch { /* Unclassified failure. */ }
    return 'unavailable';
  }
  async function sleep(ms: number, signal: AbortSignal) {
    if (signal.aborted) return;
    try {
      await scheduler.sleep(ms, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  function token() {
    const value = ids ? ids.next() : crypto.randomUUID();
    if (!commandString(value) || !value.trim() || value.includes('\0')) {
      throw new CommandRecoveryConfigurationError('Invalid lease token');
    }
    return value;
  }
  function now() {
    const ms = scheduler.monotonicMs();
    if (!Number.isFinite(ms)) {
      throw new CommandRecoveryConfigurationError('Invalid monotonic clock');
    }
    return ms;
  }
  return Object.freeze({
    store,
    sinks,
    signal,
    telemetry,
    wakeup,
    delay,
    failure,
    alert,
    sleep,
    now,
    token,
    concurrency,
    leaseMs,
    drainMs,
    maxFailures,
    maxRecoveries,
    onTerminal,
    terminalPolicy: terminalPolicy ?? null,
  });
}
