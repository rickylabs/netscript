/** The words around the figures of the back office. */
import { assertEquals } from '@std/assert';
import { renderApp } from './rendered-shop.ts';

interface Compared {
  readonly value: number | null;
  readonly before: number | null;
}
interface Texts {
  reportFigures(
    report: Record<'revenue' | 'orders' | 'averageOrder' | 'refundRate', Compared> & {
      readonly currency: string;
      readonly days: number;
    },
    locale: string,
  ): { label: string; value: string; detail: string; delta: string }[];
  attentionItems(
    attention: Record<string, unknown>,
    locale: string,
  ): { title: string; detail: string; target?: unknown }[];
}

Deno.test('the figures of a report say what changed', async () => {
  await using shop = await renderApp(['lib/report-texts.ts']);
  const { reportFigures } = await shop.load<Texts>('apps/web/lib/report-texts.ts');
  const report = { currency: 'USD', days: 30 };
  const figures = reportFigures({
    ...report,
    revenue: { value: 110_00, before: 100_00 },
    orders: { value: 9, before: 12 },
    averageOrder: { value: 12_50, before: null },
    refundRate: { value: 0.091, before: 0.044 },
  }, 'en');
  assertEquals(figures.map(({ label, value, detail, delta }) => [label, value, detail, delta]), [
    ['Revenue', '$110.00', '+10%, $100.00 before', 'up'],
    ['Orders', '9', '-25%, 12 before', 'down'],
    ['Average order', '$12.50', 'None in the 30 days before', 'none'],
    // An arrow would show more refunds as a success.
    ['Refund rate', '9.1%', '+4.7 points, 4.4% before', 'none'],
  ]);
  const nothing = { value: 0, before: 0 };
  const unknown = { value: null, before: null };
  const empty = reportFigures({
    ...report,
    revenue: nothing,
    orders: nothing,
    averageOrder: unknown,
    refundRate: unknown,
  }, 'en');
  assertEquals(empty.map(({ value, detail }) => [value, detail]), [
    ['$0.00', 'None in the 30 days before'],
    ['0', 'None in the 30 days before'],
    ['None', 'No paid order in this period'],
    ['None', 'No paid order in this period'],
  ]);
});

Deno.test('the list of things to do names the number and the place', async () => {
  await using shop = await renderApp(['lib/report-texts.ts']);
  const { attentionItems } = await shop.load<Texts>('apps/web/lib/report-texts.ts');
  const items = attentionItems({
    currency: 'USD',
    openOrders: [
      { status: 'paid', orders: 1, amount: 1250, oldest: '2026-03-01T23:30:00.000Z' },
      { status: 'awaiting_payment', orders: 3, amount: 900, oldest: '2026-03-02T00:10:00.000Z' },
    ],
    lowStock: {
      total: 4,
      variants: [
        { id: 7, name: 'Moss', stock: 0, productId: 3, productName: 'Throw' },
        { id: 9, name: 'Small', stock: 2, productId: 4, productName: 'Vase' },
      ],
    },
    stoppedCheckouts: { checkouts: 1, days: 7 },
  }, 'en');
  assertEquals(items.map(({ title, detail }) => `${title} | ${detail}`), [
    '1 order to ship | $12.50, the oldest from Mar 1',
    '3 orders wait for their payment | $9.00, the oldest from Mar 2',
    'Throw | Moss: sold out',
    'Vase | Small: 2 left',
    '2 more variants | 5 units or fewer left',
    '1 checkout stopped | In the last 7 days. No order was created.',
  ]);
  assertEquals(items.map(({ target }) => target), [
    { orders: 'paid' },
    { orders: 'awaiting_payment' },
    { product: 3 },
    { product: 4 },
    'products',
    undefined,
  ]);
  const quiet = {
    currency: 'USD',
    openOrders: [],
    lowStock: { total: 0, variants: [] },
    stoppedCheckouts: { checkouts: 0, days: 7 },
  };
  assertEquals(attentionItems(quiet, 'en'), []);
});
