/**
 * oRPC OpenTelemetry plugin adapter.
 *
 * Registers oRPC's first-party OpenTelemetry instrumentation and annotates the
 * active oRPC span with NetScript RPC attributes.
 *
 * @module
 */

// Pin oRPC's instrumentation peer in the published graph.
import '@opentelemetry/instrumentation';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { ORPCInstrumentation, type ORPCInstrumentationConfig } from '@orpc/opentelemetry';
import type { Attributes, AttributeValue } from '../application/mod.ts';
import { hasActiveGlobalTracerProvider } from '../adapters/otel/tracer-state.ts';
import { isTelemetryEnabled } from '../config/mod.ts';
import { installCompactTracing, scopeOrpcTracing, withVerboseDetail } from './compact-tracing.ts';
import type { GenericHandlerOptions } from './_types.ts';
import {
  attachRootHandlerInterceptor,
  extractInputKeys,
  resolveErrorHttpStatus,
} from './_utils.ts';

let sharedInstrumentation: ORPCInstrumentation | undefined;

/**
 * Options for the oRPC tracing plugin.
 */
export interface TracingPluginOptions {
  /**
   * Service name for rpc.service attribute.
   * If not provided, defaults to 'unknown'.
   */
  serviceName?: string;

  /** Select a single procedure span or the default detailed oRPC instrumentation. */
  traceDetail?: 'compact' | 'verbose';

  /**
   * Whether to record input keys (not values) in span attributes.
   * Useful for debugging without exposing sensitive data.
   * @default true
   */
  recordInputKeys?: boolean;

  /**
   * Maximum number of input keys to record.
   * Prevents attribute explosion for large inputs.
   * @default 20
   */
  maxInputKeys?: number;

  /**
   * Custom attribute prefix for all attributes set by this plugin.
   * @default '' (no prefix)
   */
  attributePrefix?: string;

  /** Process-wide propagation through oRPC's shared verbose tracer. */
  propagation?: {
    /** Read incoming trace context. Defaults to true. */
    extract?: boolean;
    /** Write outgoing trace context. Defaults to true. */
    inject?: boolean;
  };

  /**
   * Optional upstream oRPC instrumentation config.
   */
  instrumentationConfig?: {
    /** Whether to enable the instrumentation. */
    enabled?: boolean;
    /** Automatic OpenTelemetry context and span propagation. */
    propagation?:
      | boolean
      | {
        /** Read incoming trace context. Defaults to true. */
        extract?: boolean;
        /** Write outgoing trace context. Defaults to true. */
        inject?: boolean;
      };
  };

  /**
   * Optional instrumentation instance for tests or custom composition roots.
   */
  instrumentation?: {
    /** Enable the instrumentation instance. */
    enable(): void;
  };

  /**
   * Optional active-span reader for tests. Production uses
   * `trace.getActiveSpan()`.
   */
  activeSpanProvider?: () =>
    | {
      /** Set a single span attribute. */
      setAttribute(
        key: string,
        value: string | number | boolean | string[] | number[] | boolean[],
      ): unknown;
      /** Set multiple span attributes. */
      setAttributes(
        attributes: Record<
          string,
          string | number | boolean | string[] | number[] | boolean[] | undefined
        >,
      ): unknown;
      /** Set the span status. */
      setStatus(status: { code: 0 | 1 | 2; message?: string }): unknown;
      /** Add an event to the span. */
      addEvent(
        name: string,
        attributes?: Record<
          string,
          string | number | boolean | string[] | number[] | boolean[] | undefined
        >,
      ): unknown;
      /** Record an exception on the span. */
      recordException(exception: Error): unknown;
    }
    | undefined;

  /**
   * Optional error-code to HTTP-status map used when thrown errors omit `.status`.
   */
  errorStatusMap?: Readonly<Record<string, number>>;
}

interface ErrorLike {
  readonly message?: string;
  readonly code?: string;
  readonly status?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function readProperty(source: unknown, key: string): unknown {
  return isRecord(source) ? source[key] : undefined;
}

function toErrorLike(error: unknown): ErrorLike {
  if (error instanceof Error) {
    const code = readProperty(error, 'code');
    const status = readProperty(error, 'status');
    return {
      message: error.message,
      ...(typeof code === 'string' ? { code } : {}),
      ...(typeof status === 'number' ? { status } : {}),
    };
  }
  if (isRecord(error)) {
    const message = readProperty(error, 'message');
    const code = readProperty(error, 'code');
    const status = readProperty(error, 'status');
    return {
      ...(typeof message === 'string' ? { message } : {}),
      ...(typeof code === 'string' ? { code } : {}),
      ...(typeof status === 'number' ? { status } : {}),
    };
  }
  return { message: String(error) };
}

type ActiveSpanLike = NonNullable<
  ReturnType<NonNullable<TracingPluginOptions['activeSpanProvider']>>
>;

function recordException(span: ActiveSpanLike, error: unknown): void {
  span.recordException(error instanceof Error ? error : new Error(String(error)));
}

function prefixedAttributes(
  prefix: string,
  attributes: Readonly<Record<string, AttributeValue>>,
): Attributes {
  const result: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    result[`${prefix}${key}`] = value;
  }
  return result;
}

