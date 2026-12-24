import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { CHART_QUESTIONS } from '../../src/domain/questions.ts';
import { OverTime } from '../../src/questions/over-time.tsx';
import { bin, Spread } from '../../src/questions/spread.tsx';
import { ChartProvider } from '../../src/runtime/chart-provider.tsx';
import { hours } from '../browser/data.ts';
import { count, handlersOf, html, SENT } from './fixtures.tsx';

const ANSWERS = { title: 'Time until an answer', label: 'Invitations', data: bin(hours, 4, 48) };

Deno.test('OverTime draws every form with a title, axes and a table', async (t) => {
  for (const form of CHART_QUESTIONS.time) {
    await t.step(form, () => {
      const page = html(<OverTime {...SENT} form={form} />);
      assertStringIncludes(page, `data-form="${form}"`);
      assertStringIncludes(page, 'Invitations');
      assertStringIncludes(page, 'Goal 40');
      assertEquals(count(page, '<figure'), 1);
      // The table has the visible rows, and `brush` starts with the later half of them. The
      // weeks have five sums.
      assertEquals(count(page, '<tr'), form === 'brush' ? 17 : form === 'weeks' ? 37 : 32);
      assert(!/NaN|undefined|Infinity|\[object/.test(page), form);
    });
  }
});

Deno.test('Spread draws every form with its middle', async (t) => {
  for (const form of CHART_QUESTIONS.spread) {
    await t.step(form, () => {
      const page = html(<Spread {...ANSWERS} form={form} />);
      assertStringIncludes(page, `data-form="${form}"`);
      assertStringIncludes(page, 'Median');
      assertStringIncludes(page, '<bdi>median</bdi>');
      assert(!/NaN|undefined|Infinity|\[object/.test(page), form);
    });
  }
});

Deno.test('the marked value is a dot on a line and on a stem, and a bar needs none', () => {
  const dots = (form: 'line' | 'slim' | 'bars') =>
    html(<OverTime {...SENT} form={form} />).match(/data-part="dot" data-tone="\w+"/g) ?? [];
  assertEquals(dots('line').length, 2);
  assertEquals(dots('slim'), [
    'data-part="dot" data-tone="quiet"',
    'data-part="dot" data-tone="1"',
  ]);
  assertEquals(dots('bars'), []);
});

Deno.test('an unknown form and a form without its data fall back', () => {
  const form = (props: object) =>
    /data-form="(\w+)"/.exec(html(<OverTime {...SENT} {...props} />))?.[1];
  assertEquals(form({ form: 'unknown' }), 'area');
  assertEquals(form({ form: 'stack', parts: [] }), 'bars');
  assertEquals(form({ form: 'weeks', groups: undefined }), 'bars');
  assertEquals(form({ form: 'level', goal: undefined }), 'bars');
  assertEquals(form({ form: 'limit', goal: undefined }), 'area');
  assertEquals(form({ form: 'diff', before: undefined }), 'area');
});

Deno.test('a measure in the other direction is drawn like the first one', async (t) => {
  const data = SENT.data.map((row) => ({ ...row, declined: -row.declined }));
  const against = { y: 'declined', label: 'Left', tone: 3 } as const;
  const other: Partial<Record<typeof CHART_QUESTIONS.time[number], string>> = {
    pair: 'area',
    diff: 'area',
    limit: 'area',
    stack: 'bars',
    weeks: 'bars',
    level: 'bars',
  };
  for (const form of CHART_QUESTIONS.time) {
    await t.step(form, () => {
      const page = html(<OverTime {...SENT} data={data} against={against} form={form} />);
      assertStringIncludes(page, `data-form="${other[form] ?? form}"`);
      const series = page.match(/data-part="series"[^>]*/g) ?? [];
      const [first, second] = ['1', '3'].map((tone) =>
        series.filter((part) => part.includes(`data-tone="${tone}"`))
      );
      assert(first.length > 0, form);
      assertEquals(second.length, first.length, form);
      assertStringIncludes(page, 'Left');
      assert(!/NaN|undefined|Infinity|\[object/.test(page), form);
    });
  }
});

Deno.test('only the first measure has a strong bar', () => {
  const settings = { highlight: 'peak', forms: { time: 'bars' } } as const;
  const chart = (
    <OverTime
      {...SENT}
      before={undefined}
      against={{ y: 'declined', label: 'Left' }}
    />
  );
  const page = html(<ChartProvider settings={settings}>{chart}</ChartProvider>);
  const quiet = page.split('data-part="series"').slice(1).map((part) => count(part, 'data-dim'));
  assertEquals(quiet.length, 2);
  assert(quiet[0] < quiet[1], quiet.join(' and '));
});

Deno.test('the server sends no event handler, so a chart works outside an island', () => {
  for (const form of CHART_QUESTIONS.time) {
    assertEquals(handlersOf(<OverTime {...SENT} form={form} live={60_000} />), [], form);
  }
  for (const form of CHART_QUESTIONS.spread) {
    assertEquals(handlersOf(<Spread {...ANSWERS} form={form} />), [], form);
  }
});

Deno.test('the server sends no control that needs a script', () => {
  const page = html(<OverTime {...SENT} form='brush' live={86_400_000 * 7} />);
  for (const part of ['<button', '<input', 'role="slider"', 'type="range"']) {
    assert(!page.includes(part), part);
  }
});

Deno.test('a chart without data says so in place of its axes', async (t) => {
  const texts = {
    loading: 'Loading',
    empty: 'No data yet',
    unavailable: 'The data could not be loaded. Reload the page to try again.',
  } as const;
  for (const [status, text] of Object.entries(texts)) {
    await t.step(status, () => {
      const page = html(<OverTime {...SENT} status={status as keyof typeof texts} />);
      assertStringIncludes(page, text);
      assert(!page.includes('<table'));
      assertEquals(page.includes('aria-busy="true"'), status === 'loading');
    });
  }
  await t.step('rows without a value are empty', () => {
    assertStringIncludes(html(<OverTime {...SENT} data={[]} />), 'data-status="empty"');
    const page = html(<Spread {...ANSWERS} data={[]} />);
    assertStringIncludes(page, 'data-status="empty"');
    assert(!page.includes('median'));
  });
  await t.step('partial data keeps its chart and its table', () => {
    const page = html(<OverTime {...SENT} status='partial' />);
    assertStringIncludes(page, 'Some data is missing');
    assertStringIncludes(page, '<table');
  });
});

Deno.test('the table shows 500 rows and says how many there are', () => {
  const data = Array.from({ length: 1400 }, (_, i) => ({
    day: new Date(Date.UTC(2022, 0, 1 + i)),
    invitations: i,
  }));
  const page = html(
    <OverTime title='Invitations' data={data} x='day' y='invitations' label='Sent' />,
  );
  assertEquals(count(page, '<tr'), 501);
  assertStringIncludes(
    page,
    'The first 500 of 1,400 rows. Show a shorter period to see the others.',
  );
});

Deno.test('a spread says what a dot counts, what is stronger and what the last bar has', () => {
  const page = (form: typeof CHART_QUESTIONS.spread[number]) =>
    html(<Spread {...ANSWERS} form={form} />);
  const last = 'The last column counts all values of 48 or more.';
  const half = 'The stronger part is the middle half: 4 to 18.';
  assertStringIncludes(page('curve'), half);
  assertStringIncludes(page('mirror'), half);
  // A column is strong as a whole, so the text names the strong columns and what they have.
  const dim = [...page('bars').matchAll(/<i data-part="bar"[^>]*>/g)]
    .map(([bar]) => bar.includes('data-dim'));
  const strong = ANSWERS.data.filter((_, i) => !dim[i]);
  const part = strong.reduce((sum, { count }) => sum + count, 0) /
    ANSWERS.data.reduce((sum, { count }) => sum + count, 0);
  const steps = `The stronger part has ${Math.round(part * 100)}% of all values: ` +
    `${strong[0].from} to ${strong.at(-1)!.to}.`;
  assertStringIncludes(page('bars'), steps);
  // The bands have a text for each part, and all columns below them are equal.
  assert(!page('bands').includes('stronger'));
  assert(!/<i data-part="bar"(?![^>]*data-dim)/.test(page('bands')));
  assertStringIncludes(page('bars'), last);
  assertStringIncludes(page('bands'), last);
  assertStringIncludes(page('curve'), 'Values of 48 or more that are not drawn: ');
  assertStringIncludes(page('dots'), `Invitations per mark: 5. ${steps} ${last}`);
  const tail = [{ from: 0, to: 5, count: 1 }, { from: 5, to: Infinity, count: 9 }];
  assertStringIncludes(
    html(<Spread {...ANSWERS} data={tail} form='bars' />),
    'The stronger part has 90% of all values: 5 or more.',
  );
  // An empty step beside the strong ones draws nothing, so the text does not name it.
  for (
    const [values, max, words] of [
      [[2, 2, 2, 28], undefined, '75% of all values: 0 to 5.'],
      [[2, 12, 17, 35], undefined, '50% of all values: 10 to 20.'],
      [[2, 5, 10, 12, 15, 18, 25, 45], 30, '50% of all values: 10 to 20.'],
      [[2, 3, 60, 65, 70], 20, '60% of all values: 20 or more.'],
    ] as const
  ) {
    const gaps = html(<Spread {...ANSWERS} data={bin(values, 5, max)} form='bars' />);
    assertStringIncludes(gaps, words);
  }
  // Most values lie after the end of the curve, so it has no strong part.
  for (const form of ['curve', 'mirror'] as const) {
    const late = html(<Spread {...ANSWERS} data={bin([2, 60, 65, 70, 75], 5, 20)} form={form} />);
    assert(!late.includes('stronger part'));
    assertStringIncludes(late, 'Values of 20 or more that are not drawn: 4.');
  }
  // A language can end a sentence with its own sign.
  const own = { dotUnit: '{label}: {count}。', strongerColumns: '{share}: {range}。' };
  assertStringIncludes(
    html(<Spread {...ANSWERS} data={bin([1, 2], 5)} form='dots' messages={own} />),
    'Invitations: 1。 100%: 0 to 5。<',
  );
  // Two equal steps are both in the middle, also when their edges are no exact numbers.
  for (const step of [0.1, 0.7, 1.1, 3]) {
    const two = [0, 1].map((i) => ({ from: i * step, to: (i + 1) * step, count: 7 }));
    const both = html(<Spread {...ANSWERS} data={two} form='dots' />);
    assertStringIncludes(both, 'The stronger part has 100% of all values: ');
  }
  assertStringIncludes(html(<Spread {...ANSWERS} data={bin([0.1, 0.3, 0.6], 0.25)} />), '0.25');
});

Deno.test('a curve shows the bar of the last step when no other step has a value', () => {
  for (const form of ['curve', 'mirror'] as const) {
    const page = html(<Spread {...ANSWERS} data={bin([50, 60], 4, 24)} form={form} />);
    assertStringIncludes(page, 'data-form="bars"');
    assertStringIncludes(page, 'data-status="ready"');
    assertStringIncludes(page, '24 or more');
  }
});

Deno.test('a curve keeps the height of its first and its last value up to the edges', () => {
  const data = [{ from: 0, to: 10, count: 4 }, { from: 10, to: 20, count: 2 }];
  const page = html(<Spread {...ANSWERS} data={data} form='curve' />);
  const line = /<path d="([^"]*)" data-path="count" vector-effect/.exec(page)![1];
  const numbers = line.match(/-?[\d.]+/g)!.map(Number);
  // The pairs are places and heights. Nothing lies below the last value.
  const heights = numbers.filter((_, i) => i % 2);
  assertEquals([heights[0], heights.at(-1)], [Math.min(...heights), Math.max(...heights)]);
});

Deno.test('every step of a spread has its own width and its own name', () => {
  const data = [{ from: 0, to: 4, count: 3 }, { from: 4, to: 24, count: 5 }];
  const page = html(<Spread {...ANSWERS} data={data} form='bars' />);
  const widths = [...page.matchAll(/--u0:([\d.]+);--u1:([\d.]+)/g)]
    .map(([, from, to]) => Math.round((Number(to) - Number(from)) * 24));
  assertEquals(widths, [4, 20]);
  const tiny = [0, 1, 2].map((i) => ({ from: i * 1e-7, to: (i + 1) * 1e-7, count: 1 }));
  assertStringIncludes(html(<Spread {...ANSWERS} data={tiny} />), '0.0000001 to 0.0000002');
});

Deno.test('the table has everything that the drawing shows', () => {
  const cells = (page: string) =>
    [...page.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)]
      .map(([, row]) => row.split(/<\/t[hd]>/).map((cell) => cell.replace(/<[^>]*>/g, '')));
  const weeks = cells(html(<OverTime {...SENT} form='weeks' />));
  const sent = SENT.data.slice(0, 3).reduce((sum, { invitations }) => sum + invitations, 0);
  assertEquals(weeks[4], ['Total of Week 18', String(sent), '', '']);
  const limit = cells(html(<OverTime {...SENT} form='limit' />));
  assertEquals(limit[0], ['Date', 'Sent', 'Declined', '']);
  assertEquals(limit[1][2], String(SENT.data[0].declined));
});

Deno.test('a chart on a logarithmic scale without a value above zero is empty', () => {
  const data = SENT.data.map((row) => ({ ...row, invitations: 0 }));
  const page = html(
    <OverTime title='Invitations' data={data} x='day' y='invitations' label='Sent' scale='log' />,
  );
  assertStringIncludes(page, 'data-status="empty"');
});
