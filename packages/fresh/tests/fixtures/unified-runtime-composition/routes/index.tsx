import type { Handler, PageComponent } from '@netscript/fresh-runtime/types';
import type { Order } from '../orders.ts';
import { define, type State } from '../utils.ts';

export const handlers: Handler<State, Order> = define.handlers<Order>({
  async GET(ctx) {
    const id = ctx.url.searchParams.get('id') ?? 'ssr';
    const authorization = ctx.req.headers.get('authorization') ?? '';
    try {
      const order = await ctx.state.client.read({ id }, {
        context: { authorization, signal: ctx.req.signal },
      });
      return { data: order };
    } catch (error) {
      const status = error instanceof Error && 'status' in error ? error.status : undefined;
      if (status === 401 || status === 403) return new Response(null, { status });
      throw error;
    }
  },
});

const index: PageComponent<Order, State> = define.page<typeof handlers, Order>(({ data }) => (
  <main data-worker={data.pid} data-path={data.path}>
    <h1>{data.owner} / {data.id}</h1>
  </main>
));

export default index;
