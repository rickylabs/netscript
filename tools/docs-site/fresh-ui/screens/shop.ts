import type { IconName } from '@netscript/fresh-ui/primitives';

/**
 * Invented content of one shop, Acme, for all preview screens. Every screen takes its data as
 * properties, so an app can give the same layout its own rows. `shop_test.ts` checks that the
 * orders, products, amounts and totals in this file agree with each other.
 */

/** Order states with the badge tone and the icon of each. */
export const ORDER_STATUS = {
  paid: { label: 'Paid', variant: 'success', icon: 'check' },
  shipped: { label: 'Shipped', variant: 'info', icon: 'truck' },
  awaiting: { label: 'Awaiting payment', variant: 'warning', icon: 'clock' },
  refunded: { label: 'Refunded', variant: 'muted', icon: 'undo' },
  failed: { label: 'Payment failed', variant: 'destructive', icon: 'x' },
} as const;

export type OrderStatus = keyof typeof ORDER_STATUS;

/** One row of the orders table. */
export interface ShopOrder {
  readonly id: string;
  readonly customer: string;
  readonly avatar: number;
  readonly city: string;
  readonly date: string;
  readonly status: OrderStatus;
  readonly total: number;
}

const order = (
  id: string,
  customer: string,
  avatar: number,
  city: string,
  date: string,
  status: OrderStatus,
  total: number,
): ShopOrder => ({ id, customer, avatar, city, date, status, total });

export const ORDERS: readonly ShopOrder[] = [
  order('SO-10482', 'Maya Rossi', 1, 'Geneva', '4 Dec, 14:32', 'paid', 1284),
  order('SO-10481', 'Jonas Weber', 2, 'Zürich', '4 Dec, 14:05', 'awaiting', 2640),
  order('SO-10480', 'Aiko Tanaka', 3, 'Basel', '4 Dec, 13:47', 'shipped', 342.5),
  order('SO-10479', 'Lucas Martin', 4, 'Lyon', '4 Dec, 13:20', 'paid', 89.9),
  order('SO-10478', 'Priya Shah', 5, 'London', '4 Dec, 12:58', 'refunded', 210),
  order('SO-10477', 'Elena García', 6, 'Madrid', '4 Dec, 12:41', 'failed', 56),
  order('SO-10476', 'Noah Baumann', 1, 'Bern', '4 Dec, 12:08', 'paid', 148),
];

/** Number of orders in each state, over the whole period. */
export const ORDER_COUNTS: Readonly<Record<OrderStatus, number>> = {
  awaiting: 118,
  paid: 2094,
  shipped: 883,
  refunded: 57,
  failed: 30,
};

/** One figure of the overview. A higher refund rate is bad, so each figure names its tone. */
export interface ShopFigure {
  readonly label: string;
  readonly value: string;
  readonly change: string;
  readonly weeks: readonly number[];
  readonly id: 'revenue' | 'orders' | 'average-order' | 'refund-rate';
  readonly accent: 'primary' | 'success' | 'warning' | 'destructive';
  readonly tone: 'success' | 'destructive';
  readonly detail: string;
  readonly icon: IconName;
}

/** Revenue of each week, in dollars, with the first day of the week. */
export const WEEKS = [
  { label: '31 Oct', value: 51254, tone: 'primary' },
  { label: '7 Nov', value: 53803, tone: 'primary' },
  { label: '14 Nov', value: 55466, tone: 'primary' },
  { label: '21 Nov', value: 71076, tone: 'primary' },
  { label: '28 Nov', value: 53321, tone: 'primary' },
] as const;

/** Orders of each week. They add up to the totals above, as the refunds do. */
export const ORDERS_PER_WEEK: readonly number[] = [582, 615, 608, 769, 608];
export const REFUNDS_PER_WEEK: readonly number[] = [9, 10, 13, 14, 11];

export const REFUND_RATE = 1.8;

export const FIGURES: readonly ShopFigure[] = [
  {
    label: 'Revenue',
    id: 'revenue',
    value: '$284,920',
    change: '+8.2%',
    tone: 'success',
    detail: 'from $263,327',
    accent: 'primary',
    weeks: WEEKS.map(({ value }) => value),
    icon: 'wallet',
  },
  {
    label: 'Orders',
    id: 'orders',
    value: '3,182',
    change: '+4.1%',
    tone: 'success',
    detail: 'from 3,057',
    accent: 'success',
    weeks: ORDERS_PER_WEEK,
    icon: 'cart',
  },
  {
    label: 'Average order',
    id: 'average-order',
    value: '$89.54',
    change: '+3.9%',
    tone: 'success',
    detail: 'from $86.14',
    accent: 'warning',
    weeks: WEEKS.map(({ value }, week) => value / ORDERS_PER_WEEK[week]),
    icon: 'receipt',
  },
  {
    label: 'Refund rate',
    id: 'refund-rate',
    value: REFUND_RATE + '%',
    change: '+0.2 pts',
    tone: 'destructive',
    detail: '57 orders',
    accent: 'destructive',
    weeks: REFUNDS_PER_WEEK.map((count, week) => count / ORDERS_PER_WEEK[week] * 100),
    icon: 'undo',
  },
];

