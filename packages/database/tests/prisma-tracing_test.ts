import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { SpanStatusCode } from '@opentelemetry/api';
import { getGlobalTracingHelper } from '@prisma/instrumentation-contract';
import {
  disablePrismaTracing,
  enablePrismaTracing,
  type PrismaTracingSpan,
  type PrismaTracingTracer,
} from '../prisma-tracing.ts';

function setup(status?: (value: unknown) => void) {
  let ended = 0;
  const span = {
    spanContext: () => ({ traceId: 'trace', spanId: 'span', traceFlags: 1 }),
    addLinks() {},
    end() {
      ended++;
    },
    ...(status && { setStatus: status }),
  };
  const tracer: PrismaTracingTracer = {
    startSpan: () => span,
    startActiveSpan<T>(
      _name: string,
      _options: unknown,
      contextOrCallback: unknown,
      callback?: (span: PrismaTracingSpan) => T,
    ): T {
      if (typeof contextOrCallback === 'function') return contextOrCallback(span);
      assert(callback);
      return callback(span);
    },
  };
  enablePrismaTracing({ tracerProvider: { getTracer: () => tracer } });
  const helper = getGlobalTracingHelper();
  assert(helper);
  return { helper, ended: () => ended };
}

for (const active of [true, false]) {
  Deno.test(`Prisma query failure sets only ERROR and ends once (active=${active})`, async () => {
    const statuses: unknown[] = [];
    const { helper, ended } = setup((value) => statuses.push(value));
    const fault = new Error('sensitive parameter');
    const options = { name: 'db_query', active };
    try {
      const rejected = await assertRejects(() =>
        helper.runInChildSpan(options, () => Promise.reject(fault))
      );
      assertStrictEquals(rejected, fault);
      assertEquals(ended(), 1);
      assertEquals(statuses, [{ code: SpanStatusCode.ERROR }]);
      const thrown = assertThrows(() =>
        helper.runInChildSpan(options, () => {
          throw fault;
        })
      );
      assertStrictEquals(thrown, fault);
      assertEquals(ended(), 2);
      assertEquals(statuses, [{ code: SpanStatusCode.ERROR }, { code: SpanStatusCode.ERROR }]);
      assertEquals(helper.runInChildSpan(options, () => 123), 123);
      assertEquals(await helper.runInChildSpan(options, () => Promise.resolve(456)), 456);
      assertEquals(ended(), 4);
      assertEquals(statuses.length, 2);
    } finally {
      disablePrismaTracing();
    }
  });
}

Deno.test('Minimal and failing Prisma status hooks preserve the original rejection', async () => {
  for (
    const status of [undefined, () => {
      throw new Error('broken recorder');
    }]
  ) {
    const { helper, ended } = setup(status);
    const fault = new Error('query failed');
    try {
      const error = await assertRejects(() =>
        helper.runInChildSpan('operation', () => Promise.reject(fault))
      );
      assertStrictEquals(error, fault);
      assertEquals(ended(), 1);
    } finally {
      disablePrismaTracing();
    }
  }
});
