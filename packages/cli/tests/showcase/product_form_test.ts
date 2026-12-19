import { assertEquals } from '@std/assert';
import { renderApp } from './rendered-shop.ts';

type Texts = Readonly<Record<string, string>>;
interface Variant {
  readonly id: number;
  readonly name: string;
  readonly sku: string;
  readonly price: number;
  readonly stock: number;
  readonly forSale: boolean;
}
interface Product {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly image: string | null;
  readonly currency: string;
  readonly version: number;
  readonly variants: readonly Variant[];
}
interface Result {
  readonly product?: {
    readonly variants: readonly (Partial<Variant> & { readonly stockChange?: number })[];
    readonly newVariants?: readonly Partial<Variant>[];
  };
  readonly errors?: Texts;
}
interface FormModule {
  productTexts(product: Product): Texts;
  readNewProduct(texts: Texts, currency: string): Result;
  readProductChange(id: number, texts: Texts, currency: string): Result;
}

const product: Product = {
  id: 7,
  slug: 'vase',
  name: 'Vase',
  description: '',
  category: 'Decoration',
  image: '/pictures/vase.svg',
  currency: 'USD',
  version: 3,
  variants: [
    { id: 11, name: 'Small', sku: 'VASE-S', price: 4905, stock: 59, forSale: true },
    { id: 12, name: 'Large', sku: 'VASE-L', price: 6500, stock: 0, forSale: false },
  ],
};

Deno.test('the product form of the shop', async (t) => {
  await using app = await renderApp(['lib/product-form.ts']);
  const { productTexts, readNewProduct, readProductChange } = await app.load<FormModule>(
    'apps/web/lib/product-form.ts',
  );
  const texts = productTexts(product);

  await t.step('a form without a change changes nothing', () => {
    assertEquals([texts['11.price'], texts['12.price']], ['49.05', '65.00']);
    const { slug: _, currency: __, variants, ...text } = product;
    assertEquals(readProductChange(7, texts, 'USD').product, {
      ...text,
      variants: variants.map(({ stock: _, ...variant }) => ({ ...variant, stockChange: 0 })),
      newVariants: [],
    });
  });

  await t.step('the stock is sent as the difference to what the person saw', () => {
    const { product } = readProductChange(
      7,
      { ...texts, '11.stock': '50', '12.stock': '4' },
      'USD',
    );
    assertEquals(product?.variants.map(({ stockChange }) => stockChange), [-9, 4]);
  });

  await t.step('a price has at most the decimals of its currency', () => {
    const price = (text: string, currency = 'USD') => {
      const result = readProductChange(7, { ...texts, '11.price': text }, currency);
      return result.product?.variants[0]?.price ?? Object.keys(result.errors ?? {});
    };
    assertEquals(['149', '149.5', '149,50', ' 0.07 '].map((text) => price(text)), [
      14900,
      14950,
      14950,
      7,
    ]);
    for (const text of ['', '1,490', '1.234', '-5', '1e3', 'much', '100000.01']) {
      assertEquals(price(text), ['11.price'], text);
    }
    const yen = { ...texts, '11.price': '4905', '12.price': '6500' };
    assertEquals(readProductChange(7, yen, 'JPY').product?.variants[0]?.price, 4905);
    assertEquals(readProductChange(7, texts, 'JPY').errors?.['11.price'] !== undefined, true);
  });

  await t.step('each problem names its field', () => {
    const wrong = { ...texts, name: ' ', image: 'vase.svg', '12.sku': '', '11.stock': '-1' };
    assertEquals(Object.keys(readProductChange(7, wrong, 'USD').errors ?? {}).sort(), [
      '11.stock',
      '12.sku',
      'image',
      'name',
    ]);
    const high = { ...texts, '11.price': '100000.01', '11.stock': '9999999' };
    assertEquals(readProductChange(7, high, 'USD').errors, {
      '11.price': 'This number is too high.',
      '11.stock': 'This number is too high.',
    });
    const { errors } = readNewProduct({ name: 'Vase', 'new.name': 'Small' }, 'USD');
    assertEquals(Object.keys(errors ?? {}).sort(), [
      'category',
      'new.price',
      'new.sku',
      'new.stock',
    ]);
  });

  await t.step('the row of a new variant counts when somebody wrote in it', () => {
    const started = readProductChange(7, { ...texts, 'new.name': 'Medium' }, 'USD');
    assertEquals(Object.keys(started.errors ?? {}).sort(), ['new.price', 'new.sku', 'new.stock']);
    const complete = {
      ...texts,
      'new.name': 'Medium',
      'new.sku': 'VASE-M',
      'new.price': '57',
      'new.stock': '3',
    };
    assertEquals(readProductChange(7, complete, 'USD').product?.newVariants, [
      { name: 'Medium', sku: 'VASE-M', price: 5700, stock: 3, forSale: true },
    ]);
  });
});
