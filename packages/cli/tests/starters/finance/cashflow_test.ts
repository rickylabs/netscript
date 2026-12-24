import { assertEquals } from '@std/assert';
import { renderFinance } from './rendered-finance.ts';

interface Link {
  readonly from: string;
  readonly to: string;
  readonly value: number;
}
interface Amount {
  readonly name: string | null;
  readonly amountCents: number;
}
interface Cashflow {
  cashflowWaves(
    series: readonly { bucket: string; collectedCents: number; paidOutCents: number }[],
    end: string,
  ): readonly { from: Date; to: Date; collected: number; paidOut: number }[];
  moneyLinks(
    flow: { byCustomer: readonly Amount[]; byCategory: readonly Amount[] },
    short?: boolean,
  ): { links: readonly Link[]; places: readonly { name: string; category?: string | null }[] };
  paymentSteps(
    daysToPay: readonly { days: number; invoices: number }[],
  ): readonly { from: number; to: number; count: number }[];
}

const load = async () => {
  const finance = await renderFinance();
  return { finance, cashflow: await finance.load<Cashflow>('apps/portal/lib/cashflow.ts') };
};

/** Money that arrives at a place and leaves it again. */
const sums = (links: readonly Link[], name: string) => [
  links.filter(({ to }) => to === name).reduce((sum, { value }) => sum + value, 0),
  links.filter(({ from }) => from === name).reduce((sum, { value }) => sum + value, 0),
];

Deno.test('the money flow leads from the customers to the balance and the categories', async () => {
  const { finance, cashflow } = await load();
  await using _finance = finance;
  const flow = {
    byCustomer: [{ name: 'Harbor Studio', amountCents: 50_000 }, {
      name: null,
      amountCents: 10_000,
    }],
    byCategory: [{ name: 'Office', amountCents: 20_000 }],
  };
  const { links, places } = cashflow.moneyLinks(flow);
  assertEquals(links, [
    { from: 'Harbor Studio', to: 'Collected', value: 500 },
    { from: 'Other customers', to: 'Collected', value: 100 },
    { from: 'Collected', to: 'Left over', value: 400 },
    { from: 'Collected', to: 'Paid out', value: 200 },
    { from: 'Paid out', to: 'Office', value: 200 },
  ]);
  assertEquals(places.map(({ category }) => category), ['Office']);
  assertEquals(sums(links, 'Collected'), [600, 600]);
  assertEquals(cashflow.moneyLinks(flow, true).links.slice(2), [
    { from: 'Collected', to: 'Left over', value: 400 },
    { from: 'Collected', to: 'Office', value: 200 },
  ]);
  assertEquals(cashflow.moneyLinks({ byCustomer: [], byCategory: [] }).links, []);
});

Deno.test('the amounts of the money flow are whole and add up', async () => {
  const { finance, cashflow } = await load();
  await using _finance = finance;
  const { links } = cashflow.moneyLinks({
    byCustomer: [{ name: 'Harbor Studio', amountCents: 5_970_000 }],
    byCategory: [{ name: 'Office', amountCents: 873_650 }, { name: 'Travel', amountCents: 63_350 }],
  });
  assertEquals(links.map(({ to, value }) => [to, value]), [
    ['Collected', 59_700],
    ['Left over', 50_330],
    ['Paid out', 9_370],
    ['Office', 8_737],
    ['Travel', 633],
  ]);
  // Twenty cents more go out than come in, so the chart does not show a rest.
  const even = cashflow.moneyLinks({
    byCustomer: [{ name: 'A', amountCents: 5_060 }, { name: 'B', amountCents: 5_060 }],
    byCategory: [{ name: 'Office', amountCents: 10_140 }],
  });
  assertEquals(even.links.map(({ to, value }) => [to, value]), [
    ['Collected', 51],
    ['Collected', 50],
    ['Paid out', 101],
    ['Office', 101],
  ]);
});

Deno.test('the balance of earlier days pays what the customers did not cover', async () => {
  const { finance, cashflow } = await load();
  await using _finance = finance;
  const { links, places } = cashflow.moneyLinks({
    byCustomer: [{ name: 'Travel', amountCents: 10_000 }],
    byCategory: [{ name: 'Travel', amountCents: 25_000 }, { name: null, amountCents: 5_000 }],
  });
  assertEquals(sums(links, 'Paid out'), [300, 300]);
  assertEquals(links.find(({ from }) => from === 'Earlier balance')?.value, 200);
  // A customer called like a category stays another place, so the flow has no circle.
  assertEquals([places[0].name, places[0].category], ['Travel\u00a0', 'Travel']);
});

/** Steps of the report: a day each up to 30 days, longer ones for a longer period. */
const steps = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    bucket: new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
    collectedCents: 100 * index,
    paidOutCents: 100,
  }));

Deno.test('neighboring steps join in waves without losing an amount', async () => {
  const { finance, cashflow } = await load();
  await using _finance = finance;
  const waves = cashflow.cashflowWaves(steps(30), '2026-11-30T12:00:00.000Z');
  assertEquals(waves.length, 15);
  assertEquals(waves.reduce((sum, { collected }) => sum + collected, 0), 435);
  assertEquals(waves.reduce((sum, { paidOut }) => sum + paidOut, 0), -30);
  assertEquals(waves[0].to.toISOString().slice(0, 10), '2026-11-02');
  assertEquals(waves[14].to.toISOString().slice(0, 10), '2026-11-30');
  assertEquals(cashflow.cashflowWaves([], '2026-11-30'), []);
});

Deno.test('every wave covers the same number of steps', async () => {
  const { finance, cashflow } = await load();
  await using _finance = finance;
  // A shorter last wave would look like a sudden loss.
  for (const count of [1, 7, 15, 17, 26, 29, 30]) {
    const waves = cashflow.cashflowWaves(steps(count), '2026-11-30');
    const each = new Set(waves.map(({ paidOut }) => paidOut));
    assertEquals([count, each.size, count % waves.length], [count, 1, 0]);
  }
});

Deno.test('every paid invoice has its place in one step of days', async () => {
  const { finance, cashflow } = await load();
  await using _finance = finance;
  const short = cashflow.paymentSteps([{ days: 0, invoices: 2 }, { days: 5, invoices: 3 }]);
  assertEquals(short.slice(0, 2), [{ from: 0, to: 5, count: 2 }, { from: 5, to: 10, count: 3 }]);
  assertEquals(short.at(-1), { from: 30, to: 35, count: 0 });
  const long = cashflow.paymentSteps([{ days: 59, invoices: 1 }, { days: 400, invoices: 4 }]);
  assertEquals(long.at(-1), { from: 60, to: Infinity, count: 4 });
  assertEquals(long.reduce((sum, { count }) => sum + count, 0), 5);
});
