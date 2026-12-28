// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { loggerMiddleware } from '@netscript/logger/middleware';
import {
  createHealthHandler,
  createOpenAPISpec,
  createRPCHandler,
  createScalarDocs,
  type DefineServiceOptions,
  type OpenAPIConfig,
  type ServiceRouter,
} from '@netscript/service';
import { Hono, type MiddlewareHandler } from 'jsr:@hono/hono@5.0.3';

declare const router: ServiceRouter;
declare const db: NonNullable<DefineServiceOptions['db']>;
declare const info: OpenAPIConfig;
declare const specUrl: string;
declare const serviceName: string;
declare const requireSession: MiddlewareHandler;
declare function requireRole(role: string): MiddlewareHandler;

// #region sample
const rpc = createRPCHandler(router, { serviceName }); //@trace rpc
const app = new Hono();

app.get('/api/openapi.json', createOpenAPISpec(router, info)); //@spec
app.get('/api/docs', createScalarDocs({ specUrl })); //@docs
app.get('/health', createHealthHandler()); //@health

app.use('/api/rpc/*', loggerMiddleware('members')); //@log
app.use('/api/rpc/*', requireSession); //@authn
app.use('/api/rpc/v1/members/invite', requireRole('admin')); //@authz
app.all('/api/rpc/*', async (c) => {
  const call = await rpc.handle(c.req.raw, {
    prefix: '/api/rpc',
    context: { db }, //@db
  });
  return call.matched ? call.response : c.notFound();
});

Deno.serve(app.fetch);
// #endregion
