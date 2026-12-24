import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { createChart } from '../../src/axis/create-chart.ts';
import { Brush, Groups, Strip } from '../../src/axis/marks/mod.ts';
import { bin, Spread } from '../../src/questions/spread.tsx';
import { html } from './fixtures.tsx';

interface Count {
  readonly team: string;
  readonly members: number | null;
  readonly guests: number | null;
  readonly floor?: string;
}
const Chart = createChart<Count>();
const rows: readonly Count[] = [
  { team: 'Support', members: 4, guests: 2 },
  { team: 'Sales', members: null, guests: null },
  { team: 'Finance', members: -3, guests: 0 },
];
const root = { title: 'Seats', data: rows, x: 'team' } as const;

/** The rows at which a page has a mark of some kind. */
const rowsWith = (page: string, part: string) =>
  [...page.matchAll(new RegExp(`data-part="${part}"[^>]*? data-row="(\\d+)"`, 'g'))]
    .map(([, row]) => Number(row));
/** The texts of the cells of each row of the table. */
const cellsOf = (page: string) =>
  [...page.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, row]) =>
    [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell.replace(/<[^>]*>/g, ''))
  );

Deno.test('a missing value has no mark, and zero keeps its own', () => {
  const page = (shape: 'bar' | 'slim' | 'pill') =>
    html(
      <Chart.Root {...root}>
        <Chart.Bar y='members' label='Members' shape={shape} track />
      </Chart.Root>,
    );
  for (const shape of ['bar', 'slim', 'pill'] as const) {
    assertEquals(rowsWith(page(shape), 'bar'), [0, 2], shape);
    assertEquals(page(shape).match(/data-part="track"/g)?.length, 2, shape);
  }
  const dots = html(
    <Chart.Root {...root}>
      <Chart.Bar y='guests' label='Guests' units={1} />
    </Chart.Root>,
  );
  assertEquals(rowsWith(dots, 'units'), [0, 2]);
  const stack = html(
    <Chart.Root {...root}>
      <Chart.Stack>
        <Chart.Bar y='members' label='Members' />
        <Chart.Bar y='guests' label='Guests' />
      </Chart.Stack>
      <Strip<Count> y='members' label='Members' />
    </Chart.Root>,
  );
  assertEquals(rowsWith(stack, 'bar'), [0, 2, 0, 2, 0, 2]);
});

Deno.test('a negative value says that its mark goes down', () => {
  const page = html(
    <Chart.Root {...root}>
      <Chart.Bar y='members' label='Members' shape='slim' />
      <Strip<Count> y='members' label='Members' />
    </Chart.Root>,
  );
  const ways = [...page.matchAll(/data-row="(\d)"[^>]*? data-fill="(\w+)"/g)]
    .map(([, row, way]) => `${row} ${way}`);
  assertEquals(ways, ['0 up', '2 down', '0 up', '2 down']);
});

Deno.test('the table has a column with the total of a stack, as the readout names it', () => {
  const page = html(
    <Chart.Root {...root} messages={{ total: 'Everybody' }}>
      <Chart.Stack>
        <Chart.Bar y='members' label='Members' />
        <Chart.Bar y='guests' label='Guests' />
      </Chart.Stack>
      <Chart.Line y='guests' label='Before' />
    </Chart.Root>,
  );
  assertEquals(cellsOf(page), [
    ['Name', 'Members', 'Guests', 'Everybody', 'Before'],
    ['Support', '4', '2', '6', '2'],
    ['Sales', '–no value', '–no value', '–no value', '–no value'],
    ['Finance', '-3', '0', '-3', '0'],
  ]);
  // The key names what has a colour, and a total has none.
  assertEquals(page.match(/data-part="key"/g)?.length, 3);
  const alone = html(
    <Chart.Root {...root}>
      <Chart.Stack>
        <Chart.Bar y='members' label='Members' />
      </Chart.Stack>
    </Chart.Root>,
  );
  assertEquals(cellsOf(alone)[0], ['Name', 'Members']);
});

