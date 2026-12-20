import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { CHART_QUESTIONS, CHART_SETTINGS, firstKnown } from '../../src/domain/questions.ts';
import { ENGLISH, fill } from '../../src/domain/messages.ts';
import { OverTime } from '../../src/questions/over-time.tsx';
import { ChartProvider, ChartScope } from '../../src/runtime/chart-provider.tsx';
import { mergeSettings } from '../../src/runtime/settings.ts';
import { SETTINGS } from '../browser/settings.ts';
import { count, html, SENT } from './fixtures.tsx';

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
