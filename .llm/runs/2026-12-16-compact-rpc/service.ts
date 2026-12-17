import { createService } from '../../../packages/service/mod.ts';
import { os } from 'npm:@orpc/server@^1.17.3';
import { trace } from 'npm:@opentelemetry/api@^1.9.1';
import { assert } from 'jsr:@std/assert@1';

const nested = Deno.args.includes('--nested');
const callee = nested
  ? createService({
    child: os.handler(() => ({ ok: true })),
  }, { name: 'callee' }).withRPC({ traceDetail: 'compact' }).build()
  : undefined;
const builder = createService({
  save: os.route({ method: 'POST', path: '/items' }).handler(async ({ input }) => {
    if (callee) {
      const parent = trace.getActiveSpan()!;
      const { traceId, traceFlags } = parent.spanContext();
      for (const header of [undefined, `00-${traceId}-bbbbbbbbbbbbbbbb-0${traceFlags}`]) {
        const response = await callee.request('/api/rpc/child', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(header && { traceparent: header }) },
          body: '{"json":{}}',
        });
        assert(response.ok);
        await response.text();
        assert(trace.getActiveSpan() === parent);
      }
    }
    const marker = trace.getTracer('probe').startSpan('command');
    marker.end();
    if (input === 'fail') throw new Error('private exception');
    return { ok: true };
  }),
}, { name: 'local-trace-probe' }).withRPC({
  traceDetail: Deno.args.includes('--compact') ? 'compact' : 'verbose',
});
const managed = Deno.args.includes('--managed');
const wrapped = Deno.args.includes('--wrapped');
const address = { hostname: '127.0.0.1', port: 0 };
function listen() {
  const app = builder.build();
  return Deno.serve({ ...address, onListen() {} }, (request) => {
    if (!wrapped) return app.fetch(request);
    return trace.getTracer('probe').startActiveSpan('host', async (span) => {
      try {
        return await app.fetch(request);
      } finally {
        span.end();
      }
    });
  });
}
const server = managed ? await builder.serve({ ...address, raiseNofileLimit: false }) : listen();
try {
  for (const [id, scope] of [['1', 'ok'], ['2', 'fail'], ['3', 'unsampled']]) {
    const body = JSON.stringify({ json: scope });
    const client = await Deno.connect({ hostname: '127.0.0.1', port: server.addr.port });
    const headers = [
      'POST /api/rpc/save HTTP/1.1',
      'Host: localhost',
      'Connection: close',
      'Content-type: application/json',
      'Content-length: ' + body.length,
      `traceparent: 00-${id.repeat(32)}-1111111111111111-${scope === 'unsampled' ? '00' : '01'}`,
      '',
      body,
    ];
    await client.write(new TextEncoder().encode(headers.join('\r\n')));
    const response = await new Response(client.readable).text();
    assert(
      response.startsWith('HTTP/1.1 ' + (scope === 'fail' ? 500 : 200)),
      response.slice(0, 90),
    );
  }
} finally {
  if ('stop' in server) await server.stop();
  else await server.shutdown();
}
