import { configureLogging, getLogger, resetLogging } from '@netscript/logger';
import { LoggingPlugin } from '@netscript/logger/orpc';
import { ErrorHandlingPlugin } from '@netscript/telemetry/orpc';
import { ORPCError, os } from '@orpc/server';
import { Hono } from 'hono';
import { z } from 'zod';
import { createRPCHandler } from '../../src/primitives/handlers.ts';
import { createAuthnMiddleware } from '../../src/auth/auth-middleware.ts';

const marker = 'fixture-only-omit-this-text';
const failure = (code: string) =>
  os.handler(() => {
    throw Object.assign(new Error(marker, { cause: { data: { value: marker } } }), {
      name: 'PrismaClientKnownRequestError',
      code,
      meta: { detail: marker },
    });
  });
await configureLogging();
try {
  getLogger(['external']).warn('library warning');
  const app = new Hono();
  app.use(createAuthnMiddleware({
    authenticator: { authenticate: () => Promise.resolve({ ok: false, reason: 'unauthorized' }) },
  }));
  app.get('/api/guarded', (c) => c.text('unexpected'));
  const denied = await app.request('/api/guarded');
  if (denied.status !== 401) throw Error('expected rejection');
  await denied.body?.cancel();
  const router = os.router({
    missing: os.handler(() => {
      throw new ORPCError('NOT_FOUND', { message: marker });
    }),
    broken: os.handler(() => {
      throw new TypeError(marker, { cause: { data: { detail: marker } } });
    }),
    invalid: os.input(z.object({ n: z.number() })).handler(() => true),
    locked: os.handler(() => {
      throw Object.assign(new Error(marker), { code: 'ORDER_LOCKED' });
    }),
    plain: os.handler(() => {
      throw { code: 'CONFLICT', status: 409, message: marker, data: { nested: marker } };
    }),
    conflict: failure('P2002'),
    reference: failure('P2003'),
    absent: failure('P2025'),
    unknown: failure('P9999'),
    v1: {
      health: {
        live: os.handler(() => true),
        ready: os.handler(() => {
          throw new Error(marker);
        }),
      },
    },
  });
  const handler = createRPCHandler(router, { serviceName: 'orders' });
  const selective = createRPCHandler(router, {
    serviceName: 'selective',
    warnOnlyCodes: ['CONFLICT'],
  });
  const strict = createRPCHandler(router, { serviceName: 'strict', warnOnlyCodes: [] });
  const loggerOnly = createRPCHandler(router, { serviceName: 'loggerOnly', errorHandling: false });
  const standalone = createRPCHandler(router, {
    serviceName: 'standalone',
    logging: false,
    errorStatusMap: { ORDER_LOCKED: 409 },
  });
  const reversed = createRPCHandler(router, {
    logging: false,
    errorHandling: false,
    plugins: [
      new LoggingPlugin({ serviceName: 'reversed' }),
      new ErrorHandlingPlugin({
        serviceName: 'reversed',
        warnOnlyCodes: [],
        logger: { error() {} },
      }),
    ],
  });
  const call = async (
    h: typeof handler,
    path: string,
    status: number,
    requestId = 'orders-' + path.replaceAll('/', '-'),
  ) => {
    const result = await h.handle(
      new Request('https://example.com/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: { n: { nested: marker } } }),
      }),
      { prefix: '/', context: { requestId } },
    );
    if (result.response?.status !== status) throw new Error('unexpected status for ' + path);
    if (path === 'broken' && Deno.args.includes('--expect-redacted')) {
      if ((await result.response.text()).includes(marker)) {
        throw new Error('internal response leaked');
      }
    } else {
      await result.response.body?.cancel();
    }
  };
  for (
    const [path, status] of Object.entries({
      missing: 404,
      broken: 500,
      invalid: 400,
      conflict: 409,
      reference: 400,
      absent: 404,
      unknown: 500,
      'v1/health/ready': 500,
      'v1/health/live': 200,
      plain: 409,
    })
  ) {
    await call(handler, path, status);
  }
  await Promise.all([
    call(selective, 'missing', 404, 'selective-missing'),
    call(selective, 'conflict', 409, 'selective-conflict'),
    call(strict, 'conflict', 409, 'strict-conflict'),
    call(loggerOnly, 'missing', 404, 'loggerOnly-missing'),
  ]);
  await call(standalone, 'invalid', 400);
  await call(standalone, 'unknown', 500);
  await call(standalone, 'locked', 409);
  await call(reversed, 'missing', 404, 'reversed-missing');
} finally {
  await resetLogging();
}