function getOrCreateInstrumentation(
  config?: ORPCInstrumentationConfig,
): ORPCInstrumentation {
  if (!sharedInstrumentation) {
    sharedInstrumentation = new ORPCInstrumentation(config);
  } else if (config?.propagation !== undefined) {
    // A default handler can enable instrumentation before the host configures it.
    sharedInstrumentation.setConfig({
      ...sharedInstrumentation.getConfig(),
      propagation: config.propagation,
    });
  }
  // A service can be built after the host replaces its global tracer provider.
  sharedInstrumentation.setTracerProvider(trace.getTracerProvider());
  return sharedInstrumentation;
}

/**
 * Register oRPC's first-party OpenTelemetry instrumentation.
 *
 * @param config - Optional upstream instrumentation config.
 * @returns The enabled instrumentation handle.
 */
export function registerORPCInstrumentation(
  config?: {
    /** Whether to enable the instrumentation. */
    enabled?: boolean;
    /** Automatic OpenTelemetry context and span propagation. */
    propagation?:
      | boolean
      | {
        /** Read incoming trace context. Defaults to true. */
        extract?: boolean;
        /** Write outgoing trace context. Defaults to true. */
        inject?: boolean;
      };
  },
): {
  /** Enable the instrumentation. */
  enable(): void;
  /** Disable the instrumentation. */
  disable(): void;
  /** Report whether the instrumentation is enabled. */
  isEnabled(): boolean;
} {
  const instrumentation = getOrCreateInstrumentation(config);
  instrumentation.enable();
  scopeOrpcTracing();
  return instrumentation;
}

/**
 * TracingPlugin for oRPC handlers.
 *
 * The plugin delegates span creation and lifecycle to `@orpc/opentelemetry`
 * `ORPCInstrumentation`. Its interceptors only enrich the active upstream span:
 * - `rpc.system`: Always "orpc"
 * - `rpc.service`: The service name
 * - `rpc.method`: The full procedure path (e.g. "v1.users.list")
 * - `rpc.input_keys`: Comma-separated list of input keys (optional)
 * - `netscript.rpc.*`: NetScript RPC attributes
 *
 * @example
 * ```ts
 * import { createRPCHandler, type ServiceRouter } from '@netscript/service';
 * import { TracingPlugin } from '@netscript/telemetry/orpc';
 *
 * declare const router: ServiceRouter;
 *
 * const rpcHandler = createRPCHandler(router, {
 *   tracing: false,
 *   plugins: [
 *     new TracingPlugin({ serviceName: 'users' }),
 *   ],
 * });
 * ```
 */
export class TracingPlugin {
  private readonly options: Required<
    Omit<
      TracingPluginOptions,
      | 'activeSpanProvider'
      | 'errorStatusMap'
      | 'instrumentation'
      | 'instrumentationConfig'
      | 'propagation'
    >
  >;
  private readonly errorStatusMap?: Readonly<Record<string, number>>;
  private readonly explicitInstrumentation?: { enable(): void };
  private readonly instrumentationConfig?: TracingPluginOptions['instrumentationConfig'];
  private readonly hasExplicitTelemetryHooks: boolean;
  private readonly activeSpanProvider: () => ActiveSpanLike | undefined;

  /**
   * Stable plugin name used by oRPC v2 `OrderablePlugin` ordering.
   */
  readonly name: string = 'netscript-tracing';

  /**
   * Wrap the built-in tracing interceptor in the selected detail scope.
   */
  readonly after: readonly string[] = ['~tracing'];

  /**
   * Create an oRPC tracing plugin.
   */
  constructor(options: TracingPluginOptions = {}) {
    this.explicitInstrumentation = options.instrumentation;
    this.instrumentationConfig = options.propagation === undefined
      ? options.instrumentationConfig
      : { ...options.instrumentationConfig, propagation: options.propagation };
    this.hasExplicitTelemetryHooks = options.instrumentation !== undefined ||
      options.activeSpanProvider !== undefined;
    this.activeSpanProvider = options.activeSpanProvider ?? (() => trace.getActiveSpan());
    this.errorStatusMap = options.errorStatusMap;
    this.options = {
      serviceName: options.serviceName ?? 'unknown',
      traceDetail: options.traceDetail ?? 'verbose',
      recordInputKeys: options.recordInputKeys ?? true,
      maxInputKeys: options.maxInputKeys ?? 20,
      attributePrefix: options.attributePrefix ?? '',
    };
  }

