import { assertEquals } from '@std/assert';
import type {} from './screens/icons.ts';
import { DAILY_SALES, INVOICES, OVERDUE } from './screens/sales-data.ts';
import {
  CATEGORIES,
  FIGURES,
  money,
  ORDER_COUNTS,
  ORDER_LINES,
  ORDERS,
  PRODUCT_COUNTS,
  PRODUCTS,
  TASKS,
  WEEKS,
} from './screens/shop.ts';

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);
const figure = (label: string) => FIGURES.find((entry) => entry.label === label)!;

Deno.test('the daily sales and reminders match the shop totals', () => {
  assertEquals(DAILY_SALES.length, WEEKS.length * 7);
  WEEKS.forEach(({ value }, index) => {
    assertEquals(
      sum(DAILY_SALES.slice(7 * index, 7 * (index + 1)).map((point) => point.amount)),
      value,
    );
  });
  assertEquals(Math.max(...DAILY_SALES.map((point) => point.amount)), 13096);
  assertEquals(TASKS[0].title, INVOICES.length + ' payments overdue');
  assertEquals(TASKS[0].detail, money(OVERDUE) + ' since 18 November');
});

Deno.test('the weeks, the categories and the figures show the same revenue and orders', () => {
  const revenue = sum(WEEKS.map(({ value }) => value));
  const orders = sum(Object.values(ORDER_COUNTS));
  assertEquals(figure('Revenue').weeks, WEEKS.map(({ value }) => value));
  const counts = figure('Orders').weeks;
  assertEquals(counts.length, WEEKS.length);
  assertEquals(sum(counts), orders);
  assertEquals(figure('Average order').weeks, WEEKS.map(({ value }, i) => value / counts[i]));
  const refunds = figure('Refund rate').weeks.map((rate, i) => rate / 100 * counts[i]);
  assertEquals(refunds.map(Math.round), refunds.map((v) => Number(v.toFixed(8))));
  assertEquals(sum(refunds.map(Math.round)), ORDER_COUNTS.refunded);
  assertEquals(sum(CATEGORIES.map(({ value }) => value)), revenue);
  assertEquals(figure('Revenue').value, money(revenue).replace('.00', ''));
  assertEquals(figure('Orders').value, orders.toLocaleString('en-US'));
  assertEquals(figure('Average order').value, money(revenue / orders));
  assertEquals(
    figure('Refund rate').value,
    `${(ORDER_COUNTS.refunded / orders * 100).toFixed(1)}%`,
  );
  assertEquals(figure('Refund rate').detail, `${ORDER_COUNTS.refunded} orders`);
});

Deno.test('the change of each figure follows from its value in the weeks before', () => {
  const number = (text: string): number => Number(text.replace(/[^\d.]/g, ''));
  for (const { label, value, change, detail } of FIGURES) {
    if (label === 'Refund rate') continue;
    const before = number(detail);
    const percent = (number(value) - before) / before * 100;
    assertEquals(change, `+${percent.toFixed(1)}%`, label);
  }
});

Deno.test('the categories split the revenue of each week and of the weeks before', () => {
  for (const { label, value, weeks } of CATEGORIES) assertEquals(sum(weeks), value, label);
  const last = CATEGORIES.map(({ weeks }) => weeks[4]);
  assertEquals(last, last.toSorted((a, b) => b - a), 'a chart of the places ends like the totals');
  for (const [week, { label, value }] of WEEKS.entries()) {
    assertEquals(sum(CATEGORIES.map(({ weeks }) => weeks[week])), value, label);
  }
  assertEquals(
    '$' + sum(CATEGORIES.map(({ before }) => before)).toLocaleString('en-US'),
    figure('Revenue').detail.replace('from ', ''),
  );
});

Deno.test('the categories also add up in thousands, as the chart shows them', () => {
  const thousands = CATEGORIES.map(({ value }) => Math.round(value / 1000));
  assertEquals(sum(thousands), Math.round(sum(WEEKS.map(({ value }) => value)) / 1000));
});

Deno.test('the products stand in the order of revenue, and only a draft never sold', () => {
  const revenue = PRODUCTS.map(({ price, sold }) => price * sold);
  assertEquals(revenue, revenue.toSorted((a, b) => b - a));
  for (const { status, stock, sold } of PRODUCTS) {
    assertEquals(sold === 0, status === 'draft');
    assertEquals(stock === 0, status === 'out' || status === 'coming');
  }
  assertEquals(sum(Object.values(PRODUCT_COUNTS)), 231);
});

Deno.test('the lines of the order on the detail screen match the products and the total', () => {
  for (const { sku, name, price } of ORDER_LINES) {
    const product = PRODUCTS.find((entry) => entry.sku === sku)!;
    assertEquals([name, price], [product.name, product.price]);
  }
  const delivery = 10;
  const total = sum(ORDER_LINES.map(({ quantity, price }) => quantity * price)) + delivery;
  assertEquals(ORDERS.find(({ id }) => id === 'SO-10482')!.total, total);
});
