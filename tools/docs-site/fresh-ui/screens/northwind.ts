/**
 * Invented Northwind fixture content shared by the builder preview screens. It matches the
 * customers, products and order references the scaffold showcase seeds.
 */

/** Order states and the badge tone the scaffold assigns to each. */
export const ORDER_STATUS = {
  paid: { label: 'Paid', variant: 'success' },
  shipped: { label: 'Shipped', variant: 'info' },
  awaiting: { label: 'Awaiting payment', variant: 'warning' },
  refunded: { label: 'Refunded', variant: 'muted' },
} as const;

export type OrderStatus = keyof typeof ORDER_STATUS;

/** One row of the orders table. */
export interface NorthwindOrder {
  readonly id: string;
  readonly customer: string;
  readonly company: string;
  readonly channel: string;
  readonly date: string;
  readonly status: OrderStatus;
  readonly total: number;
}

export const ORDERS: readonly NorthwindOrder[] = [
  {
    id: 'SO-10482',
    customer: 'Maya Rossi',
    company: 'Alpenhaus',
    channel: 'Online store',
    date: '4 Dec 2026',
    status: 'paid',
    total: 498,
  },
  {
    id: 'SO-10481',
    customer: 'Jonas Weber',
    company: 'Weber & Co.',
    channel: 'Wholesale',
    date: '4 Dec 2026',
    status: 'shipped',
    total: 1129,
  },
  {
    id: 'SO-10480',
    customer: 'Aiko Tanaka',
    company: 'Kumo',
    channel: 'Online store',
    date: '3 Dec 2026',
    status: 'awaiting',
    total: 268.5,
  },
  {
    id: 'SO-10479',
    customer: 'Lucas Martin',
    company: 'Atelier Nord',
    channel: 'Online store',
    date: '3 Dec 2026',
    status: 'paid',
    total: 612,
  },
  {
    id: 'SO-10478',
    customer: 'Priya Shah',
    company: 'Shah Design',
    channel: 'Wholesale',
    date: '2 Dec 2026',
    status: 'refunded',
    total: 129,
  },
  {
    id: 'SO-10477',
    customer: 'Maya Rossi',
    company: 'Alpenhaus',
    channel: 'Online store',
    date: '1 Dec 2026',
    status: 'shipped',
    total: 356,
  },
];

/** Line items of the order shown on the detail screen, SO-10482. */
export const ORDER_LINES = [
  { sku: 'NW-CHAIR-01', name: 'Form oak chair', quantity: 1, price: 249 },
  { sku: 'NW-LAMP-02', name: 'Arc desk lamp', quantity: 2, price: 89.5 },
  { sku: 'NW-VASE-06', name: 'Ridge ceramic vase', quantity: 1, price: 65 },
] as const;

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Format a USD amount the way the scaffold's money cells do. */
export function money(amount: number): string {
  return usd.format(amount);
}
