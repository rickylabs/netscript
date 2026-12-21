import {
  context,
  type ContextManager,
  metrics,
  propagation,
  type TextMapPropagator,
  trace,
  type TracerProvider as ApiTracerProvider,
} from '@opentelemetry/api';
import type { TelemetryProviderOptions } from '../../ports/mod.ts';

/**
 * Handle over a concrete SDK tracer provider.
 *
 * The {@linkcode SdkLoader} builds this from `@opentelemetry/sdk-trace`; the
 * adapter drives its lifecycle without importing the SDK statically, so the SDK
 * never enters the default (zero-dependency) module graph.
 */
export interface SdkTracerProviderHandle {
  /** Install the provider as the global tracer/propagator/context manager. */
  register(): void;
  /** Flush buffered spans without shutting the provider down. */
  forceFlush(): Promise<void>;
  /** Flush and release the provider. */
  shutdown(): Promise<void>;
}

/**
 * Handle over a concrete SDK meter provider.
 *
 * Observable instruments export on a collection cycle, so
 * {@linkcode SdkMeterProviderHandle.forceFlush} on exit is what prevents the
 * final gauge values from being lost.
 */
export interface SdkMeterProviderHandle {
  /** Collect and export buffered measurements. */
  forceFlush(): Promise<void>;
  /** Flush and release the meter provider. */
  shutdown(): Promise<void>;
}

/**
 * SDK binding produced by a {@linkcode SdkLoader}: the trace and metric
 * provider handles the adapter drives.
 */
export interface SdkBinding {
  /** Trace provider handle. */
  readonly tracerProvider: SdkTracerProviderHandle;
  /** Meter provider handle. */
  readonly meterProvider: SdkMeterProviderHandle;
}

/**
 * Function that loads and wires the OpenTelemetry SDK from
 * {@linkcode TelemetryProviderOptions}.
 *
 * The default loader dynamically imports the OpenTelemetry JS SDK 3.x packages:
 * `@opentelemetry/sdk-trace`, `@opentelemetry/exporter-trace-otlp-http`,
 * `@opentelemetry/sdk-metrics`, `@opentelemetry/exporter-metrics-otlp-http`,
 * `@opentelemetry/resources`, `@opentelemetry/core`, and
 * `@opentelemetry/context-async-hooks` (Node `>=22.15` when running on Node).
 * Tests inject a fake loader so no SDK package is required to exercise the
 * adapter's lifecycle.
 */
export type SdkLoader = (options: TelemetryProviderOptions) => Promise<SdkBinding>;

type UnknownConstructor = new (options: unknown) => unknown;
type NoArgConstructor = new () => unknown;

interface ResourceModule {
  readonly resourceFromAttributes?: (attributes: Record<string, string>) => unknown;
  readonly Resource?: UnknownConstructor;
}

interface TraceExporterModule {
  readonly OTLPTraceExporter: UnknownConstructor;
}

interface TraceSdkModule {
  readonly BatchSpanProcessor: UnknownConstructor;
  readonly TracerProvider: UnknownConstructor;
}

interface CoreModule {
  readonly CompositePropagator: UnknownConstructor;
  readonly W3CBaggagePropagator: NoArgConstructor;
  readonly W3CTraceContextPropagator: NoArgConstructor;
}

interface ContextAsyncHooksModule {
  readonly AsyncLocalStorageContextManager: NoArgConstructor;
}

interface MetricExporterModule {
  readonly OTLPMetricExporter: UnknownConstructor;
}

interface MetricSdkModule {
  readonly MeterProvider: UnknownConstructor;
  readonly PeriodicExportingMetricReader: UnknownConstructor;
}

