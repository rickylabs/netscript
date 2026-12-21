import { QueryClient } from '@tanstack/query-core';
import { dehydrateQueryClient, QueryHydrationScript } from '@netscript/fresh/query';
import BoundaryFixture from './boundary.tsx';
import { App } from '../../../src/runtime/server/fresh-compat.ts';
import { h } from 'preact';
import QueryHydrationAgeBrowser from './app.tsx';

const app: App = new App();

app.get('/', (ctx) => {
  const mode = ctx.url.searchParams.get('mode') === 'old' ? 'old' : 'fresh';
  const hydrationNow = Number(ctx.url.searchParams.get('hydrationNow'));
  if (!Number.isFinite(hydrationNow)) {
    return new Response('hydrationNow is required', { status: 400 });
  }

  return ctx.render(
    h('html', null, h('body', null, h(QueryHydrationAgeBrowser, { mode, hydrationNow }))),
  );
});

export { app };
export default app;

app.get('/boundary', (ctx) => {
  const client = new QueryClient();
  const snapshot = (stamp: number) => {
    client.setQueryData(['at'], new Date(stamp), { updatedAt: stamp });
    return {
      ...dehydrateQueryClient(client),
      mutations: [{
        mutationKey: ['save'],
        state: {
          context: undefined,
          data: undefined,
          error: null,
          failureCount: 0,
          failureReason: null,
          isPaused: true,
          status: 'pending',
          variables: { id: 1 },
          submittedAt: 1,
        },
      }],
    };
  };
  const script = snapshot(100);
  const state = snapshot(200);
  client.clear();
  return ctx.render(
    h(
      'html',
      null,
      h('body', null, h(QueryHydrationScript, { state: script }), h(BoundaryFixture, { state })),
    ),
  );
});
