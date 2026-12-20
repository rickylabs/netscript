/** The words around the figures of the back office. */
import { assertEquals } from '@std/assert';
import { renderApp } from './rendered-shop.ts';

interface Compared {
  readonly value: number | null;
  readonly before: number | null;
}
interface Texts {
  shortAmount(amount: number, currency: string, locale: string): string;
  reportFigures(
    report: Record<'revenue' | 'orders' | 'averageOrder' | 'refundRate', Compared> & {
      readonly currency: string;
      readonly days: number;
    },
    locale: string,
  ): {
    label: string;
    value: string;
    change?: string;
    detail: string;
    delta: string;
    deltaTone?: string;
  }[];
  attentionItems(
    attention: Record<string, unknown>,
    locale: string,
  ): { title: string; detail: string; target?: unknown }[];
}

Deno.test('the figures of a report say what changed', async () => {
  await using shop = await renderApp(['lib/figures.ts', 'lib/report-texts.ts']);
  const { reportFigures, shortAmount } = await shop.load<Texts>('apps/web/lib/report-texts.ts');
  // Suppress only whole-unit fractions. The number of minor units depends on the currency.
  assertEquals(shortAmount(2500, 'USD', 'en-US'), '$25');
  assertEquals(shortAmount(2590, 'USD', 'en-US'), '$25.90');
  assertEquals(shortAmount(2500, 'JPY', 'en-US'), '¥2,500');
  assertEquals(shortAmount(2501, 'KWD', 'en-US'), 'KWD\u00a02.501');
  const report = { currency: 'USD', days: 30 };
  const figures = reportFigures({
    ...report,
    revenue: { value: 110_00, before: 100_00 },
    orders: { value: 9, before: 12 },
    averageOrder: { value: 12_50, before: null },
    refundRate: { value: 0.091, before: 0.044 },
  }, 'en');
  assertEquals(
    figures.map(({ label, value, change, detail }) => [label, value, change, detail]),
    [
      ['Revenue', '$110', '+10%', 'from $100'],
      ['Orders', '9', '-25%', 'from 12'],
      ['Average paid order', '$12.50', undefined, 'None in the 30 days before'],
      ['Refund rate', '9.1%', '+4.7 points', 'from 4.4%'],
    ],
  );
  // More refunds are no success, so this arrow has its own tone.
  assertEquals(figures.map(({ delta, deltaTone }) => [delta, deltaTone]), [
    ['up', undefined],
    ['down', undefined],
    ['none', undefined],
    ['up', 'destructive'],
  ]);
  const small = reportFigures({
    ...report,
    revenue: { value: 10_000_01, before: 10_000_00 },
    orders: { value: 4, before: 4 },
    averageOrder: { value: 9_999_99, before: 10_000_00 },
    refundRate: { value: 0.05, before: 0.04 },
  }, 'en');
  assertEquals(small.map(({ change, delta }) => [change, delta]), [
    ['0%', 'none'],
    ['0%', 'none'],
    ['0%', 'none'],
    ['+1 point', 'up'],
  ]);
  // Half a step rounds away from zero in both directions.
  const step = (value: number) =>
    reportFigures({
      ...report,
      revenue: { value, before: 2000 },
      orders: { value, before: 2000 },
      averageOrder: { value, before: 2000 },
      refundRate: { value: 0, before: 0 },
    }, 'en')[1]!;
  assertEquals([step(2001).change, step(1999).change], ['+0.1%', '-0.1%']);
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
    ['$0', 'None in the 30 days before'],
    ['0', 'None in the 30 days before'],
    ['None', 'No paid order in this period'],
    ['None', 'No paid order in this period'],
  ]);
});

