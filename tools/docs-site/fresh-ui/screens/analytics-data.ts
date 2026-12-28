import { money, ORDER_COUNTS, ORDERS_PER_WEEK, PRODUCTS, REFUNDS_PER_WEEK, WEEKS } from './shop.ts';

/**
 * The numbers behind the screen Analytics. They split the weeks, orders and states of `shop.ts` into
 * days, hours and countries, so every total is the one that the other screens show.
 */

interface DayRevenue {
  readonly day: Date;
  readonly revenue: number;
  /** The same day, five weeks before. */
  readonly before: number;
  readonly online: number;
  readonly shop: number;
  readonly week: string;
}

interface Measure {
  readonly name: string;
  readonly value: string;
  readonly change: string;
  readonly values: readonly number[];
}

interface CountryOrders {
  readonly country: string;
  readonly before: number;
  readonly now: number;
  readonly paid: number;
  readonly shipped: number;
  /** Orders without a payment. */
  readonly open: number;
  readonly refunded: number;
}

type Facts = readonly (readonly [label: string, value: string])[];

const DAY = 86_400_000;
const START = Date.UTC(2026, 9, 31);
const DAYS_PER_WEEK = 7;
/** Two weeks are compared with the two weeks before them. */
const RECENT_WEEKS = 2;

export const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

/** A value between -1 and 1 that looks random and is the same in every build. */
const wave = (i: number, speed: number, start: number): number => Math.sin(i * speed + start);

/** Split a total into whole parts in the ratio of the weights. */
export function split(total: number, weights: readonly number[]): readonly number[] {
  const whole = sum(weights);
  let given = 0;
  let share = 0;
  return weights.map((weight) => {
    share += weight;
    const part = Math.round(total * share / whole) - given;
    given += part;
    return part;
  });
}

/** Saturday comes first, as in the weeks of the shop. The Friday of the fourth week is a sale. */
const WEEKDAYS = [1.2, 0.82, 0.88, 0.94, 0.98, 1.04, 1.14];
const SALE = 27;
const days = WEEKS.flatMap((_, week) => WEEKDAYS.map((_, day) => week * DAYS_PER_WEEK + day));
const busy = (i: number, start: number): number =>
  WEEKDAYS[i % DAYS_PER_WEEK] * (1 + 0.1 * wave(i, 2.3, start)) * (i === SALE ? 2 : 1);

const daily = (weeks: readonly number[], start: number): readonly number[] =>
  weeks.flatMap((total, week) =>
    split(
      total,
      days.slice(week * DAYS_PER_WEEK, (week + 1) * DAYS_PER_WEEK).map((i) => busy(i, start)),
    )
  );

const revenue = daily(WEEKS.map(({ value }) => value), 1);
const orders = daily(ORDERS_PER_WEEK, 1.4);
const refunds = daily(REFUNDS_PER_WEEK, 4);
const customers = days.map((i) => Math.round((24 + i * 0.35) * busy(i, 2.6)));
/** Revenue of the five weeks before, as the overview names it. */
export const REVENUE_BEFORE = 263_327;
const before = split(
  REVENUE_BEFORE,
  days.map((i) => WEEKDAYS[i % DAYS_PER_WEEK] * (1 + 0.004 * i + 0.09 * wave(i, 1.9, 0.4))),
);

export const REVENUE: readonly DayRevenue[] = days.map((i) => {
  const online = Math.round(revenue[i] * (0.6 + 0.06 * wave(i, 1.7, 0)));
  return {
    day: new Date(START + i * DAY),
    revenue: revenue[i],
    before: before[i],
    online,
    shop: revenue[i] - online,
    week: `Week ${Math.floor(i / DAYS_PER_WEEK) + 1}`,
  };
});

export const ORDERS_PER_DAY: readonly { readonly day: Date; readonly orders: number }[] = days.map((
  i,
) => ({
  day: new Date(START + i * DAY),
  orders: orders[i],
}));

const recent = <Value>(values: readonly Value[], ago = 0): readonly Value[] => {
  const end = values.length - ago * RECENT_WEEKS * DAYS_PER_WEEK;
  return values.slice(end - RECENT_WEEKS * DAYS_PER_WEEK, end);
};
const percent = (now: number, then: number): string =>
  `${Math.abs((now / then - 1) * 100).toFixed(1)}% ${now < then ? 'less' : 'more'}`;
const more = (now: number, then: number): string =>
  `${Math.abs(now - then)} ${now < then ? 'fewer' : 'more'}`;
const perOrder = (ago: number): number => sum(recent(revenue, ago)) / sum(recent(orders, ago));

/** Four measures of the last two weeks, day by day, against the two weeks before. */
export const RECENT: readonly Measure[] = [
  {
    name: 'Orders',
    value: sum(recent(orders)).toLocaleString('en-US'),
    change: percent(sum(recent(orders)), sum(recent(orders, 1))),
    values: recent(orders),
  },
  {
    name: 'Average order',
    value: money(perOrder(0)),
    change: percent(perOrder(0), perOrder(1)),
    values: recent(revenue.map((amount, i) => amount / orders[i])),
  },
  {
    name: 'Refunds',
    value: String(sum(recent(refunds))),
    change: more(sum(recent(refunds)), sum(recent(refunds, 1))),
    values: recent(refunds),
  },
  {
    name: 'New customers',
    value: sum(recent(customers)).toLocaleString('en-US'),
    change: percent(sum(recent(customers)), sum(recent(customers, 1))),
    values: recent(customers),
  },
];

