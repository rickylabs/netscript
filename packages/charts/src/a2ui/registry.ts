import { OverTime } from '../questions/over-time.tsx';
import { Spread } from '../questions/spread.tsx';
import { Trend } from '../questions/trend.tsx';
import { Share } from '../questions/share.tsx';
import { Goal } from '../questions/goal.tsx';
import { Ranking } from '../questions/ranking.tsx';
import { Funnel } from '../questions/funnel.tsx';
import { Hours } from '../questions/hours.tsx';
import { Cohort } from '../questions/cohort.tsx';
import { Days } from '../questions/days.tsx';
import { Compare } from '../questions/compare.tsx';
import { Rows } from '../questions/rows.tsx';
import { Scatter } from '../plots/scatter.tsx';
import { Radar } from '../plots/radar.tsx';
import { Flow } from '../plots/flow.tsx';
import { Swarm } from '../plots/swarm.tsx';
import { Spans } from '../plots/spans.tsx';
import {
  type A2uiComponentRegistry,
  type A2uiComponentRegistryEntry,
  type A2uiComponentRenderer,
  createA2uiComponentRegistry,
} from '@netscript/fresh-ui/a2ui';
import { type ComponentType, h } from 'preact';
import { CHARTS_A2UI_CATALOG, CHARTS_CATALOG_ID } from './catalog.ts';
import { chartProps } from './props.ts';

const charts = {
  OverTime,
  Spread,
  Trend,
  Share,
  Goal,
  Ranking,
  Funnel,
  Hours,
  Cohort,
  Days,
  Compare,
  Rows,
  Scatter,
  Radar,
  Flow,
  Swarm,
  Spans,
};

/** Add these renderers to an existing registry with its extend method. */
export const CHARTS_CATALOG_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] = Object
  .freeze(
    Object.entries(charts).map(([componentName, Component]) => {
      const schema = CHARTS_A2UI_CATALOG.components![componentName];
      // The components have different row types. The schema checks their props before Preact sees them.
      const renderer: A2uiComponentRenderer = (props, ctx) =>
        h(
          Component as ComponentType<object>,
          chartProps(schema, props, ctx.readDynamicValue),
        );
      return Object.freeze({ catalogId: CHARTS_CATALOG_ID, componentName, renderer });
    }),
  );

/**
 * Create a chart registry or add the chart renderers to a copy of an existing registry.
 *
 * @param base Registry whose components the surface should keep.
 * @returns An immutable registry with all seventeen charts.
 */
export function createChartsA2uiRegistry(base?: A2uiComponentRegistry): A2uiComponentRegistry {
  return (base ?? createA2uiComponentRegistry()).extend(CHARTS_CATALOG_COMPONENT_ENTRIES);
}