interface TracerProviderInstance extends ApiTracerProvider {
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

interface MeterProviderHandle extends SdkMeterProviderHandle {
  getMeter(name: string, version?: string): ReturnType<typeof metrics.getMeter>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isConstructor(value: unknown): value is UnknownConstructor {
  return typeof value === 'function';
}

function assertResourceModule(value: unknown): asserts value is ResourceModule {
  if (
    !isRecord(value) ||
    (typeof value.resourceFromAttributes !== 'function' && !isConstructor(value.Resource)) ||
    (value.resourceFromAttributes !== undefined &&
      typeof value.resourceFromAttributes !== 'function') ||
    (value.Resource !== undefined && !isConstructor(value.Resource))
  ) {
    throw new TypeError('OpenTelemetry resources module has an incompatible shape');
  }
}

function assertTraceExporterModule(value: unknown): asserts value is TraceExporterModule {
  if (!isRecord(value) || !isConstructor(value.OTLPTraceExporter)) {
    throw new TypeError('OpenTelemetry trace exporter module has an incompatible shape');
  }
}

function assertTraceSdkModule(value: unknown): asserts value is TraceSdkModule {
  if (
    !isRecord(value) || !isConstructor(value.BatchSpanProcessor) ||
    !isConstructor(value.TracerProvider)
  ) {
    throw new TypeError('OpenTelemetry trace SDK module has an incompatible shape');
  }
}

function assertCoreModule(value: unknown): asserts value is CoreModule {
  if (
    !isRecord(value) || !isConstructor(value.CompositePropagator) ||
    typeof value.W3CBaggagePropagator !== 'function' ||
    typeof value.W3CTraceContextPropagator !== 'function'
  ) {
    throw new TypeError('OpenTelemetry core module has an incompatible shape');
  }
}

function assertContextAsyncHooksModule(value: unknown): asserts value is ContextAsyncHooksModule {
  if (!isRecord(value) || typeof value.AsyncLocalStorageContextManager !== 'function') {
    throw new TypeError('OpenTelemetry context-async-hooks module has an incompatible shape');
  }
}

function assertMetricExporterModule(value: unknown): asserts value is MetricExporterModule {
  if (!isRecord(value) || !isConstructor(value.OTLPMetricExporter)) {
    throw new TypeError('OpenTelemetry metric exporter module has an incompatible shape');
  }
}

function assertMetricSdkModule(value: unknown): asserts value is MetricSdkModule {
  if (
    !isRecord(value) || !isConstructor(value.MeterProvider) ||
    !isConstructor(value.PeriodicExportingMetricReader)
  ) {
    throw new TypeError('OpenTelemetry metric SDK module has an incompatible shape');
  }
}

function assertTracerProviderInstance(value: unknown): asserts value is TracerProviderInstance {
  if (
    !isRecord(value) || typeof value.getTracer !== 'function' ||
    typeof value.forceFlush !== 'function' || typeof value.shutdown !== 'function'
  ) {
    throw new TypeError('OpenTelemetry tracer provider has an incompatible shape');
  }
}

function assertContextManagerHandle(value: unknown): asserts value is ContextManager {
  if (
    !isRecord(value) || typeof value.active !== 'function' || typeof value.with !== 'function' ||
    typeof value.bind !== 'function' || typeof value.enable !== 'function' ||
    typeof value.disable !== 'function'
  ) {
    throw new TypeError('OpenTelemetry context manager has an incompatible shape');
  }
}

function assertPropagatorHandle(value: unknown): asserts value is TextMapPropagator {
  if (
    !isRecord(value) || typeof value.inject !== 'function' || typeof value.extract !== 'function' ||
    typeof value.fields !== 'function'
  ) {
    throw new TypeError('OpenTelemetry propagator has an incompatible shape');
  }
}

function assertMeterProviderHandle(value: unknown): asserts value is MeterProviderHandle {
  if (
    !isRecord(value) || typeof value.getMeter !== 'function' ||
    typeof value.forceFlush !== 'function' || typeof value.shutdown !== 'function'
  ) {
    throw new TypeError('OpenTelemetry meter provider has an incompatible shape');
  }
}

function normalizeEndpoint(endpoint: string | undefined): string {
  const base = endpoint ?? 'http://localhost:4318';
  return base.endsWith('/') ? base.slice(0, -1) : base;
}

function buildResourceAttributes(
  options: TelemetryProviderOptions,
): Record<string, string> {
  const attributes: Record<string, string> = { ...options.resourceAttributes };
  attributes['service.name'] = options.serviceName ?? 'unknown-service';
  if (options.serviceVersion) {
    attributes['service.version'] = options.serviceVersion;
  }
  return attributes;
}

function createSdkResource(
  resourcesMod: ResourceModule,
  attributes: Record<string, string>,
): unknown {
  if (typeof resourcesMod.resourceFromAttributes === 'function') {
    return resourcesMod.resourceFromAttributes(attributes);
  }
  if (resourcesMod.Resource) {
    return new resourcesMod.Resource(attributes);
  }
  throw new TypeError('OpenTelemetry resources module has an incompatible shape');
}

/**
 * Import an `@opentelemetry/*` SDK module through a computed specifier.
 *
 * The computed form keeps these modules OUT of the statically-analyzed module
 * graph: on JSR, bare specifiers that are not in this package's import map
 * would otherwise be rewritten to package-relative paths and fail every
 * consumer's integrity check at graph build (the beta.6 regression). At
 * runtime inside a published package the bare form still cannot resolve, so
 * failures produce an actionable error instead: bring the SDK by passing your
 * own {@linkcode SdkLoader} (or run from a workspace that maps the packages).
 */
async function loadSdkModule(name: string): Promise<unknown> {
  const specifier = `@opentelemetry/${name}`;
  try {
    return await import(specifier);
  } catch (error) {
    throw new Error(
      `Failed to load ${specifier} for the opt-in OpenTelemetry SDK provider. ` +
        'Published consumers must supply their own SdkLoader (createTelemetryProvider ' +
        'sdkLoader option) backed by app-installed @opentelemetry/* packages, or map ' +
        `${specifier} in the application import scope. Cause: ${String(error)}`,
    );
  }
}

/**
 * Default {@linkcode SdkLoader}: dynamically imports the OpenTelemetry JS SDK
 * 3.x packages and wires an OTLP/HTTP trace exporter (batched) plus a periodic
 * OTLP/HTTP metric reader.
 *
 * All SDK imports are dynamic `import()` calls, so the packages are resolved
 * only when the SDK provider is actually selected — they never appear in the
 * default export graph. Consumers who opt into the SDK provider must add the
 * OpenTelemetry JS SDK 3.x packages (`@opentelemetry/sdk-trace`,
 * `@opentelemetry/sdk-metrics`, `@opentelemetry/resources`,
 * `@opentelemetry/core`, `@opentelemetry/context-async-hooks`, and
 * `@opentelemetry/exporter-*-otlp-http`) to their own dependencies (Node
 * `>=22.15` when running on Node).
 */
export const defaultSdkLoader: SdkLoader = async (options): Promise<SdkBinding> => {
  const endpoint = normalizeEndpoint(options.endpoint);
  const resourceAttributes = buildResourceAttributes(options);

  const [
    traceExporterMod,
    sdkTrace,
    resourcesMod,
    metricExporterMod,
    sdkMetrics,
    coreMod,
    contextHooksMod,
  ] = await Promise.all([
    loadSdkModule('exporter-trace-otlp-http'),
    loadSdkModule('sdk-trace'),
    loadSdkModule('resources'),
    loadSdkModule('exporter-metrics-otlp-http'),
    loadSdkModule('sdk-metrics'),
    loadSdkModule('core'),
    loadSdkModule('context-async-hooks'),
  ]);

  assertTraceExporterModule(traceExporterMod);
  assertTraceSdkModule(sdkTrace);
  assertResourceModule(resourcesMod);
  assertMetricExporterModule(metricExporterMod);
  assertMetricSdkModule(sdkMetrics);
  assertCoreModule(coreMod);
  assertContextAsyncHooksModule(contextHooksMod);

  const resource = createSdkResource(resourcesMod, resourceAttributes);

  const traceExporter = new traceExporterMod.OTLPTraceExporter({
    url: `${endpoint}/v1/traces`,
  });
  const spanProcessor = new sdkTrace.BatchSpanProcessor({ exporter: traceExporter });
  const tracerProvider = new sdkTrace.TracerProvider({
    resource,
    spanProcessors: [spanProcessor],
  });
  assertTracerProviderInstance(tracerProvider);

  const contextManager = new contextHooksMod.AsyncLocalStorageContextManager();
  assertContextManagerHandle(contextManager);
  const propagator = new coreMod.CompositePropagator({
    propagators: [
      new coreMod.W3CTraceContextPropagator(),
      new coreMod.W3CBaggagePropagator(),
    ],
  });
  assertPropagatorHandle(propagator);

  const metricExporter = new metricExporterMod.OTLPMetricExporter({
    url: `${endpoint}/v1/metrics`,
  });
  const metricReader = new sdkMetrics.PeriodicExportingMetricReader({
    exporter: metricExporter,
  });
  const meterProvider = new sdkMetrics.MeterProvider({
    resource,
    readers: [metricReader],
  });
  assertMeterProviderHandle(meterProvider);

  let registered = false;
  let contextManagerInstalled = false;
  let propagatorInstalled = false;
  let tracerProviderInstalled = false;
  let meterProviderInstalled = false;

  return {
    tracerProvider: {
      register: () => {
        if (registered) {
          return;
        }
        registered = true;
        contextManager.enable();
        contextManagerInstalled = context.setGlobalContextManager(contextManager);
        if (!contextManagerInstalled) {
          contextManager.disable();
        }
        propagatorInstalled = propagation.setGlobalPropagator(propagator);
        tracerProviderInstalled = trace.setGlobalTracerProvider(tracerProvider);
        meterProviderInstalled = metrics.setGlobalMeterProvider(meterProvider);
      },
      forceFlush: async () => {
        await tracerProvider.forceFlush();
      },
      shutdown: async () => {
        try {
          await tracerProvider.shutdown();
        } finally {
          registered = false;
          if (tracerProviderInstalled) {
            trace.disable();
            tracerProviderInstalled = false;
          }
          if (propagatorInstalled) {
            propagation.disable();
            propagatorInstalled = false;
          }
          if (contextManagerInstalled) {
            context.disable();
            contextManagerInstalled = false;
          }
        }
      },
    },
    meterProvider: {
      forceFlush: async () => {
        await meterProvider.forceFlush();
      },
      shutdown: async () => {
        try {
          await meterProvider.shutdown();
        } finally {
          if (meterProviderInstalled) {
            metrics.disable();
            meterProviderInstalled = false;
          }
        }
      },
    },
  };
};
