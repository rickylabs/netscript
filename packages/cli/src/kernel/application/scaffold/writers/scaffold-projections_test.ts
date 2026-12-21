import { assert, assertAlmostEquals, assertEquals, assertThrows } from '@std/assert';
import { renderTemplate } from '../../../adapters/scaffold/template-adapter.ts';
import { readTemplateAssetSync } from '../../../adapters/templates/template-asset.ts';
import { TEMPLATE_KEYS } from '../../../assets/manifest.ts';

const moduleUrl = (source: string) => `data:application/typescript,${encodeURIComponent(source)}`;
const contractUrl = moduleUrl(readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldContract));
const projectionUrl = moduleUrl(
  readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldProjections).replace(
    "'./scaffold-contract.ts'",
    JSON.stringify(contractUrl),
  ),
);
const { projectScaffoldOverview: project, scaffoldMetric, scaffoldWeeklyCounts } = await import(
  projectionUrl
);
const now = new Date('2026-11-01T23:59:00Z');

function row(id: number, createdAt: string, status = 'active') {
  return { id: String(id), name: 'Record ' + id, status, createdAt, fields: [] };
}

Deno.test('overview compares adjacent UTC periods, counts and active percentages', () => {
  const rows = [
    row(1, '2026-10-03T00:00:00Z'),
    row(2, '2026-11-01T23:59:59Z', 'archived'),
    row(3, '2026-09-03T00:00:00Z'),
    row(4, '2026-10-02T23:59:59Z'),
    row(5, '2026-09-02T23:59:59Z'),
    row(6, '2026-11-02T00:00:00Z'),
    row(7, '2026-10-09T10:00:00Z'),
  ];
  const result = project({ state: 'ready', rows, total: rows.length, message: 'live' }, {
    now,
    latestLimit: 2,
  });
  assertEquals(result.periods, {
    current: { from: '2026-10-03T00:00:00.000Z', to: '2026-11-02T00:00:00.000Z' },
    previous: { from: '2026-09-03T00:00:00.000Z', to: '2026-10-03T00:00:00.000Z' },
  });
  assertEquals(result.totals.records, { current: 3, previous: 2, delta: 1, percentChange: 50 });
  assertAlmostEquals(result.totals.activeRate.current, 200 / 3);
  assertEquals(result.totals.activeRate.previous, 100);
  assertEquals(result.latest.map((item: { id: string }) => item.id), ['6', '2']);
  assertEquals(
    result.statusCounts.reduce((sum: number, item: { count: number }) => sum + item.count, 0),
    rows.length,
  );
});

Deno.test('daily series fills all sixty days and reports status counts', () => {
  const result = project({
    state: 'ready',
    message: 'live',
    rows: [
      row(1, '2026-11-01T02:00:00+02:00'),
      row(2, '2026-11-01T01:00:00Z', 'archived'),
    ],
  }, { now });
  assertEquals(result.daily.length, 60);
  assertEquals(result.daily[0], {
    date: '2026-09-03',
    count: 0,
  });
  assertEquals(result.daily[59], {
    date: '2026-11-01',
    count: 2,
  });
  assertEquals(result.statusCounts, [
    { status: 'active', count: 1 },
    { status: 'archived', count: 1 },
  ]);
});

Deno.test('delta semantics handle growth, decline, zero baseline and negative previous values', () => {
  assertEquals(scaffoldMetric(120, 100), {
    current: 120,
    previous: 100,
    delta: 20,
    percentChange: 20,
  });
  assertEquals(scaffoldMetric(75, 100).percentChange, -25);
  assertEquals(scaffoldMetric(0, 0).percentChange, 0);
  assertEquals(scaffoldMetric(10, 0).percentChange, null);
  assertEquals(scaffoldMetric(-50, -100).percentChange, 50);
  assertEquals(scaffoldMetric(-150, -100).percentChange, -50);
});

