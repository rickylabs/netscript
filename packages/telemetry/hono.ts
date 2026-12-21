/**
 * Hono facade exports for {@linkcode @netscript/telemetry}.
 *
 * @module
 */

export * from './src/hono/mod.ts';

// The provider and middleware signatures use these public telemetry types.
export type {
  Attributes,
  AttributeValue,
  Context,
  Link,
  SpanContext,
  SpanKind,
  SpanOptions,
  SpanStatus,
  SpanStatusCode,
  TimeInput,
  TraceState,
} from './src/domain/types.ts';
export type { Counter, Histogram, MetricInstrumentOptions } from './src/ports/mod.ts';
