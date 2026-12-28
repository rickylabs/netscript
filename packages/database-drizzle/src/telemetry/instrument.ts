import { context, createContextKey, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { isDevelopmentRun } from '@netscript/telemetry/config';
import { createPlugin } from '../adapters/drizzle-telemetry.ts';
import { identifier, physicalName } from '../domain/order.ts';
import type { SpaceDialect } from '../domain/space.ts';
import type { TelemetrySink } from '../ports/telemetry-sink.ts';
import { createMetrics, safely } from './metrics.ts';
import {
  attributes,
  classify,
  type DbOperation,
  type DbQueryRecord,
  type DbQueryScope,
  dbSystemName,
  registry,
} from './sanitize.ts';
import type { Relations } from './names.ts';
import { cleanStatement } from './statement.ts';

const FOR_DIALECT = Symbol.for('@netscript/database-drizzle/telemetry.forDialect');

/** Trusted server configuration for one database target. */
export interface DbTelemetryOptions {
  /** Logical target name. */
  readonly target: string;
  /** Database name, without host or credentials. */
  readonly database: string;
  /**
   * SQL dialect of the target, mapped to `db.system.name` (`postgresql`, `mysql`,
   * `microsoft.sql_server`, or `sqlite`). Defaults to `'postgres'`; dialect adapters
   * fill in their own dialect automatically when omitted.
   */
  readonly dialect?: SpaceDialect;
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
   * Name the operation of a statement. An adapter prefers this name to the `operationName` of a call.
   * Without this method a statement has a span only when the call names it.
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
 * Register a fixed set of database operations for one target. Pass the returned
 * instrumentation to a dialect target, or use one plugin per reserved PostgreSQL
 * connection through `connection()`.
 * @param options Registered descriptors, optional dialect, and telemetry providers.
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
    system: dbSystemName(options.dialect ?? 'postgres'),
    explicitSystem: options.dialect !== undefined,
    target: identifier(options.target),
    database: physicalName(options.database),
    lookup: registry(options.operations),
  });
}

type Attributes = ReturnType<typeof attributes>;
type Span = ReturnType<DbTelemetryOptions['tracer']['startSpan']>;

/** Record the class of a failure. The message of a driver can hold a value. */
function describeFailure(span: Span | undefined, code = 'unknown') {
  safely(() => span?.setAttribute('error.type', code));
  safely(() => span?.recordException({ name: code, message: code }));
}

function markFailed(span: Span | undefined) {
  safely(() => span?.setStatus({ code: SpanStatusCode.ERROR }));
}

/** Holds the targets whose `instrument()` records the running query. */
const RECORDED_TARGETS = createContextKey('netscript.db.recorded_targets');

function recordedTargets(active: ReturnType<typeof context.active>): readonly string[] {
  return active.getValue(RECORDED_TARGETS) as readonly string[] | undefined ?? [];
}

/** Checked configuration of one instrumentation. */
export interface InstrumentationConfig extends Omit<DbTelemetryOptions, 'operations' | 'dialect'> {
  /** Value of `db.system.name`. */
  readonly system: string;
  /** When `true`, dialect adapters keep `system` unchanged instead of filling in their own dialect. */
  readonly explicitSystem?: boolean;
  /** Return a registered operation or throw. */
  readonly lookup: (name: string) => DbOperation;
  /** Tables that a statement can name, with their columns. */
  readonly relations?: Relations;
  /** Leave out a query that an `instrument()` with the same target records. */
  readonly automatic?: boolean;
}