/** The goal covers the last nine weeks of the year. Five of them are over. */
const GOAL_WEEKS = 9;
const WEEKS_LEFT = GOAL_WEEKS - WEEKS.length;
export const GOAL: {
  readonly value: number;
  readonly goal: number;
  readonly pace: readonly (number | null)[];
} = {
  value: sum(revenue),
  goal: 520_000,
  pace: Array.from(
    { length: GOAL_WEEKS },
    (_, week) =>
      week < WEEKS.length ? sum(WEEKS.slice(0, week + 1).map(({ value }) => value)) : null,
  ),
};

const dollars = (value: number): string => money(Math.round(value)).replace('.00', '');
export const GOAL_FACTS: Facts = [
  ['Still to come', dollars(GOAL.goal - GOAL.value)],
  ['In each week', dollars((GOAL.goal - GOAL.value) / WEEKS_LEFT)],
];

const HOURS = Array.from({ length: 12 }, (_, i) => i + 9);
const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKEND = 5;
/** On weekdays people order in the evening, on the weekend before noon. */
const perHour = (row: number): readonly number[] =>
  HOURS.map((_, i) =>
    (row < WEEKEND ? 17 : 26) * Math.exp(-(((i - 2.6) / 2) ** 2)) +
    (row < WEEKEND ? 27 : 15) * Math.exp(-(((i - 9.4) / 2.1) ** 2)) +
    3 + 2 * wave(i, 1.9, row * 2.3)
  );
/** The first day of the shop's week is a Saturday, and the first row of the chart is a Monday. */
const ordersOn = (row: number): number =>
  sum(orders.filter((_, i) => i % DAYS_PER_WEEK === (row + 2) % DAYS_PER_WEEK));
export const ORDERS_PER_HOUR: readonly {
  readonly day: string;
  readonly hour: string;
  readonly orders: number;
}[] = WEEKDAY_NAMES.flatMap((day, row) =>
  split(ordersOn(row), perHour(row)).map((count, i) => ({
    day,
    hour: String(HOURS[i]),
    orders: count,
  }))
);

/** The last step is the number of orders of the overview. */
export const CHECKOUT: readonly { readonly step: string; readonly people: number }[] = [
  { step: 'Visits', people: 48_210 },
  { step: 'Product', people: 21_840 },
  { step: 'Cart', people: 7460 },
  { step: 'Checkout', people: 4390 },
  { step: 'Order', people: sum(orders) },
];

export const CHECKOUT_FACTS: Facts = [
  ['Carts without an order', (CHECKOUT[2].people - sum(orders)).toLocaleString('en-US')],
  ['Orders from 100 visits', (100 * sum(orders) / CHECKOUT[0].people).toFixed(1)],
];

/**
 * Pieces sold in the five weeks before, and in each week since then. The last week has the order of
 * the totals, so a chart of the places agrees with the numbers beside it.
 */
const SOLD: Readonly<Record<string, readonly [before: number, weeks: readonly number[]]>> = {
  'Stoneware mug set': [471, [88, 96, 101, 124, 115]],
  'Linen apron': [402, [92, 62, 58, 81, 78]],
  'Cutlery set': [236, [38, 66, 60, 62, 56]],
  'Enamel pot': [168, [40, 19, 17, 31, 34]],
  'Brass candlestick': [104, [12, 21, 24, 23, 16]],
};

export const BEST_SELLERS: readonly {
  readonly name: string;
  readonly sold: number;
  readonly before: number;
  readonly weeks: readonly number[];
}[] = PRODUCTS.filter(({ sold }) => sold > 0).map(({ name, sold }) => {
  const [before, weeks] = SOLD[name];
  return { name, sold, before, weeks };
});

/** Part of the customers who order again in the months after their first order. */
export const LOYALTY: readonly {
  readonly start: string;
  readonly month: string;
  readonly active: number;
}[] = ['Aug', 'Sep', 'Oct', 'Nov'].flatMap((start, row) =>
  [1, 0.46, 0.35, 0.3].slice(0, 4 - row).map((share, month) => ({
    start,
    month: month ? `Month ${month + 1}` : 'First',
    active: month ? share + row * 0.035 : 1,
  }))
);

/** Hours from the order to the door, one value for each order that was shipped. */
export const DELIVERY: readonly number[] = Array.from({ length: ORDER_COUNTS.shipped }, (_, i) => {
  const part = (i + 0.5) / ORDER_COUNTS.shipped;
  return 14 + 34 * Math.sqrt(-Math.log(1 - part));
});

export const COUNTRIES: readonly CountryOrders[] = [
  { country: 'Switzerland', before: 1082, paid: 812, shipped: 321, open: 56, refunded: 21 },
  { country: 'Germany', before: 803, paid: 486, shipped: 230, open: 33, refunded: 15 },
  { country: 'France', before: 512, paid: 392, shipped: 168, open: 27, refunded: 11 },
  { country: 'Italy', before: 318, paid: 224, shipped: 95, open: 17, refunded: 6 },
  { country: 'United Kingdom', before: 342, paid: 180, shipped: 69, open: 15, refunded: 4 },
].map((row) => ({ ...row, now: row.paid + row.shipped + row.open + row.refunded }));
