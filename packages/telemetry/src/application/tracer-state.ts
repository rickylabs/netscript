import { metrics, ProxyTracerProvider, trace } from '@opentelemetry/api';

/**
 * Reports whether an OpenTelemetry `TracerProvider` has been registered globally
 * via `@opentelemetry/api` (beyond the default noop delegate).
 */
export function hasActiveGlobalTracerProvider(): boolean {
  const provider = trace.getTracerProvider();
  if (provider instanceof ProxyTracerProvider) {
    return provider.getDelegate().constructor.name !== 'NoopTracerProvider';
  }
  return provider.constructor.name !== 'NoopTracerProvider';
}

/**
 * Reports whether an OpenTelemetry `MeterProvider` has been registered globally
 * via `@opentelemetry/api` (beyond the default noop provider).
 */
export function hasActiveGlobalMeterProvider(): boolean {
  const provider = metrics.getMeterProvider();
  return provider.constructor.name !== 'NoopMeterProvider';
}
