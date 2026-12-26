import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { CHART_QUESTIONS, CHART_SETTINGS, firstKnown } from '../../src/domain/questions.ts';
import { ENGLISH, fill } from '../../src/domain/messages.ts';
import type { ChartContent } from '../../src/domain/content.ts';
import { Cohort } from '../../src/questions/cohort.tsx';
import { Compare } from '../../src/questions/compare.tsx';
import { Days } from '../../src/questions/days.tsx';
import { Funnel } from '../../src/questions/funnel.tsx';
import { Goal } from '../../src/questions/goal.tsx';
import { Hours } from '../../src/questions/hours.tsx';
import { OverTime } from '../../src/questions/over-time.tsx';
import { Ranking } from '../../src/questions/ranking.tsx';
import { Rows } from '../../src/questions/rows.tsx';
import { Share } from '../../src/questions/share.tsx';
import { Spread } from '../../src/questions/spread.tsx';
import { ChartProvider, ChartScope } from '../../src/runtime/chart-provider.tsx';
import { mergeSettings } from '../../src/runtime/settings.ts';
import { SETTINGS } from '../browser/settings.ts';
import { count, html, SENT } from './fixtures.tsx';

const PARTS = {
  title: 'Plans',
  data: [{ plan: 'Team', seats: 7 }, { plan: 'Free', seats: 3 }],
  name: 'plan',
  value: 'seats',
} as const;
const formOf = (page: string) => /data-form="(\w+)"/.exec(page)?.[1];
const sharedOf = (page: string) =>
  JSON.parse(/<script type="application\/json"[^>]*>(.*?)<\/script>/.exec(page)?.[1] ?? 'null');

Deno.test('the own value of a chart comes first, then the scope, then the app, then the default', () => {
  const chart = <OverTime {...SENT} />;
  const app = { forms: { time: 'bars' } } as const;
  assertEquals(formOf(html(chart)), 'area');
  assertEquals(formOf(html(<ChartProvider settings={app}>{chart}</ChartProvider>)), 'bars');
  const scope = <ChartScope settings={{ forms: { time: 'slim' } }}>{chart}</ChartScope>;
  assertEquals(formOf(html(<ChartProvider settings={app}>{scope}</ChartProvider>)), 'slim');
  const own = <OverTime {...SENT} form='line' />;
  assertEquals(
    formOf(html(
      <ChartProvider settings={app}>
        <ChartScope settings={{ forms: { time: 'slim' } }}>{own}</ChartScope>
      </ChartProvider>,
    )),
    'line',
  );
});

Deno.test('a theme chooses over the form that suits the data, and the chart over both', () => {
  const settings = { forms: { time: 'bars', share: 'waffle' } } as const;
  const themed = (chart: ChartContent) =>
    formOf(html(<ChartProvider settings={settings}>{chart}</ChartProvider>));
  assertEquals(formOf(html(<OverTime {...SENT} suggest='slim' />)), 'slim');
  assertEquals(themed(<OverTime {...SENT} suggest='slim' />), 'bars');
  assertEquals(themed(<OverTime {...SENT} suggest='slim' form='line' />), 'line');
  assertEquals(themed(<Share {...PARTS} suggest='bubbles' />), 'waffle');
  assertEquals(formOf(html(<Share {...PARTS} suggest='bubbles' />)), 'bubbles');
});

Deno.test('the form that suits the data steps in when the form of the theme lacks its data', () => {
  const settings = { forms: { time: 'pair', ranking: 'trends', goal: 'pace' } } as const;
  const themed = (chart: ChartContent) =>
    formOf(html(<ChartProvider settings={settings}>{chart}</ChartProvider>));
  const history = () => [1, 2, 3];
  const against = { y: 'declined', label: 'Declined' } as const;
  const goal = { title: 'Goal', value: 4, goal: 5 } as const;
  assertEquals(themed(<Ranking {...PARTS} history={history} suggest='rings' />), 'trends');
  assertEquals(themed(<Ranking {...PARTS} suggest='rings' />), 'rings');
  assertEquals(themed(<OverTime {...SENT} suggest='line' />), 'pair');
  assertEquals(themed(<OverTime {...SENT} against={against} suggest='line' />), 'line');
  assertEquals(themed(<Goal {...goal} suggest='dial' />), 'dial');
  // Without a form that suits the data, or when it lacks data too, the chart has a simple one.
  assertEquals(themed(<Ranking {...PARTS} />), 'bars');
  assert(!html(<Ranking {...PARTS} form='trends' />).includes('Before'));
  assertEquals(themed(<Ranking {...PARTS} suggest='range' />), 'bars');
  assertEquals(themed(<OverTime {...SENT} against={against} />), 'area');
  assertEquals(themed(<Goal {...goal} />), 'arc');
  // An unknown name, such as one from a newer version, falls through like in every other chart.
  assertEquals(themed(<Ranking {...PARTS} form={'later' as 'bars'} suggest='rings' />), 'rings');
  // The own form of a chart does not give way to the one of the theme or of the data.
  assertEquals(themed(<Ranking {...PARTS} form='table' suggest='rings' />), 'bars');
});

