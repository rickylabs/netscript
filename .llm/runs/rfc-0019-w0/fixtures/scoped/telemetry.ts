import { strict as assert } from "node:assert";
import { type Span, SpanKind, SpanStatusCode } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import type { Driver } from "./pool.ts";
import type { Hooks } from "./port.ts";

const sensitive =
  /tenant-sentinel|throw-sentinel|SELECT|INSERT|SET LOCAL|postgres(?:ql)?:\/\/|127\.0\.0\.1|parity|set_config|pg_advisory/i;

// One physical dispatch at a time. Observers never receive SQL, parameters or exceptions.
// Check what actually reached the SDK exporter, including the failed operations.
export function recording(driver: Driver) {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const tracer = provider.getTracer("w0.scoped");
  const attributes = { "db.system.name": "postgresql", driver };
  const start = (name: string) =>
    tracer.startSpan(name, { kind: SpanKind.CLIENT, attributes });
  let query: Span | undefined;
  const progress: Hooks["progress"] = (event, failed) => {
    if (event === "dispatch") {
      assert(!query);
      query = start("db.query");
    } else if (event === "settled") {
      assert(query);
      if (failed) query.setStatus({ code: SpanStatusCode.ERROR });
      query.end();
      query = undefined;
    }
  };
  async function transaction<T>(run: () => Promise<T>) {
    const span = start("db.transaction");
    try {
      return await run();
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  }
  async function take() {
    await provider.forceFlush();
    assert(!query);
    const spans = exporter.getFinishedSpans().map((s) => {
      assert.equal(s.kind, SpanKind.CLIENT);
      assert.deepEqual(s.attributes, attributes);
      assert.deepEqual(s.events, []);
      assert.deepEqual(s.links, []);
      assert.deepEqual(s.status, { code: s.status.code });
      assert(
        !sensitive.test(
          JSON.stringify([
            s.name,
            s.attributes,
            s.status,
            s.events,
            s.links,
            s.resource.attributes,
            s.instrumentationScope,
          ]),
        ),
      );
      return [s.name, s.status.code] as const;
    });
    exporter.reset();
    return spans;
  }
  return { progress, transaction, take, close: () => provider.shutdown() };
}
