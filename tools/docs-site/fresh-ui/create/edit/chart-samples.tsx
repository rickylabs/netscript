/** One small chart for each value of a chart setting, with the numbers of the shop. */
import { cloneElement, type VNode } from 'preact';
import { ChartScope } from '@netscript/charts';
import { OverTime } from '@netscript/charts/over-time';
import { Trend } from '@netscript/charts/trend';
import {
  type ChartSettings,
  chartSettings,
} from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import type { ThemeSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { REVENUE } from '../../screens/analytics-data.ts';
import { CHARTS } from '../../screens/analytics.tsx';

/** A small chart has room for these last days. */
const DAYS = REVENUE.slice(16);

const SMALL: Readonly<Record<string, () => VNode>> = {
  ...CHARTS,
  time: () => (
    <OverTime
      title='Revenue'
      data={DAYS}
      x='day'
      y='revenue'
      label='Now'
      before={{ y: 'before', label: 'Before' }}
      goal={{ value: 9000, label: 'Goal' }}
      parts={[{ y: 'online', label: 'Online' }, { y: 'shop', label: 'Shop' }]}
      groups={{ by: (row) => row.week }}
      format={{ notation: 'compact' }}
      timeZone='UTC'
    />
  ),
  trend: () => <Trend values={REVENUE.map(({ revenue }) => revenue)} label='Revenue' />,
};

/** A mark and the peak show best on bars, a curve on a line. */
const SHOWN_ON: Readonly<Record<string, ThemeSettings>> = {
  'chart-marks': { 'chart-time': 'bars' },
  'chart-highlight': { 'chart-time': 'bars' },
  'chart-curve': { 'chart-time': 'line' },
};

/** A scope takes a setting that it does not name from the app, so it names all of them. */
const NONE = { curve: undefined, highlight: undefined };
const NO_FORMS = Object.fromEntries(Object.keys(CHARTS).map((name) => [name, undefined]));

export function ChartSample({ name, value, settings, usual }: {
  name: string;
  value: string;
  settings: ThemeSettings;
  /** The charts of the theme, below the choices of the visitor. */
  usual?: ChartSettings;
}): VNode {
  const question = name.slice('chart-'.length);
  const chart = (SMALL[question] ?? SMALL.time)();
  const { forms, ...own } = chartSettings({ ...settings, ...SHOWN_ON[name], [name]: value });
  return (
    <ChartScope
      settings={{ ...NONE, ...usual, ...own, forms: { ...NO_FORMS, ...usual?.forms, ...forms } }}
    >
      <div class='tb-chart'>
        {/* The samples and the app show the same numbers, so the id tells them apart. */}
        {cloneElement(chart, { id: `tb-${name}-${value || 'theme'}` })}
      </div>
    </ChartScope>
  );
}