Deno.test('each question takes the form that suits the data', () => {
  const rows = { title: 'Teams', data: [{ team: 'Support', members: 42, before: 35 }] } as const;
  const named = { ...rows, name: 'team', value: 'members' } as const;
  const cells = {
    title: 'Weeks',
    data: [{ start: 'May', week: '1', members: 42 }],
    row: 'start',
    column: 'week',
    value: 'members',
  } as const;
  const charts: [ChartContent, string][] = [
    [<Ranking key='1' {...named} suggest='rings' />, 'rings'],
    [<Funnel key='2' {...named} suggest='center' />, 'center'],
    [<Compare key='3' {...named} before='before' suggest='bars' />, 'bars'],
    [<Goal key='4' title='Goal' value={4} goal={5} suggest='dial' />, 'dial'],
    [<Hours key='5' {...cells} suggest='dots' />, 'dots'],
    [<Cohort key='6' {...cells} suggest='bars' />, 'bars'],
    [
      <Days key='7' {...rows} day={() => SENT.data[0].day} value='members' suggest='strip' />,
      'strip',
    ],
    [
      <Rows key='8' {...named} parts={[{ value: 'members', label: 'Members' }]} suggest='steps' />,
      'steps',
    ],
    [
      <Spread
        key='9'
        title='Ages'
        label='People'
        data={[{ from: 0, to: 9, count: 3 }]}
        suggest='dots'
      />,
      'dots',
    ],
  ];
  for (const [chart, form] of charts) assertEquals(formOf(html(chart)), form);
});

Deno.test('a scope keeps what it does not change', () => {
  const merged = mergeSettings(
    {
      settings: { marks: 'ticks', forms: { time: 'bars', spread: 'dots' } },
      locale: 'de-CH',
      timeZone: 'Europe/Zurich',
      messages: { empty: 'Leer', loading: 'Lädt' },
    },
    { settings: { curve: 'step', forms: { time: 'line' } }, messages: { empty: 'Nichts' } },
  );
  assertEquals(merged, {
    settings: { marks: 'ticks', curve: 'step', forms: { time: 'line', spread: 'dots' } },
    locale: 'de-CH',
    timeZone: 'Europe/Zurich',
    messages: { empty: 'Nichts', loading: 'Lädt' },
  });
});

Deno.test('the provider writes its settings once, and a scope writes none', () => {
  const page = html(
    <ChartProvider
      settings={{ marks: 'hatch', curve: 'step', highlight: 'peak', forms: { time: 'bars' } }}
      locale='de-CH'
      timeZone='Europe/Zurich'
    >
      <ChartScope settings={{ marks: 'soft' }}>
        <OverTime {...SENT} />
      </ChartScope>
    </ChartProvider>,
  );
  assertEquals(count(page, '<script'), 1);
  // The stylesheets read the marks from an attribute, so the script does not need them.
  assertEquals(sharedOf(page), {
    settings: { forms: { time: 'bars' }, curve: 'step', highlight: 'peak' },
    locale: 'de-CH',
    timeZone: 'Europe/Zurich',
  });
  assertStringIncludes(page, 'data-chart-marks="hatch"');
  assertStringIncludes(page, 'data-chart-marks="soft"');
});

Deno.test('a text of the app cannot close the element with the settings', () => {
  const text = '</script><img src=x>';
  const page = html(<ChartProvider messages={{ empty: text }} />);
  assert(!page.includes('<img'));
  assertEquals(sharedOf(page).messages.empty, text);
});

Deno.test('the language, the time zone and the texts of the app reach a chart', () => {
  const page = html(
    <ChartProvider locale='de-CH' timeZone='Asia/Tokyo' messages={{ table: 'Werte als Tabelle' }}>
      <OverTime {...SENT} data={[{ ...SENT.data[0], day: new Date('2026-05-12T22:00Z') }]} />
    </ChartProvider>,
  );
  assertStringIncludes(page, 'Werte als Tabelle');
  // In Tokyo, the next day has already started.
  assertStringIncludes(page, '13. Mai');
});

Deno.test('every value of every setting is in use by the pages of the browser tests', () => {
  const themes = Object.values(SETTINGS);
  for (const [name, values] of Object.entries(CHART_SETTINGS)) {
    const used = new Set(
      themes.map((theme) => (theme as Record<string, unknown>)[name] ?? values[0]),
    );
    for (const value of values) assert(used.has(value), `${name}: ${value}`);
  }
});

Deno.test('an unknown setting gives way to the next known one', () => {
  assertEquals(firstKnown(CHART_QUESTIONS.time, 'unknown', 'bars'), 'bars');
  assertEquals(firstKnown(CHART_QUESTIONS.time, undefined, 'unknown'), 'area');
});

Deno.test('a text keeps a placeholder that has no value', () => {
  assertEquals(fill(ENGLISH.changeSince, { date: 'May 12' }), 'Change since May 12');
  assertEquals(fill('{from} to {to}', { from: '1' }), '1 to {to}');
  // Every object has these names, and none of them is a value of the text.
  const names = '{constructor} {toString} {__proto__} {hasOwnProperty}';
  assertEquals(fill(names, {}), names);
});
