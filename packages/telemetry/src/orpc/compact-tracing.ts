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
import { getGlobalOtelConfig, setGlobalOtelConfig } from '@orpc/shared';
import type { GenericHandlerOptions } from './_types.ts';
import { attachRootHandlerInterceptor } from './_utils.ts';

const compact = createContextKey('netscript.orpc.compact');
let scopedConfig: ReturnType<typeof getGlobalOtelConfig>;
let hasCompactHandler = false;

// oRPC's tracer is process-wide. When verbose handlers coexist, bypass their step
// instrumentation only inside compact requests. oRPC may write attributes, errors
// and end() to its callback argument, so never hand it the actual parent.
function stepBypass(): Tracer {
  const ignored = trace.wrapSpanContext(INVALID_SPAN_CONTEXT);
  return {
    // Iterator consumers may re-enter the returned context. Preserve its IDs
    // without allowing upstream attributes or end() to reach the real parent.
    startSpan(_name, _options, parent = context.active()) {
      const current = trace.getSpanContext(parent);
      return current ? trace.wrapSpanContext(current) : ignored;
    },
    startActiveSpan<R>(
      _name: string,
      options: SpanOptions | ((span: Span) => R),
      parent?: Context | ((span: Span) => R),
      callback?: (span: Span) => R,
    ): R {
      if (typeof options === 'function') return options(ignored);
      if (typeof parent === 'function') return parent(ignored);
      if (!callback) throw new TypeError('Missing span callback');
      return callback(ignored);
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
    return context.with(context.active().setValue(compact, true), () => options.next());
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
      try {
        return await options.next();
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    });
  });
  return handler;
}
