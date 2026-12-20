export const states = {
  paid: ['Paid', 'success', 'circle-check'],
  waiting: ['Awaiting payment', 'warning', 'alert-triangle'],
  shipped: ['Shipped', 'info', 'info'],
  refunded: ['Refunded', 'muted', 'arrow-right'],
  failed: ['Payment failed', 'destructive', 'circle-alert'],
} as const;

export interface Order {
  id: string;
  customer: string;
  email: string;
  channel: string;
  state: keyof typeof states;
  date: string;
  daysAgo: number;
  total: string;
}

export const orders: Order[] = [
  {
    id: 'SO-10482',
    customer: 'Maya Rossi',
    email: 'maya.rossi@alpenhaus.ch',
    channel: 'Online store',
    state: 'paid',
    date: 'Oct 27, 14:32',
    daysAgo: 0,
    total: '$1,284.00',
  },
  {
    id: 'SO-10481',
    customer: 'Jonas Weber',
    email: 'jonas@weber-co.de',
    channel: 'Wholesale',
    state: 'waiting',
    date: 'Oct 27, 11:05',
    daysAgo: 0,
    total: '$12,640.00',
  },
  {
    id: 'SO-10480',
    customer: 'Aiko Tanaka',
    email: 'aiko.tanaka@kumo.jp',
    channel: 'Marketplace',
    state: 'shipped',
    date: 'Oct 26, 18:47',
    daysAgo: 1,
    total: '$342.50',
  },
  {
    id: 'SO-10479',
    customer: 'Lucas Martin',
    email: 'l.martin@atelier-nord.fr',
    channel: 'POS · Geneva',
    state: 'paid',
    date: 'Oct 26, 16:20',
    daysAgo: 1,
    total: '$89.90',
  },
  {
    id: 'SO-10478',
    customer: 'Priya Shah',
    email: 'priya@shahdesign.co.uk',
    channel: 'Online store',
    state: 'refunded',
    date: 'Oct 26, 09:12',
    daysAgo: 1,
    total: '−$210.00',
  },
  {
    id: 'SO-10477',
    customer: 'Elena García',
    email: 'elena.garcia@lumen.es',
    channel: 'Online store',
    state: 'failed',
    date: 'Oct 25, 22:41',
    daysAgo: 2,
    total: '$56.00',
  },
  {
    id: 'SO-10476',
    customer: 'Jonas Weber',
    email: 'jonas@weber-co.de',
    channel: 'Wholesale',
    state: 'waiting',
    date: 'Oct 24, 10:31',
    daysAgo: 3,
    total: '$980.00',
  },
  {
    id: 'SO-10475',
    customer: 'Lucas Martin',
    email: 'l.martin@atelier-nord.fr',
    channel: 'Online store',
    state: 'shipped',
    date: 'Oct 21, 08:42',
    daysAgo: 6,
    total: '$170.00',
  },
  {
    id: 'SO-10474',
    customer: 'Maya Rossi',
    email: 'maya.rossi@alpenhaus.ch',
    channel: 'Wholesale',
    state: 'waiting',
    date: 'Oct 12, 13:52',
    daysAgo: 15,
    total: '$462.00',
  },
];

export const tabs = [
  { value: 'all', label: 'All', count: '3,182' },
  { value: 'unfulfilled', label: 'Unfulfilled', count: '214' },
  { value: 'fulfilled', label: 'Fulfilled', count: '2,881' },
  { value: 'refunded', label: 'Refunded', count: '87' },
];

export function fulfillment(state: Order['state']) {
  return state === 'refunded' ? 'refunded' : state === 'shipped' ? 'fulfilled' : 'unfulfilled';
}

export const activity = [
  ['Maya Rossi', 'Refunded SO-10478 · $210.00', '12m'],
  ['Jonas Weber', 'Asked for an invoice copy', '48m'],
  ['Shipping bot', 'SO-10480 shipped via UPS', '2h'],
  ['Lucas Martin', 'Paid SO-10479 at POS · Geneva', '3h'],
  ['Elena García', 'Tried to pay for SO-10477', '1d'],
  ['Shipping bot', 'SO-10475 shipped via UPS', '6d'],
];
