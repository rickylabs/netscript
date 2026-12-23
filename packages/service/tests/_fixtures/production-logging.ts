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
      name: 'DbError',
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
  const original = Object.assign(new Error(marker), { code: 'CONFLICT', status: 409 });
  const router = os.router({
    classified: os.handler(() => {
      throw original;
    }),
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
    privateCode: os.handler(() => {
      throw new ORPCError(marker, { message: marker, data: { value: marker } });
    }),
    codeOnly: os.handler(() => {
      throw { code: 'CONFLICT', message: marker, meta: { nested: marker } };
    }),
    explicit: os.handler(() => {
      throw new ORPCError('CONFLICT', { message: marker, data: { value: marker } });
    }),
    plain: os.handler(() => {
      throw { code: 'CONFLICT', status: 409, message: marker, data: { nested: marker } };
    }),
    conflict: failure('db.constraint.unique'),
    reference: failure('db.constraint.foreign_key'),
    absent: failure('db.query.not_found'),
    unknown: failure('db.tx.unknown_commit_outcome'),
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
  const warnings = ['CONFLICT'];
  const selective = createRPCHandler(router, {
    serviceName: 'selective',
    warnOnlyCodes: warnings,
  });
  warnings.splice(0, 1, 'NOT_FOUND');
  const strict = createRPCHandler(router, { serviceName: 'strict', warnOnlyCodes: [] });
  const loggerOnly = createRPCHandler(router, {
    serviceName: 'loggerOnly',
    errorHandling: false,
    errorStatusMap: { CONFLICT: 412 },
  });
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
      }),
    ],
  });
  const direct = createRPCHandler(router, {
    logging: false,
    errorHandling: false,
    plugins: [
      new ErrorHandlingPlugin({ serviceName: 'direct' }),
      new LoggingPlugin({ serviceName: 'direct' }),
    ],
  });
  const customLevels: string[] = [];
  const custom = createRPCHandler(router, {
    logging: false,
    errorHandling: false,
    plugins: [
      new LoggingPlugin({ serviceName: 'custom' }),
      new ErrorHandlingPlugin({
        serviceName: 'custom',
        logger: {
          warn: (ctx) => customLevels.push('warn ' + ctx.status),
          error: (ctx) => customLevels.push('error ' + ctx.status),
        },
      }),
    ],
  });
  const fallbackWarnings = ['CONFLICT'];
  const fallback = createRPCHandler(router, {
    serviceName: 'fallback',
    logging: false,
    warnOnlyCodes: fallbackWarnings,
  });
  fallbackWarnings.length = 0;
  const call = async (
    h: typeof handler,
    path: string,
    status: number,
    requestId = 'orders-' + path.replaceAll('/', '-'),
  ) => {
    const result = await h.handle(
      new Request('https://example.com/' + path, {
        method: 'POST',
        headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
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
  await call(loggerOnly, 'v1/health/live', 200);
  for (
    const [path, status] of Object.entries({
      plain: 500,
      privateCode: 500,
      codeOnly: 500,
      locked: 500,
      explicit: 412,
      'v1/health/ready': 500,
    })
  ) {
    await call(loggerOnly, path, status, 'loggerOnly-' + path.replaceAll('/', '-'));
  }
  for (const serviceName of ['mapperFirst', 'loggerFirst']) {
    const calls: Error[] = [];
    const logger = new LoggingPlugin({ serviceName });
    const mapper = new ErrorHandlingPlugin({
      serviceName,
      errorClassifier(error) {
        calls.push(error);
        return 'transient';
      },
    });
    const paired = createRPCHandler(router, {
      logging: false,
      errorHandling: false,
      plugins: serviceName === 'loggerFirst' ? [logger, mapper] : [mapper, logger],
    });
    await call(paired, 'classified', 409, serviceName + '-classified');
    if (calls.length !== 1 || calls[0] !== original) throw new Error('classifier lost the error');
  }
  await call(direct, 'plain', 409, 'direct-plain');
  await call(direct, 'v1/health/ready', 500, 'direct-v1-health-ready');
  await call(custom, 'plain', 409);
  await call(custom, 'broken', 500);
  if (customLevels.join(',') !== 'warn 409,error 500') throw new Error('custom logger skipped');
  await call(fallback, 'plain', 409);
  await call(fallback, 'missing', 404);
  await call(standalone, 'privateCode', 500);
  await call(standalone, 'invalid', 400);
  await call(standalone, 'unknown', 500);
  await call(standalone, 'locked', 409);
  await call(reversed, 'missing', 404, 'reversed-missing');
} finally {
  await resetLogging();
}
