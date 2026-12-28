import { assertAlmostEquals, assertEquals } from '@std/assert';
import type {} from './screens/icons.ts';
import {
  BEST_SELLERS,
  CHECKOUT,
  COUNTRIES,
  DELIVERY,
  GOAL,
  ORDERS_PER_DAY,
  ORDERS_PER_HOUR,
  RECENT,
  REVENUE,
  REVENUE_BEFORE,
  split,
  sum,
} from './screens/analytics-data.ts';
import { FIGURES, ORDER_COUNTS, ORDERS_PER_WEEK, WEEKS } from './screens/shop.ts';

const ORDERS = sum(Object.values(ORDER_COUNTS));
const number = (text: string): number => Number(text.replace(/[^\d.]/g, ''));
const weekly = (values: readonly number[]): readonly number[] =>
  WEEKS.map((_, week) => sum(values.slice(week * 7, (week + 1) * 7)));

Deno.test('the days show the same weeks as the overview', () => {
  const revenue = REVENUE.map((row) => row.revenue);
  assertEquals(weekly(revenue), WEEKS.map(({ value }) => value));
  assertEquals(weekly(ORDERS_PER_DAY.map(({ orders }) => orders)), ORDERS_PER_WEEK);
  for (const { revenue, online, shop } of REVENUE) assertEquals(online + shop, revenue);
  assertEquals(GOAL.value, sum(revenue));
  assertEquals(GOAL.pace[WEEKS.length - 1], GOAL.value);
});

Deno.test('the days before add up to the figure that the overview compares with', () => {
  const detail = FIGURES.find(({ label }) => label === 'Revenue')!.detail;
  assertEquals(sum(REVENUE.map(({ before }) => before)), REVENUE_BEFORE);
  assertEquals(number(detail), REVENUE_BEFORE);
});

Deno.test('every chart of the orders counts the same orders', () => {
  assertEquals(sum(ORDERS_PER_HOUR.map(({ orders }) => orders)), ORDERS);
  assertEquals(CHECKOUT.at(-1)!.people, ORDERS);
  assertEquals(sum(COUNTRIES.map(({ now }) => now)), ORDERS);
  const state = (name: 'paid' | 'shipped' | 'open' | 'refunded') =>
    sum(COUNTRIES.map((row) => row[name]));
  assertEquals(state('paid'), ORDER_COUNTS.paid);
  assertEquals(state('shipped'), ORDER_COUNTS.shipped);
  assertEquals(state('open'), ORDER_COUNTS.awaiting + ORDER_COUNTS.failed);
  assertEquals(state('refunded'), ORDER_COUNTS.refunded);
  assertEquals(DELIVERY.length, ORDER_COUNTS.shipped);
  const before = FIGURES.find(({ label }) => label === 'Orders')!.detail;
  assertEquals(sum(COUNTRIES.map((row) => row.before)), number(before));
});

Deno.test('a weekday has as many orders in the hours as in the days', () => {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (const [weekday, name] of names.entries()) {
    assertEquals(
      sum(ORDERS_PER_HOUR.filter(({ day }) => day === name).map(({ orders }) => orders)),
      sum(ORDERS_PER_DAY.filter(({ day }) => day.getUTCDay() === weekday).map((d) => d.orders)),
      name,
    );
  }
});

Deno.test('the last 14 days show their own total', () => {
  const recent = (name: string) => RECENT.find((row) => row.name === name)!;
  for (const name of ['Orders', 'Refunds', 'New customers']) {
    const { value, values } = recent(name);
    assertEquals([number(value), values.length], [sum(values), 14], name);
  }
  assertAlmostEquals(
    number(recent('Average order').value),
    sum(REVENUE.slice(-14).map(({ revenue }) => revenue)) / number(recent('Orders').value),
    0.01,
  );
});

Deno.test('the best sellers stand in the order of the pieces', () => {
  const sold = BEST_SELLERS.map((product) => product.sold);
  assertEquals(sold, sold.toSorted((a, b) => b - a));
  const last = BEST_SELLERS.map(({ weeks }) => weeks.at(-1)!);
  assertEquals(last, last.toSorted((a, b) => b - a), 'a chart of the places ends like the totals');
  for (const { name, sold, weeks } of BEST_SELLERS) {
    assertEquals([sum(weeks), weeks.length], [sold, WEEKS.length], name);
  }
});

Deno.test('the parts of a total are whole and lose nothing', () => {
  assertEquals(split(10, [1, 1, 1]), [3, 4, 3]);
  assertEquals(split(0, [2, 5]), [0, 0]);
});
