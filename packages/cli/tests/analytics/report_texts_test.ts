/** The words and numbers of a report. */
import { assertEquals } from '@std/assert';
import { renderAnalytics } from './rendered-analytics.ts';

interface Texts {
  overviewFigures(report: unknown, locale: string): Record<string, string | undefined>[];
  overviewLists(
    report: unknown,
    locale: string,
  ): { title: string; rows: Record<string, string>[]; none: string }[];
}

const NOTHING = { value: null, before: null };
const EMPTY = {
  days: 30,
  dailyVisitors: { value: 0, before: 0 },
  visits: { value: 0, before: 0 },
  pageViews: { value: 0, before: 0 },
  bounceRate: NOTHING,
  averageVisitSeconds: NOTHING,
  pages: [],
  sources: [],
  entryPages: [],
  countries: [],
  devices: [],
  browsers: [],
};

Deno.test('the report says what changed, and what a zero means', async () => {
  await using analytics = await renderAnalytics();
  const { overviewFigures, overviewLists } = await analytics.load<Texts>(
    'apps/web/lib/report-texts.ts',
  );
  const figures = (report: Record<string, unknown>) =>
    overviewFigures({ ...EMPTY, ...report }, 'en').map(({ value, change, detail, deltaTone }) =>
      [value, change, detail, deltaTone].filter(Boolean).join(' | ')
    );

  assertEquals(
    figures({
      dailyVisitors: { value: 1186, before: 1048 },
      pageViews: { value: 12, before: 0 },
      bounceRate: { value: 0.42, before: 0.429 },
      averageVisitSeconds: { value: 101, before: 97 },
    }),
    [
      '1,186 | +13.2% | from 1,048',
      '12 | None in the 30 days before',
      '42% | -0.9 points | from 42.9% | success',
      '1m 41s | +4.1% | from 1m 37s',
    ],
  );
  // Visits of one page have no length. That is a result, and no day without visits.
  const short = { averageVisitSeconds: { value: 60, before: 0 } };
  assertEquals(figures(short)[3], '1m 0s | from 0s');
  assertEquals(figures({ ...short, days: 1 })[0], '0 | None yesterday');
  assertEquals(figures({})[3], 'None | No visits in this period');

  const lists = overviewLists({
    ...EMPTY,
    visits: { value: 8, before: 4 },
    pageViews: { value: 10, before: 0 },
    pages: [{ path: '/pricing', pageViews: 5, pageViewsBefore: 4 }],
    sources: [
      { source: null, visits: 4, visitsBefore: 4 },
      { source: 'direct', visits: 2, visitsBefore: 0 },
    ],
    countries: [
      { country: 'CH', visits: 6, visitsBefore: 8 },
      { country: null, visits: 2, visitsBefore: 1 },
    ],
    devices: [{ device: 'mobile', visits: 8, visitsBefore: 4 }],
  }, 'en');
  const rows = (title: string) =>
    lists.find((list) => list.title === title)!.rows.map(({ id, name, value, share, change }) =>
      [id, name, value, share, change].join(' | ')
    );
  assertEquals(rows('Pages'), ['/pricing | /pricing | 5 | 50% | +25%']);
  assertEquals(rows('Sources'), [' | Direct | 4 | 50% | 0%', 'direct | direct | 2 | 25% | New']);
  assertEquals(rows('Countries'), [
    'CH | Switzerland | 6 | 75% | -25%',
    ' | Unknown | 2 | 25% | +100%',
  ]);
  assertEquals(rows('Devices'), ['mobile | Phone | 8 | 100% | +100%']);
  assertEquals(rows('Browsers'), []);
});