Deno.test('the list of things to do names the number and the place', async () => {
  await using shop = await renderApp(['lib/figures.ts', 'lib/report-texts.ts']);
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
    '3 orders awaiting payment | $9.00, the oldest from Mar 2',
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

Deno.test('the sales chart groups comparable days and converts each currency once', async () => {
  await using shop = await renderApp(['lib/sales-series.ts']);
  const { salesSeries, salesTrends } = await shop.load<{
    salesSeries(report: object, measure: string): {
      size: number;
      values: { date: Date; current: number; previous: number }[];
      mix: { category: string; amount: number }[];
    };
    salesTrends(report: object): {
      revenue: number[];
      orders: number[];
      averageOrder: (number | null)[];
      refundRate: (number | null)[];
    };
  }>('apps/web/lib/sales-series.ts');
  const day = (
    offset: number,
    overrides: Partial<{
      revenue: number;
      revenueBefore: number;
      orders: number;
      ordersBefore: number;
      paidOrders: number;
      paidOrdersBefore: number;
      refundedOrders: number;
      refundedOrdersBefore: number;
    }> = {},
  ) => ({
    day: new Date(Date.UTC(2026, 0, offset + 1)).toISOString().slice(0, 10),
    revenue: 0,
    revenueBefore: 0,
    orders: 0,
    ordersBefore: 0,
    paidOrders: 0,
    paidOrdersBefore: 0,
    refundedOrders: 0,
    refundedOrdersBefore: 0,
    ...overrides,
  });
  const daily = Array.from({ length: 90 }, (_, i) =>
    day(i, {
      revenue: 101 + i,
      revenueBefore: 301,
      orders: 2,
      ordersBefore: 1,
      paidOrders: 1,
      paidOrdersBefore: 1,
      refundedOrders: 0,
      refundedOrdersBefore: 0,
    }));
  const report = { currency: 'USD', daily, categories: [{ category: 'Lamps', revenue: 1299 }] };
  const { values, mix } = salesSeries(report, 'Revenue');
  assertEquals(values.length, 18);
  assertEquals(values[0], { date: new Date(daily[0].day), current: 5.15, previous: 15.05 });
  assertEquals(values.at(-1)?.current, 9.4);
  assertEquals(mix, [{ category: 'Lamps', amount: 12.99 }]);
  assertEquals(salesSeries(report, 'Orders').values[0], {
    date: new Date(daily[0].day),
    current: 10,
    previous: 5,
  });
  const week = { ...report, daily: daily.slice(0, 7) };
  assertEquals(salesSeries({ ...week, currency: 'JPY' }, 'Revenue').values[0].current, 101);
  assertEquals(salesSeries({ ...week, currency: 'KWD' }, 'Revenue').values[0].current, 0.101);

  // Daily trends keep defined zeros and leave undefined denominators as null.
  const mixedWeek = [
    day(0, { revenue: 401, orders: 4, paidOrders: 2, refundedOrders: 1 }),
    day(1, { revenue: 0, orders: 1, paidOrders: 1, refundedOrders: 0 }),
    day(2, { revenue: 0, orders: 2, paidOrders: 0, refundedOrders: 2 }),
    day(3, { revenue: 0, orders: 3, paidOrders: 0, refundedOrders: 0 }),
    day(4),
    day(5, { revenue: 900, orders: 3, paidOrders: 3, refundedOrders: 0 }),
    day(6, { revenue: 250, orders: 2, paidOrders: 1, refundedOrders: 1 }),
  ];
  assertEquals(salesTrends({ currency: 'USD', daily: mixedWeek }), {
    revenue: [4.01, 0, 0, 0, 0, 9, 2.5],
    orders: [4, 1, 2, 3, 0, 3, 2],
    averageOrder: [2.01, 0, null, null, null, 3, 2.5],
    refundRate: [1 / 3, 0, 1, null, null, 0, 0.5],
  });
  assertEquals(salesTrends({ currency: 'JPY', daily: mixedWeek }).averageOrder[0], 201);
  assertEquals(salesTrends({ currency: 'KWD', daily: mixedWeek }).averageOrder[0], 0.201);

  // Ninety-day buckets aggregate ratios of sums rather than averaging daily ratios.
  const ninety = Array.from({ length: 90 }, (_, i) => day(i));
  // Bucket 0 (days 0..4): sum revenue 2000, paid 5, refunded 1 -> avg 4 (not 6.25), rate 1/6.
  ninety[0] = day(0, { revenue: 1000, orders: 2, paidOrders: 1, refundedOrders: 1 });
  ninety[1] = day(1, { revenue: 1000, orders: 4, paidOrders: 4, refundedOrders: 0 });
  // Bucket 1 (days 5..9): only unpaid orders -> both ratios stay null.
  ninety[5] = day(5, { orders: 3 });
  // Bucket 2 (days 10..14): only refunded orders -> average is null, refund rate is 1.
  ninety[10] = day(10, { orders: 2, refundedOrders: 2 });
  // Bucket 3 (days 15..19): paid orders with zero refunds -> average 2.5, refund rate 0.
  ninety[15] = day(15, { revenue: 500, orders: 2, paidOrders: 2 });
  const ninetyTrends = salesTrends({ currency: 'USD', daily: ninety });
  assertEquals(ninetyTrends.averageOrder.length, 18);
  assertEquals(ninetyTrends.refundRate.length, 18);
  assertEquals(ninetyTrends.averageOrder.slice(0, 5), [4, null, null, 2.5, null]);
  assertEquals(ninetyTrends.refundRate.slice(0, 5), [1 / 6, null, 1, 0, null]);
});
