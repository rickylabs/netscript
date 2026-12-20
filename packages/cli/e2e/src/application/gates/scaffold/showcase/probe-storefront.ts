/** Buy in the storefront of the shop starter, as visitors without an account do. */
import { assert, createVisitor, eventually, type Visitor } from './visitor.ts';

/** The seed has one unit of this variant, so two visitors compete for it. */
const LAST_ITEM = { slug: 'halo-pendant-light', variant: '45 cm' };

interface Purchase {
  readonly visitor: Visitor;
  /** The page of the purchase. Only this visitor knows its address. */
  readonly address: string;
}

const field = (html: string, name: string): string => {
  const value = new RegExp(`<input\\b[^>]*name="${name}"[^>]*value="([^"]*)"`).exec(html)?.[1];
  assert(value, `The form has no field "${name}"`);
  return value;
};

/** Open a variant of a product through the links of the catalogue. */
async function variantPage(visitor: Visitor, slug: string, variant: string): Promise<string> {
  assert(
    (await visitor.html('/products')).includes(`/products/${slug}`),
    `The catalogue does not link ${slug}`,
  );
  const page = await visitor.html(`/products/${slug}`);
  const link = [...page.matchAll(/href="([^"]*\?variant=\d+)"[^>]*>\s*([^<]*?)\s*</g)]
    .find(([, , name]) => name === variant)?.[1];
  assert(link, `${slug} has no variant "${variant}"`);
  return link;
}

/** Put one unit in the cart of a new visitor. */
export async function addToCart(base: string, slug: string, variant: string): Promise<Visitor> {
  const visitor = createVisitor(base);
  const page = await visitor.html(await variantPage(visitor, slug, variant));
  const line = { mode: 'add', variant: field(page, 'variant'), quantity: '1' };
  assert(await visitor.submit('/cart', line) === '/cart', 'The cart did not accept a product');
  return visitor;
}

/** Fill a cart and open the checkout. The result sends the order. */
async function fillCart(base: string, slug: string, variant: string) {
  const visitor = await addToCart(base, slug, variant);
  return async (method: 'test-approved' | 'test-declined'): Promise<Purchase> => {
    const checkout = await visitor.html('/checkout');
    // The submit button sits in the summary, outside the address form.
    assert(
      /<form\b[^>]*\bid="checkout"/.test(checkout) &&
        /<button\b(?=[^>]*\bform="checkout")(?=[^>]*\btype="submit")/.test(checkout),
      'The order summary cannot submit the checkout form',
    );
    const address = await visitor.submit('/checkout', {
      token: field(checkout, 'token'),
      amount: field(checkout, 'amount'),
      email: 'visitor@example.com',
      name: 'Robin Weber',
      street: 'Main Street 1',
      postcode: '10115',
      city: 'Berlin',
      country: 'Germany',
      method,
    });
    assert(address, 'The checkout did not accept an order');
    assert(address.startsWith('/orders/'), `The checkout opened ${address}`);
    return { visitor, address };
  };
}

/** Wait for the background job and the checkout saga. */
async function outcome({ visitor, address }: Purchase): Promise<{ state: string; html: string }> {
  return await eventually(
    async () => {
      const html = await visitor.html(address);
      return { state: /data-purchase="([a-z]+)"/.exec(html)?.[1] ?? 'unknown', html };
    },
    ({ state }) => state === 'placed' || state === 'cancelled',
    'The checkout did not end',
  );
}

const referenceOf = (html: string): string => {
  const reference = /SO-\d+/.exec(html)?.[0];
  assert(reference, 'A placed order has no reference');
  return reference;
};

/** Buy one unit, and wait until the shop has the order. */
export async function buy(base: string, slug: string, variant: string): Promise<Purchase> {
  const purchase = await (await fillCart(base, slug, variant))('test-approved');
  const { state } = await outcome(purchase);
  assert(state === 'placed', 'An approved payment did not place the order');
  return purchase;
}

/** The seed names the pictures, and the app has to serve them. */
async function probePictures(visitor: Visitor): Promise<void> {
  const pictures = [...(await visitor.html('/products')).matchAll(/<img\b[^>]*src="([^"]+)"/g)];
  assert(pictures.length >= 8, `The catalogue shows ${pictures.length} pictures`);
  for (const [, address] of pictures) {
    const response = await visitor.send(address!);
    await response.body?.cancel();
    const type = response.headers.get('content-type');
    assert(response.status === 200 && type?.startsWith('image/'), `No picture at ${address}`);
  }
}

/** Follow an order without an account from the catalogue to its own page. */
export async function buyWithoutAccount(
  base: string,
): Promise<Purchase & { readonly reference: string }> {
  const purchase = await buy(base, 'form-oak-chair', 'Natural oak');
  await probePictures(purchase.visitor);
  const html = await purchase.visitor.html(purchase.address);
  assert(html.includes('Being prepared'), 'The order page does not show the state of the order');
  assert(
    (await purchase.visitor.html('/cart')).includes('Your cart is empty'),
    'The cart still has the products of a placed order',
  );
  return { ...purchase, reference: referenceOf(html) };
}

/**
 * Sell the last unit of a product.
 *
 * A declined payment gives it back, two visitors cannot both have it, and a refund returns it.
 */
export async function probeLastItem(base: string, staff: Visitor): Promise<void> {
  const { slug, variant } = LAST_ITEM;
  const available = async () => {
    const visitor = createVisitor(base);
    return !(await visitor.html(await variantPage(visitor, slug, variant))).includes('Sold out');
  };
  const orders = async () =>
    (await staff.json('/admin/orders') as { readonly total: number }).total;

  const before = await orders();
  const purchase = await (await fillCart(base, slug, variant))('test-declined');
  const declined = await outcome(purchase);
  assert(declined.state === 'cancelled', 'A declined payment placed an order');
  assert(declined.html.includes('declined'), 'The page does not say that the payment was declined');
  assert(await orders() === before, 'A declined payment created an order');
  assert(await available(), 'A declined payment kept the stock');
  assert(
    (await purchase.visitor.html('/cart')).includes(`/products/${slug}`),
    'A declined payment emptied the cart',
  );

  // Both visitors have it in the cart before one of them orders.
  const send = await Promise.all([1, 2].map(() => fillCart(base, slug, variant)));
  const results = await Promise.all(
    send.map(async (order) => await outcome(await order('test-approved'))),
  );
  const placed = results.filter(({ state }) => state === 'placed');
  assert(placed.length === 1, `${placed.length} of 2 visitors bought the last item`);
  assert(await orders() === before + 1, 'One purchase has to create one order');
  assert(!await available(), 'The last item is still for sale');

  const reference = referenceOf(placed[0]!.html);
  const page = await staff.json(`/admin/orders?search=${reference}`) as {
    readonly rows: readonly { readonly id: string }[];
  };
  const order = `/admin/orders/${page.rows[0]?.id}`;
  assert(await staff.submit(`${order}/refund`) === order, 'Staff could not refund an order');
  assert((await staff.html(order)).includes('Refunded'), 'The order does not show its refund');
  assert(await available(), 'A refund of an order that was not shipped did not return the stock');
}
