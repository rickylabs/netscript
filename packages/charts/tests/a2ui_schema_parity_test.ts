import type { OverTimeProps } from '../src/questions/over-time.tsx';
import type { SpreadProps } from '../src/questions/spread.tsx';
import type { TrendProps } from '../src/questions/trend.tsx';
import type { ShareProps } from '../src/questions/share.tsx';
import type { GoalProps } from '../src/questions/goal.tsx';
import type { RankingProps } from '../src/questions/ranking.tsx';
import type { FunnelProps } from '../src/questions/funnel.tsx';
import type { HoursProps } from '../src/questions/hours.tsx';
import type { CohortProps } from '../src/questions/cohort.tsx';
import type { DaysProps } from '../src/questions/days.tsx';
import type { CompareProps } from '../src/questions/compare.tsx';
import type { RowsProps } from '../src/questions/rows.tsx';
import type { ScatterProps } from '../src/plots/scatter.tsx';
import type { RadarProps } from '../src/plots/radar.tsx';
import type { FlowProps } from '../src/plots/flow.tsx';
import type { SwarmProps } from '../src/plots/swarm.tsx';
import type { SpansProps } from '../src/plots/spans.tsx';
import { assert, assertEquals } from '@std/assert';
import {
  CHARTS_A2UI_CATALOG,
  CHARTS_CATALOG_COMPONENT_ENTRIES,
  CHARTS_CATALOG_ID,
} from '../src/a2ui/mod.ts';
import { CHART_QUESTIONS, CHART_SETTINGS, type ChartQuestion } from '../src/domain/questions.ts';
type Row = { name: string; amount: number; day: Date };
type Props = {
  OverTime: OverTimeProps<Row>;
  Spread: SpreadProps;
  Trend: TrendProps;
  Share: ShareProps<Row>;
  Goal: GoalProps;
  Ranking: RankingProps<Row>;
  Funnel: FunnelProps<Row>;
  Hours: HoursProps<Row>;
  Cohort: CohortProps<Row>;
  Days: DaysProps<Row>;
  Compare: CompareProps<Row>;
  Rows: RowsProps<Row>;
  Scatter: ScatterProps<Row>;
  Radar: RadarProps;
  Flow: FlowProps;
  Swarm: SwarmProps;
  Spans: SpansProps<Row>;
};
// ChartContent fields accept plain text. Keep JSX slots, format, callbacks and stateful links local.
type Local<N> =
  | 'actions'
  | 'footer'
  | 'format'
  | 'children'
  | 'href'
  | 'focus'
  | 'history'
  | 'sign'
  | 'link'
  | 'onView'
  | (N extends 'OverTime' ? 'groups' | 'name'
    : N extends 'Flow' | 'Share' | 'Spans' ? 'tone'
    : never);
type Contract = {
  [N in keyof Props]: {
    [K in Exclude<keyof Props[N], Local<N>>]-?: Record<never, never> extends Pick<Props[N], K>
      ? false
      : true;
  };
};
const common = {
  title: true,
  id: false,
  description: false,
  figure: false,
  note: false,
  status: false,
  message: false,
  locale: false,
  messages: false,
} as const;
const expected = {
  OverTime: {
    ...common,
    before: false,
    against: false,
    goal: false,
    parts: false,
    count: false,
    suggest: false,
    form: false,
    x: true,
    y: true,
    label: true,
    data: true,
    view: false,
    live: false,
    scale: false,
    curve: false,
    rest: false,
    timeZone: false,
  },
  Spread: { ...common, data: true, label: true, suggest: false, form: false },
  Trend: {
    values: true,
    before: false,
    part: false,
    was: false,
    label: false,
    tone: false,
    curve: false,
    suggest: false,
    form: false,
  },
  Share: {
    ...common,
    data: true,
    name: true,
    value: true,
    unit: false,
    total: false,
    suggest: false,
    form: false,
  },
  Goal: {
    ...common,
    value: true,
    goal: true,
    max: false,
    pace: false,
    suggest: false,
    form: false,
  },
  Ranking: {
    ...common,
    data: true,
    name: true,
    value: true,
    before: false,
    sure: false,
    keys: false,
    labels: false,
    replay: false,
    suggest: false,
    form: false,
  },
  Funnel: { ...common, data: true, name: true, value: true, suggest: false, form: false },
  Hours: {
    ...common,
    data: true,
    row: true,
    column: true,
    value: true,
    values: false,
    every: false,
    from: false,
    suggest: false,
    form: false,
  },
  Cohort: {
    ...common,
    data: true,
    row: true,
    column: true,
    value: true,
    values: false,
    every: false,
    from: false,
    suggest: false,
    form: false,
  },
  Days: {
    ...common,
    data: true,
    day: true,
    value: true,
    timeZone: false,
    suggest: false,
    form: false,
  },
  Compare: {
    ...common,
    data: true,
    name: true,
    value: true,
    before: true,
    labels: false,
    suggest: false,
    form: false,
  },
  Rows: {
    ...common,
    data: true,
    name: true,
    parts: true,
    shown: false,
    max: false,
    ticks: false,
    scale: false,
    suggest: false,
    form: false,
  },
  Scatter: {
    ...common,
    data: true,
    name: true,
    x: true,
    y: true,
    xLabel: true,
    yLabel: true,
    scale: false,
    ratios: false,
  },
  Radar: { ...common, measures: true, series: true },
  Flow: { ...common, links: true },
  Swarm: { ...common, groups: true, max: false },
  Spans: {
    ...common,
    data: true,
    name: true,
    start: true,
    end: true,
    value: true,
    now: false,
    from: false,
    detail: false,
    timeZone: false,
  },
} satisfies Contract;
function assertDeepFrozen(value: unknown, path = 'root'): void {
  if (!value || typeof value !== 'object') return;
  assert(Object.isFrozen(value), `${path} is not frozen`);
  for (const [key, child] of Object.entries(value)) {
    assertDeepFrozen(child, `${path}.${key}`);
  }
}

