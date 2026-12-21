import { assert, assertEquals, assertObjectMatch } from '@std/assert';
import { join } from '@std/path';
import { renderApp } from './rendered-shop.ts';

interface CartLine {
  readonly variantId: number;
  readonly quantity: number;
}
interface CartModule {
  readCart(request: Request): CartLine[];
  changeCart(request: Request): Promise<Response>;
  takeOrdered(
    request: Request,
    headers: Headers,
    token: string,
    ordered: readonly CartLine[],
  ): CartLine[];
}
interface StorefrontModule {
  loadProduct(request: Request, slug: string): Promise<{ readonly state: string }>;
  openCart(request: Request, headers: Headers): Promise<{ readonly cartCount: number }>;
  submitCheckout(request: Request): Promise<Response | Record<string, unknown> | undefined>;
  loadPurchase(request: Request, token: string): Promise<{ readonly state: string }>;
}

const ORIGIN = 'http://localhost:5173';
const TOKEN = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CART = 'my-shop_cart';
const SENT = 'my-shop_checkout';
const PRICE_CHANGED = 'A price in your cart changed.';

const request = (path: string, cookie = '', form?: Record<string, string>, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, {
    headers: { cookie, ...(form ? { origin } : {}) },
    ...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}),
  });

/** The cookies that an answer sets. A deleted cookie has an empty value. */
const cookies = (headers: Headers): Record<string, string> =>
  Object.fromEntries(
    headers.getSetCookie().map((cookie) => cookie.split(';')[0]!.split('=') as [string, string]),
  );

/** The shop service of these tests has variants 1 and 2 for 10.00 each. */
function testService() {
  const started: Record<string, unknown>[] = [];
  let price = 1000;
  const answers: Record<string, (input: never) => unknown> = {
    '/checkout/price': ({ lines }: { lines: CartLine[] }) => {
      const known = lines.filter(({ variantId }) => variantId < 3);
      return {
        lines: known.map(({ variantId, quantity }) => ({
          variantId,
          slug: `product-${variantId}`,
          productName: 'Chair',
          variantName: 'Oak',
          image: null,
          quantity,
          unitPrice: price,
          total: price * quantity,
          available: 10,
          problem: null,
        })),
        amount: known.reduce((sum, { quantity }) => sum + quantity * price, 0),
        currency: known.length ? 'USD' : null,
        problem: known.length ? null : 'Your cart is empty.',
      };
    },
    '/checkout/start': (input: { amount: number; lines: CartLine[] }) => {
      if (input.amount !== input.lines[0]!.quantity * price) return undefined;
      started.push({ ...input });
      return { id: started.length };
    },
  };
  const server = Deno.serve({ port: 0, onListen: () => {} }, async (call) => {
    const { pathname, searchParams } = new URL(call.url);
    const answer = Object.entries(answers).find(([path]) => pathname.endsWith(path))?.[1];
    if (!answer) {
      await call.body?.cancel();
      return Response.json({ json: { defined: false, code: 'NOT_FOUND', message: 'Not Found' } }, {
        status: 404,
      });
    }
    const body = call.method === 'GET' ? searchParams.get('data')! : await call.text();
    const data = answer(JSON.parse(body).json as never);
    if (data) return Response.json({ json: data });
    const error = { code: 'VALIDATION_ERROR', defined: true, message: PRICE_CHANGED };
    return Response.json({ json: error }, { status: 422 });
  });
  return { server, started, raisePrice: () => price = 1200 };
}

