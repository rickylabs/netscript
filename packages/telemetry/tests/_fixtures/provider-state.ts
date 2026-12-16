import { createNoopMeter, metrics, trace } from '@opentelemetry/api';
import { OtelDenoTracerProvider } from '../../src/adapters/otel/otel-deno.ts';
import {
  hasActiveGlobalMeterProvider,
  hasActiveGlobalTracerProvider,
} from '../../src/adapters/otel/tracer-state.ts';

const deno = new OtelDenoTracerProvider();
function state(): boolean[] {
  return [hasActiveGlobalTracerProvider(), hasActiveGlobalMeterProvider(), deno.isActive()];
}
const off = state();
trace.setGlobalTracerProvider({
  getTracer() {
    throw new Error('checking provider registration must not start spans');
  },
});
const tracing = state();
metrics.setGlobalMeterProvider({ getMeter: () => Object.create(createNoopMeter()) });
console.log(JSON.stringify([off, tracing, state()]));