Deno.test('projections preserve absent, empty, unauthorized and unavailable without inventing totals', () => {
  for (const state of ['absent', 'installed-unwired', 'unauthorized', 'unavailable']) {
    const result = project({
      state,
      rows: [],
      message: 'explanation',
      command: 'netscript service list',
    }, { now });
    assertEquals(result, { state, message: 'explanation', command: 'netscript service list' });
    assertEquals('totals' in result, false);
  }
  const empty = project({ state: 'empty', rows: [], total: 0, message: 'No rows' }, { now });
  assertEquals(empty.state, 'empty');
  assertEquals(empty.totals.records, scaffoldMetric(0, 0));
  assertEquals(empty.totals.activeRate.current, 0);
  assertEquals(empty.latest, []);
  assertEquals(empty.daily.length, 60);
  assert(empty.daily.every((bucket: { count: number }) => bucket.count === 0));
  assertThrows(
    () => project({ state: 'ready', rows: [], message: '' }, { now: new Date('invalid') }),
    RangeError,
  );
  assertThrows(
    () => project({ state: 'ready', rows: [], message: '' }, { now, latestLimit: -1 }),
    RangeError,
  );
});

Deno.test('overview latest sorting is deterministic, limited and does not mutate input', () => {
  const rows = [
    row(2, '2026-11-01T00:00:00Z'),
    row(1, '2026-11-01T00:00:00Z'),
    row(3, '2026-10-01T00:00:00Z'),
  ];
  const result = project({ state: 'ready', rows, message: '' }, { now, latestLimit: 1 });
  assertEquals(result.latest.map((item: { id: string }) => item.id), ['1']);
  assertEquals(rows.map((item) => item.id), ['2', '1', '3']);
  assertEquals(project({ state: 'ready', rows, message: '' }, { now, latestLimit: 0 }).latest, []);
});

Deno.test('complete overview follows pages, forwards credentials and rejects partial/inconsistent reads', async () => {
  const pagesUrl = moduleUrl(
    `let pages: unknown[] = []; export function setPages(next: unknown[]) { pages = next; } export const requests: Request[] = []; export async function loadScaffoldRecords(request: Request) { requests.push(request); return pages[Number(new URL(request.url).searchParams.get('page')) - 1]; }`,
  );
  const pages = await import(pagesUrl);
  const source = readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldOverview).replace(
    "'./scaffold-records.ts'",
    JSON.stringify(pagesUrl),
  ).replace("'./scaffold-projections.ts'", JSON.stringify(projectionUrl)).replace(
    "'./scaffold-contract.ts'",
    JSON.stringify(contractUrl),
  );
  const { loadScaffoldOverview } = await import(moduleUrl(source));
  const first = {
    state: 'ready',
    rows: [row(1, '2026-11-01T00:00:00Z')],
    total: 2,
    hasNext: true,
    message: 'live',
  };
  const last = { ...first, rows: [row(2, '2026-10-02T00:00:00Z')], hasNext: false };
  const request = new Request('https://app.example/?page=99&status=active', {
    headers: { cookie: 'session=proof', authorization: 'Bearer proof' },
  });
  pages.setPages([first, last]);
  assertEquals((await loadScaffoldOverview(request, { now })).totals.records, scaffoldMetric(1, 1));
  assertEquals(pages.requests.length, 2);
  assertEquals(new URL(pages.requests[0].url).search, '?page=1');
  assertEquals(pages.requests[0].headers.get('cookie'), 'session=proof');
  assertEquals(pages.requests[0].headers.get('authorization'), 'Bearer proof');
  for (
    const bad of [{ ...last, total: 3 }, { ...last, rows: first.rows }, { ...last, rows: [] }, {
      state: 'unauthorized',
      rows: [],
      message: 'Denied',
    }, { state: 'unavailable', rows: [], message: 'Failed' }]
  ) {
    pages.setPages([first, bad]);
    const result = await loadScaffoldOverview(request, { now });
    assert(['unauthorized', 'unavailable'].includes(result.state));
    assertEquals('totals' in result, false);
  }
  for (const state of ['absent', 'empty', 'unauthorized', 'unavailable']) {
    pages.setPages([{
      state,
      rows: [],
      total: state === 'empty' ? 0 : undefined,
      hasNext: false,
      message: state,
    }]);
    assertEquals((await loadScaffoldOverview(request, { now })).state, state);
  }
  pages.setPages(
    Array.from(
      { length: 101 },
      (_, index) => ({ ...first, rows: [row(index, '2026-11-01T00:00:00Z')], total: 101 }),
    ),
  );
  assertEquals((await loadScaffoldOverview(request, { now })).state, 'unavailable');
});

