import type { A2uiCatalogDefinition, A2uiComponentSchema } from '@netscript/fresh-ui/a2ui';
import { CHART_QUESTIONS as forms, CHART_SETTINGS } from '../domain/questions.ts';
import {
  type ChartMessages,
  ENGLISH,
  FLOW_ENGLISH,
  GOAL_ENGLISH,
  HOURS_ENGLISH,
  RADAR_ENGLISH,
  RANKING_ENGLISH,
  SCATTER_ENGLISH,
  SPANS_ENGLISH,
  SPREAD_ENGLISH,
  SWARM_ENGLISH,
} from '../domain/messages.ts';

/** Catalog URI for the chart components in a createSurface message. */
export const CHARTS_CATALOG_ID = 'https://netscript.dev/a2ui/charts/v1.0/catalog.json' as const;

type Properties = NonNullable<A2uiComponentSchema['properties']>;
const text = { type: 'string' };
const column = {
  type: 'string',
  description: 'Column name',
  not: { enum: ['__proto__', 'prototype', 'constructor'] },
};
const number = { type: 'number' };
const amount = {
  anyOf: [number, {
    type: 'string',
    pattern: '^[+-]?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)(?:[eE][+-]?[0-9]+)?$',
  }],
};
const nullable = { anyOf: [amount, { type: 'null' }] };
const point = { anyOf: [number, { type: 'null' }] };
const list = (items: Properties[string]) => ({ type: 'array', items });
const pair = (items: Properties[string]) => ({ ...list(items), minItems: 2, maxItems: 2 });
const object = (properties: Properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const choice = (values: readonly string[]) => ({ type: 'string', enum: [...values] });
const tone = { enum: [1, 2, 3, 4, 5, 6, 7, 8, 'quiet'] };
const scale = choice(['linear', 'log']);
const curve = choice(CHART_SETTINGS.curve);
const measure = object({ y: column, label: text });
const target = object({ value: number, label: text });
const data = list({
  type: 'object',
  additionalProperties: { type: ['string', 'number', 'boolean', 'null'] },
});
const named = { data, name: column, value: column };
const matrix = {
  data,
  row: column,
  column,
  value: column,
  values: { type: 'boolean' },
  every: number,
  from: number,
};
const messages: ChartMessages = {
  ...ENGLISH,
  ...FLOW_ENGLISH,
  ...GOAL_ENGLISH,
  ...HOURS_ENGLISH,
  ...RADAR_ENGLISH,
  ...RANKING_ENGLISH,
  ...SCATTER_ENGLISH,
  ...SPANS_ENGLISH,
  ...SPREAD_ENGLISH,
  ...SWARM_ENGLISH,
};
const common = {
  title: text,
  id: text,
  description: text,
  figure: text,
  note: text,
  message: text,
  locale: text,
  status: choice(['ready', 'loading', 'empty', 'unavailable', 'partial']),
  messages: object(Object.fromEntries(Object.keys(messages).map((key) => [key, text])), []),
};

function chart(
  name: string,
  description: string,
  required: string[],
  properties: Properties,
  choices?: readonly string[],
): A2uiComponentSchema {
  const inline = name === 'Trend';
  return {
    name,
    description,
    requiredProps: inline ? required : ['title', ...required],
    properties: {
      ...inline ? {} : common,
      ...properties,
      ...choices ? { suggest: choice(choices), form: choice(choices) } : {},
    },
  };
}
const namedKeys = ['data', 'name', 'value'];
const matrixKeys = ['data', 'row', 'column', 'value'];
const schemas = [
  chart('OverTime', 'Track a measure over time.', ['data', 'x', 'y', 'label'], {
    data,
    x: column,
    y: column,
    label: text,
    before: measure,
    against: object({ y: column, label: text, tone }, ['y', 'label']),
    goal: target,
    parts: list(measure),
    count: measure,
    view: pair({ anyOf: [number, text] }),
    live: { type: 'number', exclusiveMinimum: 0 },
    scale,
    curve,
    rest: choice(['peak', 'last']),
    timeZone: text,
  }, forms.time),
  chart('Spread', 'Show the counts in a series of intervals.', ['data', 'label'], {
    data: list(object({ from: number, to: number, count: number })),
    label: text,
  }, forms.spread),
  chart('Trend', 'Show a small chart beside a number.', ['values'], {
    values: list(nullable),
    before: list(nullable),
    part: number,
    was: number,
    label: text,
    tone,
    curve,
  }, forms.trend),
  chart(
    'Share',
    'Compare parts of a whole.',
    namedKeys,
    { ...named, unit: text, total: text },
    forms.share,
  ),
  chart('Goal', 'Show progress toward a goal.', ['value', 'goal'], {
    value: nullable,
    goal: amount,
    max: number,
    pace: list(nullable),
  }, forms.goal),
  chart('Ranking', 'Compare named values.', namedKeys, {
    ...named,
    before: column,
    sure: column,
    keys: pair(text),
    labels: pair(text),
    replay: text,
  }, forms.ranking),
  chart('Funnel', 'Show how many remain after each step.', namedKeys, named, forms.funnel),
  chart('Scatter', 'Compare two measures for each item.', [
    'data',
    'name',
    'x',
    'y',
    'xLabel',
    'yLabel',
  ], {
    data,
    name: column,
    x: column,
    y: column,
    xLabel: text,
    yLabel: text,
    scale,
    ratios: list(target),
  }),
  chart('Hours', 'Show when events occur.', matrixKeys, matrix, forms.hours),
  chart('Cohort', 'Compare groups over successive periods.', matrixKeys, matrix, forms.cohort),
  chart('Days', 'Show a value for each calendar day.', ['data', 'day', 'value'], {
    data,
    day: column,
    value: column,
    timeZone: text,
  }, forms.days),
  chart('Compare', 'Compare two values for each item.', [...namedKeys, 'before'], {
    ...named,
    before: column,
    labels: pair(text),
  }, forms.compare),
  chart('Rows', 'Show the parts of each row.', ['data', 'name', 'parts'], {
    data,
    name: column,
    parts: list(object({ value: column, label: text })),
    shown: number,
    max: number,
    ticks: list(number),
    scale,
  }, forms.rows),
  chart('Radar', 'Compare profiles across measures.', ['measures', 'series'], {
    measures: list(text),
    series: list(
      object({ name: text, values: list(point), text: list(text), tone }, ['name', 'values']),
    ),
  }),
  chart('Flow', 'Show amounts moving between sources and destinations.', ['links'], {
    links: list(object({ from: text, to: text, value: point })),
  }),
  chart('Swarm', 'Show the individual values in each group.', ['groups'], {
    groups: list(object({ name: text, values: list(number), tone }, ['name', 'values'])),
    max: number,
  }),
  chart('Spans', 'Show how long each item runs and how large it is.', [
    ...namedKeys,
    'start',
    'end',
  ], {
    ...named,
    start: column,
    end: column,
    detail: column,
    now: text,
    from: text,
    timeZone: text,
  }),
];

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Schemas for all seventeen charts. Pass this catalog to composeA2uiCatalogs. */
export const CHARTS_A2UI_CATALOG: A2uiCatalogDefinition = freeze({
  catalogId: CHARTS_CATALOG_ID,
  title: 'NetScript charts',
  instructions:
    'Use column names to read rows. Send dates as ISO 8601 text (OverTime also accepts numbers). A date or timestamp without an offset is resolved in timeZone, which defaults to UTC.',
  components: Object.fromEntries(schemas.map((schema) => [schema.name, schema])),
});