Deno.test('wire keys, nested shapes, enums, freezing and required flags match all seventeen prop interfaces', () => {
  assertEquals(CHARTS_CATALOG_ID, 'https://netscript.dev/a2ui/charts/v1.0/catalog.json');
  assertEquals(CHARTS_A2UI_CATALOG.catalogId, CHARTS_CATALOG_ID);
  assertDeepFrozen(CHARTS_A2UI_CATALOG, 'CHARTS_A2UI_CATALOG');
  assertDeepFrozen(CHARTS_CATALOG_COMPONENT_ENTRIES, 'CHARTS_CATALOG_COMPONENT_ENTRIES');
  const components = CHARTS_A2UI_CATALOG.components!;
  assertEquals(Object.keys(components).sort(), Object.keys(expected).sort());
  assertEquals(
    CHARTS_CATALOG_COMPONENT_ENTRIES.map((e) => e.componentName).sort(),
    Object.keys(expected).sort(),
  );
  assertEquals(JSON.parse(JSON.stringify(components)), components);
  for (const [name, flags] of Object.entries(expected)) {
    const schema = components[name];
    assertEquals(schema.name, name);
    assertEquals(Object.keys(schema.properties!).sort(), Object.keys(flags).sort(), name);
    assertEquals(
      [...(schema.requiredProps ?? [])].sort(),
      Object.entries(flags).filter(([, required]) => required).map(([key]) => key).sort(),
      name,
    );
    const key = (name === 'OverTime' ? 'time' : name.toLowerCase()) as ChartQuestion;
    assertEquals(schema.properties!.form?.enum, CHART_QUESTIONS[key]);
    assertEquals(schema.properties!.suggest?.enum, CHART_QUESTIONS[key]);
  }
  const propKeys = (schema: Record<string, unknown>) =>
    Object.keys(schema.properties as Record<string, unknown>).sort();
  assertEquals(components.OverTime.properties!.live.exclusiveMinimum, 0);
  assertEquals(components.OverTime.properties!.scale.enum, ['linear', 'log']);
  assertEquals(components.OverTime.properties!.curve.enum, [...CHART_SETTINGS.curve]);
  assertEquals(components.OverTime.properties!.rest.enum, ['peak', 'last']);
  assertEquals(components.OverTime.properties!.status.enum, [
    'ready',
    'loading',
    'empty',
    'unavailable',
    'partial',
  ]);
  assertEquals(components.Trend.properties!.tone.enum, [1, 2, 3, 4, 5, 6, 7, 8, 'quiet']);
  assertEquals(components.Trend.properties!.curve.enum, [...CHART_SETTINGS.curve]);
  assertEquals(propKeys(components.OverTime.properties!.goal), ['label', 'value']);
  assertEquals(propKeys(components.OverTime.properties!.before), ['label', 'y']);
  assertEquals(propKeys(components.OverTime.properties!.against), ['label', 'tone', 'y']);
  assertEquals(
    propKeys(components.OverTime.properties!.parts.items as Record<string, unknown>),
    ['label', 'y'],
  );
  assertEquals(propKeys(components.OverTime.properties!.count), ['label', 'y']);
  assertEquals(
    propKeys(components.Spread.properties!.data.items as Record<string, unknown>),
    ['count', 'from', 'to'],
  );
  assertEquals(
    propKeys(components.Rows.properties!.parts.items as Record<string, unknown>),
    ['label', 'value'],
  );
  assertEquals(
    propKeys(components.Scatter.properties!.ratios.items as Record<string, unknown>),
    ['label', 'value'],
  );
  assertEquals(
    propKeys(components.Radar.properties!.series.items as Record<string, unknown>),
    ['name', 'text', 'tone', 'values'],
  );
  assertEquals(
    propKeys(components.Flow.properties!.links.items as Record<string, unknown>),
    ['from', 'to', 'value'],
  );
  assertEquals(
    propKeys(components.Swarm.properties!.groups.items as Record<string, unknown>),
    ['name', 'tone', 'values'],
  );
});