Deno.test('both storage adapters forward status, sort and pagination and project neutral fields', async () => {
  const contextUrl = moduleUrl(
    `let result: unknown; let query: unknown; export function setResult(value: unknown) { result = value; } export const queryValue = () => query; export const scaffoldServiceClient = async () => ({ client: { list: async (input: unknown) => { query = input; return result; } }, context: {} }); export const scaffoldReadFailure = () => ({ state: 'unavailable', rows: [], message: 'Unavailable' });`,
  );
  const context = await import(contextUrl);
  const item = row(27, '2026-11-01T00:00:00Z');
  for (
    const key of [TEMPLATE_KEYS.appScaffoldRecordsDatabase, TEMPLATE_KEYS.appScaffoldRecordsMemory]
  ) {
    const source = renderTemplate(readTemplateAssetSync(key), {
      serviceName: 'members',
      serviceQueryModule: 'fixture-query',
    })
      .replace(
        /^import .* from 'fixture-query';/m,
        "const contract = {}; const serviceName = 'members'; const routerName = 'members';",
      )
      .replace("'./scaffold-service-context.ts'", JSON.stringify(contextUrl)).replace(
        "'./scaffold-contract.ts'",
        JSON.stringify(contractUrl),
      );
    const module = await import(moduleUrl(source));
    context.setResult({
      data: [item],
      pagination: { total: 40, hasNext: false },
      items: [item],
      total: 40,
      hasMore: false,
    });
    const result = await module.loadScaffoldRecords(
      new Request('https://app.example/records?page=2&status=active&sortBy=name&sortOrder=asc'),
    );
    assertEquals(result.rows[0].id, '27');
    assertEquals(result.rows[0].name, 'Record 27');
    assertEquals(result.rows[0].status, 'active');
    const { scaffoldPageHref } = await import(contractUrl);
    const nextUrl = new URL(scaffoldPageHref('/records', result, 3), 'https://app.example');
    assertEquals(Object.fromEntries(nextUrl.searchParams), {
      page: '3',
      status: 'active',
      sortBy: 'name',
      sortOrder: 'asc',
    });
    assertEquals(result.rows[0].createdAt, '2026-11-01T00:00:00.000Z');
    assertEquals(context.queryValue(), {
      page: 2,
      sortBy: 'name',
      sortOrder: 'asc',
      status: 'active',
      limit: 25,
      ...(key === TEMPLATE_KEYS.appScaffoldRecordsMemory ? { offset: 25 } : {}),
    });
    context.setResult({
      data: [],
      pagination: { total: 0, hasNext: false },
      items: [],
      total: 0,
      hasMore: false,
    });
    const empty = await module.loadScaffoldRecords(
      new Request('https://app.example/records?status=active'),
    );
    assertEquals(empty.state, 'empty');
    assertEquals(empty.message, 'No records match your filters.');
  }
});

Deno.test('weekly chart preserves the complete current window and identifies the partial last group', () => {
  const overview = project({
    state: 'ready',
    message: '',
    rows: [row(1, '2026-10-03T12:45:00Z'), row(2, '2026-11-01T17:22:00Z')],
  }, { now });
  const weeks = scaffoldWeeklyCounts(overview.daily.slice(-30));
  assertEquals(weeks.length, 5);
  assertEquals(weeks[0], { days: 7, from: '2026-10-03', to: '2026-10-09', count: 1 });
  assertEquals(weeks[4], { days: 2, from: '2026-10-31', to: '2026-11-01', count: 1 });
  assertEquals(
    weeks.reduce((total: number, week: { count: number }) => total + week.count, 0),
    overview.totals.records.current,
  );
  assertEquals(scaffoldWeeklyCounts(overview.daily.slice(-28)).at(-1).days, 7);
  assertEquals(scaffoldWeeklyCounts(overview.daily.slice(-29)).at(-1).days, 1);
  assertEquals(scaffoldWeeklyCounts([]), []);
});