Deno.test('the table names every group, because a narrow chart leaves names out', () => {
  const floors = ['Ground', 'Ground', 'First'];
  const data = rows.map((row, i) => ({ ...row, floor: floors[i] }));
  const names = (view?: readonly [string, string]) =>
    cellsOf(html(
      <Chart.Root {...root} data={data} view={view}>
        <Chart.Bar y='members' label='Members' />
        <Groups<Count> by={(row) => String(row.floor)} />
      </Chart.Root>,
    )).map(([name]) => name);
  assertEquals(names(), ['Name', 'Ground', 'Support', 'Sales', 'First', 'Finance']);
  assertEquals(names(['Sales', 'Finance']), ['Name', 'Ground', 'Sales', 'First', 'Finance']);
  assertEquals(names(['Finance', 'Finance']), ['Name', 'First', 'Finance']);
});

/** The names and the sums under the axis. */
const groupsOf = (page: string) =>
  [...page.matchAll(/<span data-row="([\d ]+)"[^>]*>(.*?)<\/span>/g)]
    .map(([, at, text]) => [at, text.replace(/<\/b>/g, '|').replace(/<[^>]*>/g, '')]);

Deno.test('a group without any value has no sum in the chart, and a dash in the table', () => {
  const data = rows.map((row, i) => ({ ...row, floor: ['Ground', 'First', 'First'][i] }));
  const page = (guests: number | null) =>
    html(
      <Chart.Root {...root} data={data.map((row) => ({ ...row, guests: row.members && guests }))}>
        <Chart.Bar y='members' label='Members' />
        <Groups<Count> by={(row) => String(row.floor)} total='guests' />
      </Chart.Root>,
    );
  const none = page(null);
  assertEquals(groupsOf(none), [['0', '|Ground'], ['1 2', '|First']]);
  assertEquals(cellsOf(none).filter(([name]) => name.startsWith('Total')), [
    ['Total of Ground', '–no value'],
    ['Total of First', '–no value'],
  ]);
  // A real zero is a sum, also beside a value that is missing.
  const zero = page(0);
  assertEquals(groupsOf(zero), [['0', '0|Ground'], ['1 2', '0|First']]);
  assertEquals(cellsOf(zero).at(-1), ['Total of First', '0']);
});

Deno.test('a group that is partly in view only speaks of its rows in view', () => {
  const data = [1, 2, 4, 8].map((members, i) => ({
    team: `Team ${i}`,
    members,
    guests: null,
    floor: i < 2 ? 'Ground' : 'First',
  }));
  const page = html(
    <Chart.Root {...root} data={data} view={['Team 1', 'Team 2']}>
      <Chart.Bar y='members' label='Members' />
      <Groups<Count>
        by={(row) => String(row.floor)}
        label={(part) => `${part.length} of ${part[0].floor}`}
        total='members'
      />
    </Chart.Root>,
  );
  assertEquals(groupsOf(page), [['1', '2|1 of Ground'], ['2', '4|1 of First']]);
  assertEquals(cellsOf(page), [
    ['Name', 'Members'],
    ['Team 1', '2'],
    ['Total of 1 of Ground', '2'],
    ['Team 2', '4'],
    ['Total of 1 of First', '4'],
  ]);
});

Deno.test('the last dot is as wide as the part that it stands for, and a small part stays visible', () => {
  const data = [10, 1, 4, 13, 0].map((members, i) => ({
    team: `Team ${i}`,
    members,
    guests: null,
  }));
  const page = html(
    <Chart.Root {...root} data={data}>
      <Chart.Bar y='members' label='Members' units={5} />
    </Chart.Root>,
  );
  const dots = [...page.matchAll(/data-part="units".*? style="([^"]*)"/g)].map(([, style]) =>
    ['full', 'left', 'part'].map((name) =>
      Number(new RegExp(`--${name}:\\s*([\\d.]+)`).exec(style)?.[1])
    )
  );
  assertEquals(dots, [[1, 0, 0], [0, 0, 0.3333], [0, 0, 0.8], [1, 0, 0.6], [0, 0, 0]]);
});

Deno.test('a series of dots with a value below zero has ordinary bars', () => {
  const page = html(
    <Chart.Root {...root}>
      <Chart.Bar y='members' label='Members' units={1} />
    </Chart.Root>,
  );
  assertEquals(rowsWith(page, 'units'), []);
  assertEquals(rowsWith(page, 'bar'), [0, 2]);
});

