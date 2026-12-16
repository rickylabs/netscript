import { configureLogging, getLogger, resetLogging } from '@netscript/logger';
import { ORPCError, os } from '@orpc/server';
import { Hono } from 'hono';
import { createRPCHandler } from '../../src/primitives/handlers.ts';
import { logHttpAuthDecision } from '../../src/runtime/http-auth-edge-state.ts';

await configureLogging();
try {
  getLogger(['external']).warn('library warning');
  const app = new Hono();
  app.get('/auth', (c) => {
    logHttpAuthDecision(c, { stage: 'authn', decision: 'allow' });
    logHttpAuthDecision(c, { stage: 'authz', decision: 'allow' });
    logHttpAuthDecision(c, { stage: 'authz', decision: 'deny' });
    return c.text('done');
  });
  await app.request('/auth');
  const handler = createRPCHandler(
    os.router({
      missing: os.handler(() => {
        throw new ORPCError('NOT_FOUND');
      }),
      broken: os.handler(() => {
        throw new Error('unexpected');
      }),
    }),
    { serviceName: 'orders' },
  );
  for (const name of ['missing', 'broken']) {
    const result = await handler.handle(
      new Request('https://example.com/' + name, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"json":{}}',
      }),
      { prefix: '/' },
    );
    if (result.response?.status !== (name === 'missing' ? 404 : 500)) {
      throw Error('unexpected status');
    }
    await result.response.body?.cancel();
  }
} finally {
  await resetLogging();
}
