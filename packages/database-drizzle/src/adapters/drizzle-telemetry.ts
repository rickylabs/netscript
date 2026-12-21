import { collector, otel } from 'drizzle-orm/postgres/client/telemetry';
import type { TelemetrySink } from '../ports/telemetry-sink.ts';

type Plugin = ReturnType<typeof otel>;
type Complete = Parameters<NonNullable<Plugin['onQueryEnd']>>;

/** A single driver plugin with opaque, single-use completion tokens. */
export function createPlugin(current: () => TelemetrySink | undefined): Plugin {
  const pending = new WeakMap<
    object,
    (info: Complete[1], metrics: Complete[2], failure?: Error) => void
  >();

  function take(token: unknown) {
    if (typeof token !== 'object' || !token) return;
    const complete = pending.get(token);
    pending.delete(token);
    return complete;
  }

  return {
    name: 'netscript',
    onQueryStart(info) {
      const sink = current();
      if (!sink) return;
      // Accept no driver attributes, even when text capture is disabled.
      const tracing = otel({ tracer: { startSpan: sink.start }, captureText: false });
      const span = tracing.onQueryStart?.(info);
      const collecting = collector(({ metrics }) => {
        sink.finish(metrics.unit === 'us' ? metrics.total / 1000 : metrics.total);
      });
      const token = Object.freeze({});
      pending.set(token, (info, metrics, failure) => {
        if (failure) {
          const safe = sink.failure(failure);
          tracing.onQueryError?.(span, info, safe, metrics);
          collecting.onQueryError?.(undefined, info, safe, metrics);
        } else {
          tracing.onQueryEnd?.(span, info, metrics);
          collecting.onQueryEnd?.(undefined, info, metrics);
        }
      });
      return token;
    },
    onQueryEnd(token, info, metrics) {
      take(token)?.(info, metrics);
    },
    onQueryError(token, info, error, metrics) {
      take(token)?.(info, metrics, error);
    },
  };
}