Deno.test('the storefront of the shop starter', async (t) => {
  await using app = await renderApp([
    'lib/account.ts',
    'lib/calls.ts',
    'lib/cart.ts',
    'lib/session.ts',
    'lib/shop.ts',
    'lib/storefront.ts',
  ]);
  // The original reads the modules of a Vite build.
  await Deno.writeTextFile(
    join(app.root, 'apps/web/lib/scaffold-service-context.ts'),
    'export const localServices = new Map();\n',
  );
  const { server, started, raisePrice } = testService();
  await using _server = server;
  const variable = 'services__shop__http__0';
  Deno.env.set(variable, `http://localhost:${server.addr.port}`);
  using _variable = { [Symbol.dispose]: () => Deno.env.delete(variable) };
  const { readCart, changeCart, takeOrdered } = await app.load<CartModule>('apps/web/lib/cart.ts');
  const { loadProduct, loadPurchase, openCart, submitCheckout } = await app.load<StorefrontModule>(
    'apps/web/lib/storefront.ts',
  );

  await t.step('a malformed cart is an empty cart', () => {
    const read = (value: string) => readCart(request('/cart', `${CART}=${value}`));
    assertEquals(read('12x2.15x1'), [
      { variantId: 12, quantity: 2 },
      { variantId: 15, quantity: 1 },
    ]);
    for (const value of ['', 'x', '1x', '1x0', '1x-1', '1x1.5', 'ax1', '1x99999']) {
      assertEquals(read(value), [], value);
    }
    assertEquals(read(Array.from({ length: 21 }, (_, id) => `${id + 1}x1`).join('.')), []);
  });

  await t.step('a form changes one line of the cart', async () => {
    const change = async (cart: string, form: Record<string, string>) => {
      const response = await changeCart(request('/cart', `${CART}=${cart}`, form));
      return [response.headers.get('location'), cookies(response.headers)[CART] ?? 'the same'];
    };
    const [add, set] = [{ mode: 'add', variant: '1' }, { mode: 'set', variant: '1' }];
    assertEquals(await change('', { ...add, quantity: '1' }), ['/cart', '1x1']);
    assertEquals(await change('1x1.2x1', { ...add, quantity: '2' }), ['/cart', '1x3.2x1']);
    assertEquals(await change('1x9', { ...add, quantity: '9' }), ['/cart', '1x10']);
    assertEquals(await change('1x3.2x1', { ...set, quantity: '2' }), ['/cart', '1x2.2x1']);
    assertEquals(await change('1x3.2x1', { ...set, quantity: '0' }), ['/cart', '2x1']);
    assertEquals(await change('1x3', { ...set, quantity: '0' }), ['/cart', '']);
    const full = Array.from({ length: 20 }, (_, id) => `${id + 2}x1`).join('.');
    assertEquals(await change(full, { ...add, quantity: '1' }), ['/cart?full=yes', 'the same']);
  });

  await t.step('a form of another site changes nothing', async () => {
    const form = { mode: 'add', variant: '1', quantity: '1' };
    const foreign = 'https://other.example.com';
    assertEquals((await changeCart(request('/cart', '', form, foreign))).status, 403);
    const answer = await submitCheckout(request('/checkout', `${CART}=1x1`, form, foreign));
    assert(answer instanceof Response);
    assertEquals([answer.status, started], [403, []]);
  });

  await t.step('an order takes only its own units out of the cart', () => {
    const ordered = [{ variantId: 1, quantity: 2 }, { variantId: 2, quantity: 1 }];
    const take = (sent: string) => {
      const headers = new Headers();
      const cookie = `${CART}=1x3.2x1.3x1; ${SENT}=${sent}`;
      return [takeOrdered(request('/', cookie), headers, TOKEN, ordered), cookies(headers)];
    };
    const rest = [{ variantId: 1, quantity: 1 }, { variantId: 3, quantity: 1 }];
    assertEquals(take(TOKEN), [rest, { [CART]: '1x1.3x1', [SENT]: '' }]);
    // The page of an older order changes nothing.
    assertEquals(take('another'), [[{ variantId: 1, quantity: 3 }, ordered[1], rest[1]], {}]);
  });

  await t.step('a product that does not exist any more leaves the cart', async () => {
    const open = async (cart: string) => {
      const headers = new Headers();
      const { cartCount } = await openCart(request('/cart', `${CART}=${cart}`), headers);
      return [cartCount, cookies(headers)];
    };
    assertEquals(await open('1x2'), [2, {}]);
    assertEquals(await open('1x2.9x1'), [2, { [CART]: '1x2' }]);
    assertEquals(await open('9x1'), [0, { [CART]: '' }]);
  });

  await t.step(
    'the checkout form keeps its texts and its token until the order is sent',
    async () => {
      const form = {
        token: TOKEN,
        amount: '2000',
        method: 'test-approved',
        email: 'maya@example.com',
        name: 'Maya',
        street: 'Bahnhofstrasse 21',
        postcode: '8001',
        city: 'Zürich',
        country: 'Switzerland',
      };
      const send = (change: Partial<typeof form> = {}) =>
        submitCheckout(request('/checkout', `${CART}=1x2`, { ...form, ...change }));

      const incomplete = await send({ email: 'maya', city: ' ' });
      assert(incomplete && !(incomplete instanceof Response));
      assertObjectMatch(incomplete, { token: TOKEN, values: { name: 'Maya', email: 'maya' } });
      assertEquals(Object.keys(incomplete.errors as object).sort(), ['city', 'email']);

      const broken = await send({ method: '' });
      assert(broken && !(broken instanceof Response));
      assertObjectMatch(broken, { token: TOKEN, errors: {} });
      assertEquals(broken.problem, 'The form was not complete. Send it again.');
      assertEquals(started, []);

      const sent = await send();
      assert(sent instanceof Response);
      assertEquals(sent.headers.get('location'), `/orders/${TOKEN}`);
      // The cart stays until the orders exist.
      assertEquals(cookies(sent.headers), { [SENT]: TOKEN });
      assertObjectMatch(started[0]!, {
        token: TOKEN,
        amount: 2000,
        lines: [{ variantId: 1, quantity: 2 }],
        shipping: {
          name: 'Maya',
          address: 'Bahnhofstrasse 21, 8001 Zürich',
          country: 'Switzerland',
        },
      });

      raisePrice();
      const changed = await send();
      assert(changed && !(changed instanceof Response));
      assertObjectMatch(changed, { token: TOKEN, problem: PRICE_CHANGED, cart: { amount: 2400 } });
      assertEquals(started.length, 1);
    },
  );

  await t.step('an address that cannot exist is not found', async () => {
    assertEquals(await loadProduct(request('/'), 'a'.repeat(201)), { state: 'missing' });
    assertEquals(await loadProduct(request('/'), 'a'), { state: 'missing' });
    assertEquals(await loadPurchase(request('/'), 'SO-10001'), { state: 'missing' });
  });
});
