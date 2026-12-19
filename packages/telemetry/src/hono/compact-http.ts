import {
  type Context,
  isSpanContextValid,
  type Span,
  type SpanOptions,
  type SpanStatus,
  trace,
  type Tracer,
  type TracerProvider,
} from '@opentelemetry/api';

// The listener captures the exact request/span pair before any user code can
// install another span. A second dispatch of the same Request is a new hop.
const inbound = new WeakMap<Request, Span | null>();

function nativeProvider(): boolean {
  return typeof Deno !== 'undefined' &&
    trace.getTracerProvider() === Deno.telemetry?.tracerProvider;
}

/**
 * Capture Deno's active SERVER span on entry to a Deno.serve callback, before
 * starting any local spans. NetScript's compact service listener does this
 * automatically. A custom host can use this to opt into native span enrichment.
 */
export function captureDenoServerSpan(request: Request): void {
  if (!nativeProvider() || inbound.has(request)) return;
  const server = trace.getActiveSpan();
  if (server) inbound.set(request, server);
}

// For a custom Deno.serve host without a capture, Deno 2.9's transport record
// points back to the exact Web Request. Clones and in-memory requests have no
// such link. This can prove the transport exists, never which span is active.
// A runtime shape change falls back to standard Hono tracing.
let transport: symbol | undefined;
function isDenoRequest(request: Request): boolean {
  transport ??= Object.getOwnPropertySymbols(request).find((key) => key.description === 'request');
  if (!transport) return false;
  const inner: unknown = Object.getOwnPropertyDescriptor(request, transport)?.value;
  return typeof inner === 'object' && inner !== null &&
    'request' in inner && inner.request === request;
}

/** A captured owner can be enriched. An unmanaged transport only needs metrics. */
export function claimNativeServer(request: Request): Span | 'unmanaged' | undefined {
  if (!nativeProvider()) return;
  const captured = inbound.get(request);
  if (captured === null || (!captured && !isDenoRequest(request))) return;
  inbound.set(request, null);
  if (captured) return captured;
  const active = trace.getActiveSpan()?.spanContext();
  if (!active || active.isRemote || !isSpanContextValid(active)) return;
  const incoming = request.headers.get('traceparent');
  return !incoming || incoming.slice(3, 35) === active.traceId ? 'unmanaged' : undefined;
}

// The Hono instrumentation middleware passes c.error to recordException and
// copies its message to setStatus even when the route's error handler already
// returned a response. Restrict only the middleware's callback argument. The
// active application span, thrown value, c.error, response, headers and metrics
// stay untouched.
function httpSpan(span: Span): Span {
  return new Proxy(span, {
    get(target, key) {
      if (key === 'recordException') return () => {};
      if (key === 'setStatus') {
        return (status: SpanStatus) => target.setStatus({ code: status.code });
      }
      const field = Reflect.get(target, key);
      return typeof field === 'function' ? field.bind(target) : field;
    },
  });
}

function compactHttpTracer(tracer: Tracer): Tracer {
  return {
    startSpan: (name, options, parent) => httpSpan(tracer.startSpan(name, options, parent)),
    startActiveSpan<R>(
      name: string,
      options: SpanOptions | ((span: Span) => R),
      parent?: Context | ((span: Span) => R),
      callback?: (span: Span) => R,
    ): R {
      if (typeof options === 'function') {
        return tracer.startActiveSpan(name, (s) => options(httpSpan(s)));
      }
      if (typeof parent === 'function') {
        return tracer.startActiveSpan(name, options, (s) => parent(httpSpan(s)));
      }
      if (!callback || !parent) throw new TypeError('Missing span callback or context');
      return tracer.startActiveSpan(name, options, parent, (s) => callback(httpSpan(s)));
    },
  };
}

/** Preserve Hono's instrumentation scope, propagation, timing and metrics. */
export function compactHttpConfig(
  options: { tracer?: Tracer; tracerProvider?: TracerProvider },
): { getUrlFull: () => string; tracer?: Tracer; tracerProvider?: TracerProvider } {
  const getUrlFull = () => '[redacted]';
  if (options.tracer) return { getUrlFull, tracer: compactHttpTracer(options.tracer) };
  const provider = options.tracerProvider ?? trace.getTracerProvider();
  const tracerProvider: TracerProvider = {
    getTracer: (...args) => compactHttpTracer(provider.getTracer(...args)),
  };
  return { getUrlFull, tracerProvider };
}