/** Revenue of each category, in dollars, with the five weeks before and week by week. */
export const CATEGORIES = [
  {
    label: 'Kitchen',
    value: 127714,
    before: 118306,
    weeks: [22990, 24308, 24410, 31830, 24176],
    tone: 'primary',
  },
  {
    label: 'Tableware',
    value: 76928,
    before: 74420,
    weeks: [16878, 11186, 12290, 20281, 16293],
    tone: 'primary',
  },
  {
    label: 'Textiles',
    value: 51286,
    before: 44962,
    weeks: [6593, 12909, 12896, 11186, 7702],
    tone: 'primary',
  },
  {
    label: 'Home',
    value: 28992,
    before: 25639,
    weeks: [4793, 5400, 5870, 7779, 5150],
    tone: 'primary',
  },
] as const;

/** Something a person has to look at, with the place where it can be solved. */
export interface ShopTask {
  readonly title: string;
  readonly detail: string;
  readonly icon: IconName;
  readonly tone: 'warning' | 'destructive' | 'info' | 'muted';
  readonly screen: string;
  /** The part of the screen that shows it, if it is not the whole one. */
  readonly part?: string;
}

export const TASKS: readonly ShopTask[] = [
  {
    title: '3 payments overdue',
    detail: '$18,240.00 since 18 November',
    icon: 'clock',
    tone: 'warning',
    screen: 'orders',
  },
  {
    title: 'Payment failed',
    detail: 'SO-10477, $56.00',
    icon: 'credit-card',
    tone: 'destructive',
    screen: 'orders',
  },
  {
    title: 'Linen apron almost sold out',
    detail: '4 left in Geneva',
    icon: 'package',
    tone: 'muted',
    screen: 'components',
    part: 'products',
  },
  {
    title: '12 checkouts not paid',
    detail: 'Since 30 November',
    icon: 'cart',
    tone: 'info',
    screen: 'orders',
  },
];

/** Product states with the badge tone and the icon of each. */
export const PRODUCT_STATUS = {
  active: { label: 'Active', variant: 'success', icon: 'check' },
  low: { label: 'Almost sold out', variant: 'warning', icon: 'alert-triangle' },
  coming: { label: 'Arrives 9 Dec', variant: 'info', icon: 'truck' },
  draft: { label: 'Draft', variant: 'muted', icon: 'pencil' },
  out: { label: 'Sold out', variant: 'destructive', icon: 'x' },
} as const;

/** One row of the product table. */
export interface ShopProduct {
  readonly sku: string;
  readonly name: string;
  readonly icon: IconName;
  readonly status: keyof typeof PRODUCT_STATUS;
  readonly stock: number;
  readonly price: number;
  readonly sold: number;
}

const product = (
  sku: string,
  name: string,
  icon: IconName,
  status: ShopProduct['status'],
  stock: number,
  price: number,
  sold: number,
): ShopProduct => ({ sku, name, icon, status, stock, price, sold });

/** Number of products in each state. Every state but these two is on sale. */
export const PRODUCT_COUNTS = { active: 214, draft: 12, out: 5 } as const;

/** In the order of revenue, so the first rows are the best sellers. */
export const PRODUCTS: readonly ShopProduct[] = [
  product('AC-0412', 'Stoneware mug set', 'mug', 'active', 48, 73, 524),
  product('AC-0388', 'Linen apron', 'shirt', 'low', 4, 80, 371),
  product('AC-0371', 'Cutlery set', 'utensils', 'active', 31, 75, 282),
  product('AC-0365', 'Enamel pot', 'pot', 'coming', 0, 94, 141),
  product('AC-0322', 'Brass candlestick', 'flame', 'out', 0, 62, 96),
  product('AC-0340', 'Linen napkins', 'layers', 'draft', 56, 38, 0),
];

/** Line items of the order on the detail screen, SO-10482. */
export const ORDER_LINES = [
  { sku: 'AC-0412', name: 'Stoneware mug set', quantity: 8, price: 73 },
  { sku: 'AC-0371', name: 'Cutlery set', quantity: 6, price: 75 },
  { sku: 'AC-0388', name: 'Linen apron', quantity: 3, price: 80 },
] as const;

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Format an amount in dollars, with a real minus sign. */
export function money(amount: number): string {
  return usd.format(amount).replace('-', '−');
}
