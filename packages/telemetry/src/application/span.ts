import { context, type Span as OtelSpan, trace } from '@opentelemetry/api';
import {
  type CreateSpanOptions,
  type Span,
  SpanKind,
  type SpanOptions,
  SpanStatusCode,
  type Tracer,
} from '../domain/types.ts';

/**
 * Create a span from the supplied tracer and parent context options.
 */
export function createSpan(
  tracer: Tracer,
  name: string,
  options: CreateSpanOptions = {},
): Span {
  const spanOptions: SpanOptions = {
    kind: options.kind ?? SpanKind.INTERNAL,
    attributes: options.attributes,
    links: options.links,
  };

  const parentContext = options.parentContext ?? context.active();
  return tracer.startSpan(name, spanOptions, parentContext);
}

/**
 * Execute an async or sync callback inside a span and close it on completion.
 * A normal return preserves the callback status, which defaults to UNSET.
 */
export async function withSpan<T>(
  tracer: Tracer,
  name: string,
  fn: (span: Span) => Promise<T> | T,
  options: CreateSpanOptions = {},
): Promise<T> {
  const parentContext = options.parentContext ?? context.active();
  const span = tracer.startSpan(name, {
    kind: options.kind ?? SpanKind.INTERNAL,
    attributes: options.attributes,
    links: options.links,
  }, parentContext);

  try {
    return await context.with(
      trace.setSpan(parentContext, span as OtelSpan),
      async () => await fn(span),
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    span.setStatus({ code: SpanStatusCode.ERROR, message });
    if (error instanceof Error) {
      span.recordException(error);
    }
    throw error;
  } finally {
    span.end();
  }
}

/**
 * Execute a synchronous callback inside a span and close it on completion.
 * A normal return preserves the callback status, which defaults to UNSET.
 */
export function withSpanSync<T>(
  tracer: Tracer,
  name: string,
  fn: (span: Span) => T,
  options: CreateSpanOptions = {},
): T {
  const parentContext = options.parentContext ?? context.active();
  const span = tracer.startSpan(name, {
    kind: options.kind ?? SpanKind.INTERNAL,
    attributes: options.attributes,
    links: options.links,
  }, parentContext);

  try {
    return context.with(trace.setSpan(parentContext, span as OtelSpan), () => fn(span));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    span.setStatus({ code: SpanStatusCode.ERROR, message });
    if (error instanceof Error) {
      span.recordException(error);
    }
    throw error;
  } finally {
    span.end();
  }
}
