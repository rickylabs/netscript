import { createNoopMeter, metrics, ProxyTracerProvider, trace } from '@opentelemetry/api';

// The API shares the unregistered delegate between proxies. Probing a span instead
// would emit work on every request and mistake sampling decisions for registration.
const noopTracerProvider = new ProxyTracerProvider().getDelegate();

/** Detect a global tracer provider, including registration after startup. */
export function hasActiveGlobalTracerProvider(): boolean {
  const provider = trace.getTracerProvider();
  const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;
  return delegate !== noopTracerProvider;
}

/** The default meter provider returns the API's singleton no-op meter. */
export function hasActiveGlobalMeterProvider(): boolean {
  return metrics.getMeter('@netscript/telemetry') !== createNoopMeter();
}
