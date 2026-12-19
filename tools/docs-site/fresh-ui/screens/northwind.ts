import type { IconName } from '@netscript/fresh-ui/primitives';

/**
 * Invented content of one shop, Northwind, for all preview screens. Every screen takes its data as
 * properties, so an app can give the same layout its own rows. The numbers agree with each other:
 * the weeks, the categories and the average order all come from the same revenue.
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
export interface NorthwindOrder {
  readonly id: string;
  readonly customer: string;
  readonly city: string;
  readonly date: string;
  readonly status: OrderStatus;
  readonly total: number;
}

const order = (
  id: string,
  customer: string,
  city: string,
  date: string,
  status: OrderStatus,
  total: number,
): NorthwindOrder => ({ id, customer, city, date, status, total });

export const ORDERS: readonly NorthwindOrder[] = [
  order('SO-10482', 'Maya Rossi', 'Geneva', '4 Dec, 14:32', 'paid', 1284),
  order('SO-10481', 'Jonas Weber', 'Zürich', '4 Dec, 11:05', 'awaiting', 12640),
  order('SO-10480', 'Aiko Tanaka', 'Basel', '3 Dec, 18:47', 'shipped', 342.5),
  order('SO-10479', 'Lucas Martin', 'Lyon', '3 Dec, 16:20', 'paid', 89.9),
  order('SO-10478', 'Priya Shah', 'London', '3 Dec, 09:12', 'refunded', -210),
  order('SO-10477', 'Elena García', 'Madrid', '2 Dec, 22:41', 'failed', 56),
  order('SO-10476', 'Noah Baumann', 'Bern', '2 Dec, 17:08', 'paid', 148),
];

/** One figure of the overview. A higher refund rate is bad, so each figure names its tone. */
export interface NorthwindFigure {
  readonly label: string;
  readonly value: string;
  readonly change: string;
  readonly tone: 'success' | 'destructive';
  readonly detail: string;
  readonly icon: IconName;
}

export const FIGURES: readonly NorthwindFigure[] = [
  {
    label: 'Revenue',
    value: '$284,920',
    change: '+8.2%',
    tone: 'success',
    detail: '$263,327 before',
    icon: 'wallet',
  },
  {
    label: 'Orders',
    value: '3,182',
    change: '+4.1%',
    tone: 'success',
    detail: '3,057 before',
    icon: 'cart',
  },
  {
    label: 'Average order',
    value: '$89.54',
    change: '+3.9%',
    tone: 'success',
    detail: '$86.14 before',
    icon: 'receipt',
  },
  {
    label: 'Refund rate',
    value: '1.8%',
    change: '+0.2 pts',
    tone: 'destructive',
    detail: '57 orders',
    icon: 'undo',
  },
];

/** Revenue of each week, in dollars. The last week has two days. */
export const WEEKS = [
  { label: '5–11 Nov', value: 59754, tone: 'primary' },
  { label: '12–18 Nov', value: 62103, tone: 'primary' },
  { label: '19–25 Nov', value: 63766, tone: 'primary' },
  { label: '26 Nov–2 Dec', value: 79376, tone: 'primary' },
  { label: '3–4 Dec', value: 19921, tone: 'primary' },
] as const;

/** Revenue of each category, in dollars. */
export const CATEGORIES = [
  { label: 'Kitchen', value: 128214, tone: 'primary' },
  { label: 'Tableware', value: 76928, tone: 'primary' },
  { label: 'Textiles', value: 51286, tone: 'primary' },
  { label: 'Home', value: 28492, tone: 'primary' },
] as const;

/** Something a person has to look at, with the place where it can be solved. */
export interface NorthwindTask {
  readonly title: string;
  readonly detail: string;
  readonly icon: IconName;
  readonly tone: 'warning' | 'destructive' | 'info' | 'muted';
  readonly screen: string;
}

export const TASKS: readonly NorthwindTask[] = [
  {
    title: '3 payments overdue',
    detail: '$18,240.00, oldest from 18 Nov',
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
    screen: 'components#products',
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
export interface NorthwindProduct {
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
  status: NorthwindProduct['status'],
  stock: number,
  price: number,
  sold: number,
): NorthwindProduct => ({ sku, name, icon, status, stock, price, sold });

/** In the order of revenue, so the first rows are the best sellers. */
export const PRODUCTS: readonly NorthwindProduct[] = [
  product('NW-0412', 'Stoneware mug set', 'mug', 'active', 48, 73, 524),
  product('NW-0388', 'Linen apron', 'shirt', 'low', 4, 80, 371),
  product('NW-0371', 'Oak tray', 'tray', 'active', 31, 75, 282),
  product('NW-0365', 'Enamel teapot', 'pot', 'coming', 12, 94, 141),
  product('NW-0340', 'Wool throw', 'layers', 'draft', 56, 118, 0),
  product('NW-0322', 'Brass candlestick', 'flame', 'out', 0, 62, 96),
];

/** Line items of the order on the detail screen, SO-10482. */
export const ORDER_LINES = [
  { sku: 'NW-0412', name: 'Stoneware mug set', quantity: 8, price: 73 },
  { sku: 'NW-0371', name: 'Oak tray', quantity: 6, price: 75 },
  { sku: 'NW-0388', name: 'Linen apron', quantity: 3, price: 80 },
] as const;

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Format an amount in dollars. A refund has a minus sign. */
export function money(amount: number): string {
  return usd.format(amount).replace('-', '−');
}
