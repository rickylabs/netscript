import { context, createContextKey, SpanStatusCode, trace } from '@opentelemetry/api';
import {
  getTracer,
  isAsyncIteratorObject,
  setTracer,
  type Tracer,
  type TracingSpan,
} from '@orpc/shared';
import { CompactRequest } from './compact-iterator.ts';
import type { GenericHandlerOptions } from './_types.ts';

const compact = createContextKey('netscript.orpc.compact');
let scopedTracer: Tracer | undefined;
let hasCompactHandler = false;

// The global oRPC tracer is shared with verbose services. oRPC may rename,
// annotate or end any span it gets. Keep the real HTTP parent out of its reach.
const ignored: TracingSpan = {
  setAttribute() {},
  updateName() {},
  recordException() {},
  addEvent() {},
  end() {},
};

/** Reapply request-local detail when oRPC enables a new process-wide tracer. */
export function scopeOrpcTracing(): void {
  if (!hasCompactHandler) return;
  const current = getTracer();
  if (!current || current === scopedTracer) return;
  const isCompact = () => context.active().getValue(compact) !== undefined;
  scopedTracer = {
    startSpan: (name, parent) => isCompact() ? ignored : current.startSpan(name, parent),
    startActiveSpan: async (name, parent, fn) => {
      const request = context.active().getValue(compact);
      if (!request) return current.startActiveSpan(name, parent, fn);
      if (!parent || parent === ignored) return fn(ignored);
      // A remote parent can predate the compact scope. Retain both values.
      return await current.withActiveSpan(
        parent,
        () => context.with(context.active().setValue(compact, request), () => fn(ignored)),
      );
    },
    getActiveSpan: () => isCompact() ? undefined : current.getActiveSpan(),
    withActiveSpan: (span, fn) => span === ignored ? fn() : current.withActiveSpan(span, fn),
    inject: current.inject?.bind(current),
    // Hono has already extracted the remote context for its server span.
    // Extracting it again here would make the procedure a sibling of HTTP.
    extract: current.extract
      ? (headers) => isCompact() && trace.getActiveSpan() ? undefined : current.extract?.(headers)
      : undefined,
  };
  setTracer(scopedTracer);
}

/** A nested verbose service owns its step policy, while keeping its incoming parent. */
export function withVerboseDetail<T>(next: () => T): T {
  if (!hasCompactHandler) return next();
  const active = context.active();
  return active.getValue(compact) ? context.with(active.deleteValue(compact), next) : next();
}

/** Install compact instrumentation without enabling oRPC's global tracer. */
export function installCompactTracing(
  handler: GenericHandlerOptions,
  serviceName: string,
  prefix: string,
  enabled: () => boolean,
): GenericHandlerOptions {
  hasCompactHandler = true;
  scopeOrpcTracing();
  handler.routingInterceptors ??= [];
  handler.routingInterceptors.unshift((options) => {
    if (!enabled()) return options.next();
    const request = new CompactRequest();
    return context.with(
      context.active().setValue(compact, request),
      () => request.handle(options.next),
    );
  });
  handler.clientInterceptors ??= [];
  handler.clientInterceptors.push((options) => {
    if (!enabled()) return options.next();
    const method = options.path.join('.');
    return trace.getTracer('@netscript/telemetry').startActiveSpan(`orpc.${method}`, {
      attributes: {
        [`${prefix}rpc.system`]: 'orpc',
        [`${prefix}rpc.service`]: serviceName,
        [`${prefix}rpc.method`]: method,
      },
    }, async (span) => {
      let deferred = false;
      try {
        const result = await options.next();
        if (isAsyncIteratorObject(result)) {
          const active = context.active();
          const request = active.getValue(compact);
          if (request instanceof CompactRequest) {
            request.stream = { active, span };
            deferred = true;
          }
        }
        return result;
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        if (!deferred) span.end();
      }
    });
  });
  return handler;
}