  #isTracingActive(): boolean {
    return this.hasExplicitTelemetryHooks || isTelemetryEnabled() ||
      hasActiveGlobalTracerProvider();
  }

  /**
   * Initialize the plugin by registering upstream instrumentation and adding
   * NetScript attribute interceptors to the handler options.
   */
  init<T extends object>(options: T): T {
    const handlerOptions: GenericHandlerOptions = options;
    if (this.options.traceDetail === 'compact') {
      installCompactTracing(
        handlerOptions,
        this.options.serviceName,
        this.options.attributePrefix,
        () => this.#isTracingActive(),
      );
      return options;
    }
    let instrumentationEnabled = false;
    const ensureInstrumentationEnabled = (): void => {
      if (instrumentationEnabled) {
        return;
      }
      instrumentationEnabled = true;
      const instrumentation = this.explicitInstrumentation ??
        getOrCreateInstrumentation(this.instrumentationConfig);
      instrumentation.enable();
      scopeOrpcTracing();
    };

    if (this.#isTracingActive()) {
      ensureInstrumentationEnabled();
    }

    const { serviceName, recordInputKeys, maxInputKeys, attributePrefix } = this.options;
    const errorStatusMap = this.errorStatusMap;

    handlerOptions.routingInterceptors ??= [];
    handlerOptions.routingInterceptors.unshift(({ next }) => {
      if (this.#isTracingActive()) ensureInstrumentationEnabled();
      return withVerboseDetail(next);
    });
    attachRootHandlerInterceptor(handlerOptions, (options) => {
      if (!this.#isTracingActive()) {
        return options.next();
      }
      ensureInstrumentationEnabled();
      return withVerboseDetail(async () => {
        const span = this.activeSpanProvider();
        span?.setAttributes(prefixedAttributes(attributePrefix, {
          'rpc.system': 'orpc',
          'rpc.service': serviceName,
          'netscript.rpc.transport': 'orpc',
        }));

        try {
          const result = await options.next();
          span?.setStatus({ code: SpanStatusCode.OK });
          return result;
        } catch (error) {
          if (span) {
            const err = toErrorLike(error);
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: err.message,
            });
            span.setAttributes(prefixedAttributes(attributePrefix, {
              'rpc.error.code': err.code ?? 'UNKNOWN',
            }));
            recordException(span, error);
          }
          throw error;
        }
      });
    });

    handlerOptions.clientInterceptors ??= [];
    handlerOptions.clientInterceptors.push((options) => {
      if (!this.#isTracingActive()) {
        return options.next();
      }
      ensureInstrumentationEnabled();
      return (async () => {
        const span = this.activeSpanProvider();
        const procedurePath = options.path.join('.');

        if (span) {
          span.setAttributes(prefixedAttributes(attributePrefix, {
            'rpc.method': procedurePath,
            'netscript.rpc.procedure': procedurePath,
          }));

          const input = options.input;
          if (recordInputKeys && input) {
            const inputKeys = extractInputKeys(input, maxInputKeys);
            if (inputKeys.length > 0) {
              span.setAttribute(`${attributePrefix}rpc.input_keys`, inputKeys.join(','));
            }
          }

          span.addEvent('rpc.procedure.start', {
            'rpc.method': procedurePath,
          });
        }

        try {
          const result = await options.next();
          span?.addEvent('rpc.procedure.success');
          return result;
        } catch (error) {
          if (span) {
            const err = toErrorLike(error);
            const resolvedStatus = resolveErrorHttpStatus(err, errorStatusMap);

            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: err.message ?? 'Unknown oRPC error',
            });

            span.setAttributes(prefixedAttributes(attributePrefix, {
              'rpc.error.code': err.code ?? 'UNKNOWN',
              'rpc.error.message': err.message ?? 'Unknown oRPC error',
            }));

            if (resolvedStatus !== undefined) {
              span.setAttribute(`${attributePrefix}rpc.error.status`, resolvedStatus);
            }

            recordException(span, error);
            span.addEvent('rpc.procedure.error', {
              'error.code': err.code ?? 'UNKNOWN',
              'error.message': err.message ?? 'Unknown oRPC error',
            });
          }

          throw error;
        }
      })();
    });

    return options;
  }
}

/**
 * Create a TracingPlugin instance.
 *
 * @param options - Plugin options.
 * @returns A new TracingPlugin instance.
 *
 * @example
 * ```ts
 * const plugin = createTracingPlugin({ serviceName: 'users' });
 * ```
 */
export function createTracingPlugin(options?: TracingPluginOptions): TracingPlugin {
  return new TracingPlugin(options);
}
