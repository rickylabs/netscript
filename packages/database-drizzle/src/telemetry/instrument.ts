import { context, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { isDevelopmentRun } from '@netscript/telemetry/config';
import { createPlugin } from '../adapters/drizzle-telemetry.ts';
import { identifier, physicalName } from '../domain/order.ts';
import type { TelemetrySink } from '../ports/telemetry-sink.ts';
import { createMetrics, safely } from './metrics.ts';
import {
  attributes,
  classify,
  type DbOperation,
  type DbQueryRecord,
  type DbQueryScope,
  registry,
} from './sanitize.ts';
import type { Relations } from './names.ts';
import { cleanStatement } from './statement.ts';

/** Trusted server configuration for one PostgreSQL target. */
export interface DbTelemetryOptions {
  /** Logical target name. */
  readonly target: string;
  /** Database name, without host or credentials. */
  readonly database: string;
  /** Explicit registry. Per-query code selects a key only. */
  readonly operations: readonly DbOperation[];
  /** NetScript meter adapter. */
  readonly meter:
    & Pick<
      ReturnType<(typeof import('@netscript/telemetry/otel'))['createOtelDenoMeter']>,
      'getMeter'
    >
    & {
      /** Export buffered observations on shutdown. */
      forceFlush(): void | Promise<void>;
    };
  /** Explicit tracer. The underlying plugin never selects a global tracer. */
  readonly tracer: {
    /** Start a client span with only registered attributes and the caller's parent. */
    startSpan(
      name: string,
      options: {
        kind: (typeof import('@opentelemetry/api'))['SpanKind']['CLIENT'];
        attributes: Readonly<Record<string, string | boolean | number>>;
      },
      parent: NonNullable<DbQueryScope['parent']>,
    ): {
      /** Add the bounded failure classification. */
      setAttribute(name: string, value: string): void;
      /** Record the classification without driver details or a stack trace. */
      recordException(exception: { name: string; message: string }): void;
      /** Mark the operation as failed without a status message. */
      setStatus(
        status: { code: (typeof import('@opentelemetry/api'))['SpanStatusCode']['ERROR'] },
      ): void;
      /** Finish this query's span. */
      end(): void;
    };
  };
  /** Optional synchronous, structured completion sink. */
  readonly log?: (record: DbQueryRecord) => void;
  /**
   * Set to `false` to leave the statement out of the spans in development too. Every other
   * environment has no statement, whatever this option says.
   */
  readonly queryText?: boolean;
}

/** Bind one stable plugin to one exclusively borrowed physical connection. */
export interface InstrumentedConnection {
  /** Install in the driver's plugins array before opening the connection. */
  readonly plugin: ReturnType<(typeof import('drizzle-orm/postgres/client/telemetry'))['otel']>;
  /** Capture a registered operation and parent until the awaited work settles. */
  run<T>(name: string, scope: DbQueryScope, work: () => PromiseLike<T>): Promise<T>;
}

/** Target-wide instrumentation and aggregate query counters. */
export interface DbInstrumentation {
  /** Take a point-in-time snapshot of query counters. */
  snapshotMetrics(): Readonly<{
    queries: number;
    inFlight: number;
    failures: number;
    durationMs: number;
  }>;
  /** Allocate one binding per physical connection. */
  connection(): InstrumentedConnection;
  /** Observe one dialect-neutral query execution with registered span, metric, and log recording. */
  observe<T>(name: string, scope: DbQueryScope, work: () => PromiseLike<T>): Promise<T>;
  /**
   * Return the registered operation for a statement that the caller did not name. Without this method
   * such a statement has no span.
   */
  operation?(
    space: string,
    command: DbOperation['operation'],
    collection: string,
  ): string | undefined;
  /** Update the measured connection count and queue length. */
  pool(connections: number, pendingRequests: number): void;
  /** Record the duration of a completed checkout in milliseconds. */
  useTime(durationMs: number): void;
  /** Record the size of a submitted batch for a registered operation. */
  batch(name: string, size: number): void;
  /** Record measured change-stream lag in milliseconds. */
  cdcLag(durationMs: number): void;
  /** Drain active measurements, flush once and remove gauge callbacks. */
  shutdown(): Promise<void>;
}

/**
 * Register a fixed set of PostgreSQL operations. Use one plugin per connection
 * and run each physical operation through that connection's exclusive binding.
 * @param options Registered descriptors and the service's telemetry providers.
 * @returns A telemetry port shared by connections for this target.
 * @example
 * ```ts
 * import { instrument, type DbTelemetryOptions } from '@netscript/database-drizzle/telemetry';
 * function observe(options: DbTelemetryOptions) {
 *   const db = instrument(options);
 *   db.pool(4, 0);
 *   return db;
 * }
 * ```
 */
export function instrument(options: DbTelemetryOptions): DbInstrumentation {
  return createInstrumentation({
    ...options,
    system: 'postgresql',
    target: identifier(options.target),
    database: physicalName(options.database),
    lookup: registry(options.operations),
  });
}

/** Checked configuration of one instrumentation. */
export interface InstrumentationConfig extends Omit<DbTelemetryOptions, 'operations'> {
  /** Value of `db.system.name`. */
  readonly system: string;
  /** Return a registered operation or throw. */
  readonly lookup: (name: string) => DbOperation;
  /** Tables that a statement can name, with their columns. */
  readonly relations?: Relations;
}

/** Build the instrumentation from a checked configuration. */
export function createInstrumentation(config: InstrumentationConfig): DbInstrumentation {
  const { system, target, database, lookup, relations, tracer, log } = config;
  const metrics = createMetrics(config.meter, system, target);
  // Decided once. A later change of the environment cannot turn the text on.
  const showsText = config.queryText !== false && isDevelopmentRun();

  function queryText(scope: DbQueryScope): string | undefined {
    if (!showsText) return undefined;
    const { statement, dialect } = scope;
    if (!statement || !dialect) return undefined;
    return safely(() => cleanStatement(statement, dialect, relations));
  }

  function prepare(binding: DbOperation, scope: DbQueryScope): () => TelemetrySink {
    const attrs = attributes(system, target, database, binding, scope, queryText(scope));
    const summary = attrs['db.query.summary'];
    const parent = scope.parent ?? context.active();
    return () => {
      let errorType: string | undefined;
      return {
        start() {
          metrics.start();
          const span = safely(() =>
            tracer.startSpan(summary, { kind: SpanKind.CLIENT, attributes: attrs }, parent)
          );
          return {
            recordException() {
              const code = errorType ?? 'unknown';
              safely(() => span?.setAttribute('error.type', code));
              safely(() => span?.recordException({ name: code, message: code }));
            },
            setStatus() {
              safely(() => span?.setStatus({ code: SpanStatusCode.ERROR }));
            },
            end() {
              safely(() => span?.end());
            },
          };
        },
        failure(error) {
          errorType = classify(error);
          return { name: errorType, message: errorType };
        },
        finish(durationMs) {
          metrics.finish(binding, durationMs, errorType);
          if (log && Number.isFinite(durationMs) && durationMs >= 0) {
            const record = Object.freeze({
              target,
              space: binding.space,
              summary,
              durationMs,
              errorType,
            });
            safely(() => {
              const result: unknown = log(record);
              if (result !== undefined) void Promise.resolve(result).catch(() => {});
            });
          }
        },
      };
    };
  }

  function connection(): InstrumentedConnection {
    // A socket may flush from a different async context than the caller's.
    // Bind to the reservation, then retain the exact span in the driver's token.
    let current: (() => TelemetrySink) | undefined;
    const plugin = createPlugin(() => current?.());
    return {
      plugin,
      async run(name, scope, work) {
        if (current) throw new TypeError('Connection already in use.');
        const capture = prepare(lookup(name), scope);
        metrics.enter();
        current = capture;
        try {
          return await work();
        } finally {
          current = undefined;
          metrics.leave();
        }
      },
    };
  }

  async function observe<T>(
    name: string,
    scope: DbQueryScope,
    work: () => PromiseLike<T>,
  ): Promise<T> {
    const capture = prepare(lookup(name), scope);
    metrics.enter();
    const sink = capture();
    const span = sink.start();
    const start = performance.now();
    try {
      const result = await work();
      sink.finish(performance.now() - start);
      span.end();
      return result;
    } catch (error) {
      sink.failure(error);
      span.recordException();
      span.setStatus();
      sink.finish(performance.now() - start);
      span.end();
      throw error;
    } finally {
      metrics.leave();
    }
  }

  return {
    connection,
    observe,
    snapshotMetrics: metrics.snapshotMetrics,
    pool: metrics.pool,
    useTime: metrics.useTime,
    cdcLag: metrics.cdcLag,
    shutdown: metrics.shutdown,
    batch: (name, size) => metrics.batch(lookup(name), size),
  };
}
