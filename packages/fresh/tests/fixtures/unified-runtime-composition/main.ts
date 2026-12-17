import { env } from 'node:process';
import { context, propagation, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import { BasicTracerProvider, SimpleSpanProcessor } from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { W3CTraceContextPropagator } from 'npm:@opentelemetry/core@^2.7.1';
import { type App, defineFreshApp } from '@netscript/fresh/server';
import { createServiceClient, defineSdkClientContribution } from '@netscript/sdk/client';
import {
  captureInProcessRootSnapshot,
  createInProcessTransport,
  registerInProcessService,
  resolveInProcessService,
  unregisterInProcessService,
} from '@netscript/sdk/in-process';
import type { StartedService } from '@netscript/service';
import { contract, ordersServiceBuilder } from './orders.ts';
import { caller, record, type State } from './utils.ts';

context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
propagation.setGlobalPropagator(new W3CTraceContextPropagator());
trace.setGlobalTracerProvider(
  new BasicTracerProvider({
    spanProcessors: [
      new SimpleSpanProcessor({
        export(spans, done) {
          for (const span of spans) {
            record('span', {
              name: span.name,
              kind: span.kind,
              trace: span.spanContext().traceId,
              id: span.spanContext().spanId,
              parent: span.parentSpanContext?.spanId,
            });
          }
          done({ code: 0 });
        },
        shutdown() {
          return Promise.resolve();
        },
      }),
    ],
  }),
);

const auth = defineSdkClientContribution<{ authorization: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'orders:auth',
  context: { authorization: 'required' },
  headerKeys: ['authorization'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({ headers: { authorization: context.authorization } }),
});

const unified = env.ORDERS_MODE === 'unified';
const serviceOnly = env.ORDERS_MODE === 'service';
const routerName = 'orders-rpc';
let handle: StartedService | undefined;
let registered = false;
function release(): void {
  if (registered && handle && resolveInProcessService(handle.name) === handle.app) {
    record('unregister', { removed: unregisterInProcessService(handle.name) });
    registered = false;
  }
}

async function compose() {
  if (unified) {
    const runAtRoot = captureInProcessRootSnapshot();
    caller.run('caller', () =>
      record('snapshot', {
        probe: caller.getStore(),
        root: runAtRoot(() => caller.getStore() ?? null),
      }));
  }
  if (unified || serviceOnly) {
    handle = await ordersServiceBuilder.start();
    if (unified) {
      registerInProcessService(handle.name, handle.app);
      registered = true;
      record('registered', { same: resolveInProcessService(handle.name) === handle.app });
      if (env.FAIL_START === 'registered') throw new Error('intentional composition failure');
    }
  }
  const client = createServiceClient({
    serviceName: 'orders',
    routerName,
    contract,
    contributions: [auth],
    transport: unified ? createInProcessTransport() : { kind: 'http' },
    resolveServiceUrl: unified ? undefined : () => env.services__orders__http__0!,
  });
  record('composed', { unified, serviceOnly });
  return defineFreshApp<State>({
    name: 'web',
    unifiedServices: handle ? { orders: { handle, routerName } } : undefined,
    middleware: [(ctx) => {
      // Deliberately app-wide so any service traversing Fresh middleware sees the caller.
      ctx.state.client = client;
      return caller.run(ctx.req.headers.get('x-caller') ?? 'web', async () => {
        const response = await ctx.next();
        record('caller', { id: ctx.url.searchParams.get('id'), ambient: caller.getStore() });
        return response;
      });
    }],
  });
}

ordersServiceBuilder.onShutdown(() => release());
export const app: App<State> = await compose().catch(async (error) => {
  release();
  await handle?.stop();
  throw error;
});
