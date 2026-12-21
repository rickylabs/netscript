// The direct service probe and the compiled Nitro fixture must share the
// same locked OTel API and SDK, without shipping tracing test dependencies.
export { context, propagation, SpanKind, trace } from 'npm:@opentelemetry/api@^1.9.1';
export { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
export {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
export { W3CTraceContextPropagator } from 'npm:@opentelemetry/core@^2.7.1';
export { oc, type ProcedureContract, type Schema } from 'npm:@orpc/contract@2.0.0-beta.55';
