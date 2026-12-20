/** Change and add products in the back office of the shop starter, and look at them as a customer. */
import { addToCart, buy } from './probe-storefront.ts';
import { assert, createVisitor, redirectOf, type Visitor } from './visitor.ts';

const PRODUCT = { slug: 'ridge-ceramic-vase', sku: 'VASE-S' };

/** The fields that a browser sends when nobody changes the form. */
function fieldsOf(html: string): Record<string, string> {
  const attribute = (tag: string, name: string) =>
    new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]?.replaceAll('&quot;', '"')
      .replaceAll('&amp;', '&');
  const fields: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<input\b[^>]*>/g)) {
    const name = attribute(tag, 'name');
    const off = attribute(tag, 'type') === 'checkbox' && !/\schecked\b/.test(tag);
    if (name && !off) fields[name] = attribute(tag, 'value') ?? '';
  }
  for (const [tag, text] of html.matchAll(/<textarea\b[^>]*>([^<]*)<\/textarea>/g)) {
    const name = attribute(tag, 'name');
    if (name) fields[name] = text!;
  }
  return fields;
}

/** The row of a variant in the form, by its SKU. */
function rowOf(fields: Record<string, string>, sku: string): string {
  const row = Object.keys(fields).find((name) => name.endsWith('.sku') && fields[name] === sku);
  assert(row, `The form has no variant ${sku}`);
  return row.slice(0, -'.sku'.length);
}

async function probeChange(base: string, staff: Visitor): Promise<void> {
  const list = await staff.html(`/admin/products?search=${PRODUCT.sku}`);
  const address = /\/admin\/products\/\d+/.exec(list)?.[0];
  assert(address, 'The product list does not find an SKU');
  const before = fieldsOf(await staff.html(address));
  const [small, large] = [rowOf(before, PRODUCT.sku), rowOf(before, 'VASE-L')];
  const cart = await addToCart(base, PRODUCT.slug, 'Large');
  // A customer takes a unit while the form is open.
  await buy(base, PRODUCT.slug, 'Small');

  assert(
    await staff.submit(address, { ...before, [`${small}.price`]: 'much' }) === null,
    'The shop accepted a product without a price',
  );
  const units = Number(before[`${small}.stock`]);
  const { [`${large}.forSale`]: _, ...withoutLarge } = before;
  const saved = await staff.submit(address, {
    ...withoutLarge,
    [`${small}.price`]: '51.50',
    [`${small}.stock`]: String(units + 5),
    'new.name': 'Medium',
    'new.sku': 'VASE-M',
    'new.price': '57',
    'new.stock': '3',
  });
  assert(saved === `${address}?saved=yes`, 'Staff could not change a product');
  const page = await createVisitor(base).html(`/products/${PRODUCT.slug}`);
  assert(page.includes('51.50'), 'Customers do not see the new price');
  assert(page.includes('Medium'), 'Customers do not see the new variant');
  assert(!/>\s*Large\s*</.test(page), 'Customers see a variant that is not for sale');
  assert(
    (await cart.html('/cart')).includes('is not for sale any more'),
    'A cart does not say that a variant is not for sale any more',
  );
  assert(await redirectOf(cart, '/checkout') === '/cart', 'The checkout opened for such a cart');

  const after = fieldsOf(await staff.html(address));
  assert(
    after[`${small}.stock`] === String(units + 4),
    `The stock is ${after[`${small}.stock`]}, not ${units} with 5 new units and 1 sold unit`,
  );
  // Somebody else still has the old form open. It must not bring back the old price.
  assert(await staff.submit(address, before) === null, 'An old form changed a product');
  assert(
    fieldsOf(await staff.html(address))[`${small}.price`] === '51.50',
    'An old form brought back an old price',
  );
}

async function probeNewProduct(base: string, staff: Visitor): Promise<void> {
  const page = '/admin/products/new';
  const product = {
    ...fieldsOf(await staff.html(page)),
    name: 'Linen cushion',
    category: 'Textiles',
    description: 'A cushion with a cover that you can wash.',
    'new.name': 'Sand',
    'new.sku': 'CUSHION-SAND',
    'new.price': '39',
    'new.stock': '12',
  };
  const stranger = createVisitor(base);
  assert(
    (await stranger.submit(page, product))?.startsWith('/sign-in'),
    'A visitor without a session added a product',
  );
  const saved = await staff.submit(page, product);
  assert(
    saved && /^\/admin\/products\/\d+\?saved=yes$/.test(saved),
    'Staff could not add a product',
  );
  assert(
    (await stranger.html('/products/linen-cushion')).includes('In stock'),
    'Customers cannot open the new product',
  );
  assert(await staff.submit(page, product) === null, 'Two variants have the same SKU');
}

/** Staff changes the catalogue, and customers see it at once. */
export async function probeProducts(base: string, staff: Visitor): Promise<void> {
  await probeChange(base, staff);
  await probeNewProduct(base, staff);
}
