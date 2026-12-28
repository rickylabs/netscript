import { assertEquals, assertStringIncludes } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { type ErrorContext, ErrorHandlingPlugin } from '@netscript/telemetry/orpc';
import { ORPCError } from '@orpc/client';
import { os } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';

Deno.test('the server code of a DbError stays out of the response and of the request log', async () => {
  const failure = new DbError('db.constraint.unique', {
    target: 'main',
    sqlState: '23505',
    constraint: 'orders_email_unique_idx',
  });
  assertEquals([failure.sqlState, failure.constraint], ['23505', 'orders_email_unique_idx']);
  const thrown = [
    failure,
    new Error('already ordered', { cause: failure }),
    Object.assign(new Error('already ordered', { cause: failure }), { data: failure }),
    new ORPCError('CONFLICT', { cause: failure, data: failure }),
    new ORPCError('CONFLICT', { data: { failure } }),
  ];
  for (const error of thrown) {
    for (const exposeInternalErrors of [false, true]) {
      const logged: ErrorContext[] = [];
      const log = (entry: ErrorContext) => void logged.push(entry);
      const router = {
        fail: os.handler(() => {
          throw error;
        }),
      };
      const handler = new RPCHandler(router, {
        plugins: [
          new ErrorHandlingPlugin({
            serviceName: 'orders',
            exposeInternalErrors,
            logger: { warn: log, error: log },
          }),
        ],
      });
      const { response } = await handler.handle(
        new Request('http://localhost/rpc/fail', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ json: {} }),
        }),
        { prefix: '/rpc', context: {} },
      );
      const sent = [
        await response!.text(),
        JSON.stringify(logged),
        Deno.inspect(logged, { depth: 10 }),
      ].join('\n');
      assertEquals(logged.length, 1);
      assertStringIncludes(sent, 'orders');
      assertEquals(/23505|orders_email_unique_idx/.test(sent), false, sent);
    }
  }
});