/** Build the instrumentation from a checked configuration. */
export function createInstrumentation(config: InstrumentationConfig): DbInstrumentation {
  const {
    system: initialSystem,
    explicitSystem = true,
    target,
    database,
    lookup,
    relations,
    automatic,
    tracer,
    log,
  } = config;
  const metrics = createMetrics(config.meter, initialSystem, target);
  // Decided once. A later change of the environment cannot turn the text on.
  const showsText = config.queryText !== false && isDevelopmentRun();
  const views = new Map<string, DbInstrumentation>();

  function queryText(scope: DbQueryScope): string | undefined {
    if (!showsText) return undefined;
    const { statement, dialect } = scope;
    if (!statement || !dialect) return undefined;
    return safely(() => cleanStatement(statement, dialect, relations));
  }

  /** Run the work so that the automatic telemetry of the target leaves it out. */
  async function claim<T>(work: () => PromiseLike<T>): Promise<T> {
    // A lazy query starts when it is awaited, so the wait belongs inside.
    const active = context.active();
    const claimed = active.setValue(RECORDED_TARGETS, [...recordedTargets(active), target]);
    return await context.with(claimed, async () => await work());
  }

  function view(system: string): DbInstrumentation {
    const cached = views.get(system);
    if (cached) return cached;
    const described = new Map<DbOperation, [Attributes[], Attributes[]]>();

    /** Attributes without a text are the same for each query of an operation at one depth. */
    function describe(binding: DbOperation, scope: DbQueryScope): Attributes {
      const text = queryText(scope);
      const { rlsActive, txDepth } = scope;
      if (
        text !== undefined || typeof rlsActive !== 'boolean' || typeof txDepth !== 'number' ||
        !(txDepth < 8)
      ) {
        return attributes(system, target, database, binding, scope, text);
      }
      let rows = described.get(binding);
      if (!rows) described.set(binding, rows = [[], []]);
      const row = rows[rlsActive ? 1 : 0];
      return row[txDepth] ??= attributes(system, target, database, binding, { rlsActive, txDepth });
    }

    function open(attrs: Attributes, parent: NonNullable<DbQueryScope['parent']>) {
      metrics.start();
      return safely(() =>
        tracer.startSpan(
          attrs['db.query.summary'],
          { kind: SpanKind.CLIENT, attributes: attrs },
          parent,
        )
      );
    }

    function complete(
      binding: DbOperation,
      summary: string,
      durationMs: number,
      errorType: string | undefined,
    ) {
      metrics.finish(binding, durationMs, errorType, system);
      if (!log || !Number.isFinite(durationMs) || durationMs < 0) return;
      const { space } = binding;
      const record = Object.freeze({ target, space, summary, durationMs, errorType });
      safely(() => {
        const result: unknown = log(record);
        if (result !== undefined) void Promise.resolve(result).catch(() => {});
      });
    }

    function prepare(binding: DbOperation, scope: DbQueryScope): () => TelemetrySink {
      const attrs = describe(binding, scope);
      const parent = scope.parent ?? context.active();
      return () => {
        let errorType: string | undefined;
        return {
          start() {
            const span = open(attrs, parent);
            return {
              recordException: () => describeFailure(span, errorType),
              setStatus: () => markFailed(span),
              end: () => safely(() => span?.end()),
            };
          },
          failure(error) {
            errorType = classify(error);
            return { name: errorType, message: errorType };
          },
          finish: (durationMs) =>
            complete(binding, attrs['db.query.summary'], durationMs, errorType),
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
      const active = context.active();
      if (automatic && recordedTargets(active).includes(target)) return await work();
      const binding = lookup(name);
      const attrs = describe(binding, scope);
      metrics.enter();
      const span = open(attrs, scope.parent ?? active);
      const start = performance.now();
      let errorType: string | undefined;
      try {
        return await (automatic ? work() : claim(work));
      } catch (error) {
        errorType = classify(error);
        describeFailure(span, errorType);
        markFailed(span);
        throw error;
      } finally {
        complete(binding, attrs['db.query.summary'], performance.now() - start, errorType);
        safely(() => span?.end());
        metrics.leave();
      }
    }

    const instance: DbInstrumentation = {
      connection,
      observe,
      snapshotMetrics: metrics.snapshotMetrics,
      pool: (connections, pendingRequests) => metrics.pool(connections, pendingRequests, system),
      useTime: (durationMs) => metrics.useTime(durationMs, system),
      cdcLag: (durationMs) => metrics.cdcLag(durationMs, system),
      shutdown: metrics.shutdown,
      batch: (name, size) => metrics.batch(lookup(name), size, system),
    };
    Object.defineProperty(instance, FOR_DIALECT, {
      value(dialect: SpaceDialect): DbInstrumentation {
        if (explicitSystem) return instance;
        return view(dbSystemName(dialect));
      },
      enumerable: false,
      configurable: false,
    });
    views.set(system, instance);
    return instance;
  }

  return view(initialSystem);
}
