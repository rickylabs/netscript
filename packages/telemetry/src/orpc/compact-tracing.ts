import {
  type Context,
  context,
  createContextKey,
  INVALID_SPAN_CONTEXT,
  type Span,
  type SpanOptions,
  SpanStatusCode,
  trace,
  type Tracer,
} from '@opentelemetry/api';
import { getGlobalOtelConfig, isAsyncIteratorObject, setGlobalOtelConfig } from '@orpc/shared';
import { CompactRequest } from './compact-iterator.ts';
import type { GenericHandlerOptions, RootInterceptor } from './_types.ts';
import { attachRootHandlerInterceptor } from './_utils.ts';

const compact = createContextKey('netscript.orpc.compact');
let scopedConfig: ReturnType<typeof getGlobalOtelConfig>;
let hasCompactHandler = false;

// oRPC's tracer is process-wide. When verbose handlers coexist, bypass their step
// instrumentation only inside compact requests. oRPC may write attributes, errors
// and end() to its callback argument, so never hand it the actual parent.
function stepBypass(): Tracer {
  const ignored = trace.wrapSpanContext(INVALID_SPAN_CONTEXT);
  function parentSpan(parent: Context) {
    const current = trace.getSpanContext(parent);
    return current ? trace.wrapSpanContext(current) : ignored;
  }
  return {
    startSpan: (_name, options, parent = context.active()) =>
      options?.root ? ignored : parentSpan(parent),
    startActiveSpan<R>(
      _name: string,
      options: SpanOptions | ((span: Span) => R),
      parent?: Context | ((span: Span) => R),
      callback?: (span: Span) => R,
    ): R {
      const active = context.active();
      if (typeof options === 'function') return options(parentSpan(active));
      const invoke = typeof parent === 'function' ? parent : callback;
      if (!invoke) throw new TypeError('Missing span callback');
      const selected = typeof parent === 'function' ? active : parent ?? active;
      if (selected === active && !options.root) return invoke(parentSpan(active));
      // Preserve explicit parents, baggage and sampling across the bypass.
      const base = options.root ? trace.deleteSpan(selected) : selected;
      const scoped = base.setValue(compact, active.getValue(compact));
      return context.with(scoped, () => invoke(parentSpan(base)));
    },
  };
}

/** Restore request-scoped selection after oRPC enables global instrumentation. */
export function scopeOrpcTracing(): void {
  if (!hasCompactHandler) return;
  const current = getGlobalOtelConfig();
  if (!current || scopedConfig === current) return;
  const bypass = stepBypass();
  scopedConfig = {
    ...current,
    get tracer() {
      return context.active().getValue(compact) ? bypass : current.tracer;
    },
  };
  setGlobalOtelConfig(scopedConfig);
}

// The Fetch adapter constructs streams after the standard handler returns.
// Scope the whole conversion, including synchronous ReadableStream.start().
export function installFetchScope(
  options: unknown,
  compactMode: boolean,
  enabled: () => boolean,
): void {
  const adapter = options as { adapterInterceptors?: RootInterceptor[] };
  adapter.adapterInterceptors ??= [];
  adapter.adapterInterceptors.unshift(({ next }) => {
    if (!compactMode) return withVerboseDetail(next);
    if (!enabled()) return next();
    return context.with(context.active().setValue(compact, true), next);
  });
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
  attachRootHandlerInterceptor(handler, (options) => {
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