Deno.test('a value between two gaps has its own dot, in an area and for earlier values too', () => {
  const data = [5, null, 3, 4, null, 2].map((members, i) => (
    { team: `Team ${i}`, members, guests: i === 1 ? 1 : null }
  ));
  const page = html(
    <Chart.Root {...root} data={data}>
      <Chart.Area y='members' label='Members' />
      <Chart.Line y='guests' label='Guests before' dash />
    </Chart.Root>,
  );
  const alone = [...page.matchAll(/<path d="([^"]*)" data-path="(\w+)" data-alone/g)]
    .map(([, path, key]) => [key, path.match(/M/g)?.length]);
  assertEquals(alone, [['members', 2], ['guests', 1]]);
  const line = html(
    <Chart.Root {...root} data={data.slice(2, 4)}>
      <Chart.Area y='members' label='Members' />
    </Chart.Root>,
  );
  assert(!line.includes('data-alone'));
});

Deno.test('the steps of a distribution have whole numbers when the steps are whole', () => {
  const texts = (width: number, form: 'bars' | 'curve') =>
    [
      ...html(
        <Spread
          title='Answers'
          label='Answers'
          data={[0, 1, 2, 3].map((i) => ({ from: i * width, to: (i + 1) * width, count: i }))}
          form={form}
        />,
      ).matchAll(/data-part="axis-x".*?<\/div>/g),
    ]
      .flatMap(([axis]) => [...axis.matchAll(/<span[^>]*>(.*?)<\/span>/g)].map(([, text]) => text));
  for (const form of ['bars', 'curve'] as const) {
    assertEquals(texts(1, form), ['0', '1', '2', '3', '4']);
    assertEquals(texts(0.25, form), ['0', '0.25', '0.5', '0.75', '1']);
  }
});

Deno.test('a text with words and numbers keeps its own direction', () => {
  const texts = (page: string) => [...page.matchAll(/<bdi>(.*?)<\/bdi>/g)].map(([, text]) => text);
  const spread = texts(html(
    <Spread
      title='30 days'
      description='9 to 5'
      label='3 teams'
      data={bin([1, 2, 2, 3, 12, 40], 5, 20)}
      form='bands'
    />,
  ));
  for (
    const text of [
      '30 days',
      '9 to 5',
      'Median',
      'Half: 2–13',
      '8 of 10: 1–20 or more',
      '3 teams',
      '10 to 15',
      '15 to 20',
      '20 or more',
      'The last column counts all values of 20 or more.',
    ]
  ) assert(spread.includes(text), `${text} in ${spread.join(', ')}`);
  const chart = texts(html(
    <Chart.Root {...root} rest='peak' note='3 teams' footer='2 floors'>
      <Chart.Bar y='members' label='4 members' />
      <Chart.Rule y={3} label='3 is the goal' />
      <Chart.Note x='Sales'>1 week off</Chart.Note>
      <Groups<Count> by={({ team }) => `1 ${team}`} total='members' />
      <Strip<Count> y='guests' label='5 guests' />
    </Chart.Root>,
  ));
  for (
    const text of [
      '3 teams',
      '2 floors',
      '4 members',
      '3 is the goal',
      '1 week off',
      '1 Sales',
      'Total of 1 Sales',
      '5 guests',
      'Support',
    ]
  ) assert(chart.includes(text), `${text} in ${chart.join(', ')}`);
});

Deno.test('the figure has the same id as everything inside it', () => {
  const page = html(
    <Chart.Root {...root} id='my chart (2)'>
      <Chart.Area y='members' label='Members' />
    </Chart.Root>,
  );
  const ids = [...page.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id);
  assertEquals(ids[0], 'my-chart--2-');
  assert(ids.length > 2 && ids.every((id) => id.startsWith('my-chart--2-')), ids.join());
  assert(
    !/<figure[^>]* id=/.test(html(
      <Chart.Root {...root}>
        <Chart.Area y='members' label='Members' />
      </Chart.Root>,
    )),
  );
});

Deno.test('an overview of one row keeps its place and draws nothing', () => {
  const page = html(
    <Chart.Root {...root} data={rows.slice(0, 1)}>
      <Chart.Bar y='members' label='Members' />
      <Brush<Count> y='members' />
    </Chart.Root>,
  );
  assertStringIncludes(page, '<div data-part="brush" data-tone="1"></div>');
  assert(!/NaN|Infinity/.test(page));
});
