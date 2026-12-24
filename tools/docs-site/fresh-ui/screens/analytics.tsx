/** One card for each question that a chart answers, with the numbers of the shop. */
import type { VNode } from 'preact';
import { Cohort } from '@netscript/charts/cohort';
import { Compare } from '@netscript/charts/compare';
import { Days } from '@netscript/charts/days';
import { Funnel } from '@netscript/charts/funnel';
import { Goal } from '@netscript/charts/goal';
import { Hours } from '@netscript/charts/hours';
import { OverTime } from '@netscript/charts/over-time';
import type { ChartQuestion } from '@netscript/charts/questions';
import { Ranking } from '@netscript/charts/ranking';
import { Rows } from '@netscript/charts/rows';
import { Share } from '@netscript/charts/share';
import { bin, Spread } from '@netscript/charts/spread';
import { Trend } from '@netscript/charts/trend';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { loadStylesheet } from '../preview-stylesheet.ts';
import {
  BEST_SELLERS,
  CHECKOUT,
  CHECKOUT_FACTS,
  COUNTRIES,
  DELIVERY,
  GOAL,
  GOAL_FACTS,
  LOYALTY,
  ORDERS_PER_DAY,
  ORDERS_PER_HOUR,
  RECENT,
  REVENUE,
} from './analytics-data.ts';
import { Facts, ShopShell, Widget } from './shell.tsx';
import { CATEGORIES } from './shop.ts';

const USD = { style: 'currency', currency: 'USD', maximumFractionDigits: 0 } as const;
/** The room inside a ring is small, so its total is a round one. */
const SHORT_USD = { ...USD, notation: 'compact' } as const;

/** The chart of each question. The theme chooses its form. */
export const CHARTS: Readonly<Record<ChartQuestion, () => VNode>> = {
  time: () => (
    <OverTime
      title='Revenue per day in USD'
      data={REVENUE}
      x='day'
      y='revenue'
      label='These 5 weeks'
      before={{ y: 'before', label: '5 weeks before' }}
      goal={{ value: 9000, label: 'Goal' }}
      parts={[{ y: 'online', label: 'Online' }, { y: 'shop', label: 'In the shop' }]}
      groups={{ by: (row) => row.week }}
      format={USD}
      timeZone='UTC'
    />
  ),
  share: () => (
    <Share
      title='Revenue by category'
      data={CATEGORIES}
      name='label'
      value='value'
      format={SHORT_USD}
    />
  ),
  trend: () => (
    <ul class='shop-trends'>
      {RECENT.map(({ name, value, change, values }) => (
        <li key={name}>
          <span>
            <strong>{name}</strong>
            <span class='shop-sub'>{change}</span>
          </span>
          <Trend values={values} label={name} />
          <strong class='shop-num'>{value}</strong>
        </li>
      ))}
    </ul>
  ),
  hours: () => (
    <Hours title='Orders by hour' data={ORDERS_PER_HOUR} row='day' column='hour' value='orders' />
  ),
  goal: () => <Goal title='Revenue until the end of the year' {...GOAL} format={USD} />,
  days: () => (
    <Days title='Orders by day' data={ORDERS_PER_DAY} day='day' value='orders' timeZone='UTC' />
  ),
  funnel: () => <Funnel title='From visit to order' data={CHECKOUT} name='step' value='people' />,
  ranking: () => (
    <Ranking
      title='Pieces sold'
      data={BEST_SELLERS}
      name='name'
      value='sold'
      before='before'
      history={(row) => row.weeks}
    />
  ),
  cohort: () => (
    <Cohort
      title='Customers who order again'
      data={LOYALTY}
      row='start'
      column='month'
      value='active'
      format={{ style: 'percent' }}
    />
  ),
  spread: () => <Spread title='Hours until delivery' data={bin(DELIVERY, 8, 104)} label='Orders' />,
  compare: () => (
    <Compare
      title='Orders by country'
      data={COUNTRIES}
      name='country'
      value='now'
      before='before'
      labels={['5 weeks before', 'These 5 weeks']}
    />
  ),
  rows: () => (
    <Rows
      title='Orders by country and state'
      data={COUNTRIES}
      name='country'
      parts={[
        { value: 'paid', label: 'Paid' },
        { value: 'shipped', label: 'Shipped' },
        { value: 'open', label: 'Not paid' },
        { value: 'refunded', label: 'Refunded' },
      ]}
    />
  ),
};

function Analytics() {
  return (
    <ShopShell active='analytics'>
      <div class='shop-page'>
        <PageHeader
          title='Analytics'
          description='31 October to 4 December 2026'
          actions={
            <Button variant='outline' icon={<Icon name='calendar' size={16} />}>
              Last 5 weeks
            </Button>
          }
        />
        <div class='shop-grid shop-grid--charts'>
          <Widget id='chart-time' title='Revenue' icon='chart' wide>{CHARTS.time()}</Widget>
          <Widget id='chart-share' title='Categories' icon='tag'>{CHARTS.share()}</Widget>
          <Widget id='chart-trend' title='Last 14 days' icon='rotate-cw'>{CHARTS.trend()}</Widget>
          <Widget id='chart-hours' title='Busy hours' icon='clock' wide>{CHARTS.hours()}</Widget>
          <Widget id='chart-goal' title='Goal' icon='wallet'>
            {CHARTS.goal()}
            <Facts rows={GOAL_FACTS} />
          </Widget>
          <Widget id='chart-ranking' title='Best sellers' icon='package'>{CHARTS.ranking()}</Widget>
          <Widget id='chart-cohort' title='Loyalty' icon='users'>{CHARTS.cohort()}</Widget>
          <Widget id='chart-funnel' title='Checkout' icon='cart'>
            {CHARTS.funnel()}
            <Facts rows={CHECKOUT_FACTS} />
          </Widget>
          <Widget id='chart-days' title='Days' icon='calendar'>{CHARTS.days()}</Widget>
          <Widget id='chart-spread' title='Delivery time' icon='truck'>{CHARTS.spread()}</Widget>
          <Widget id='chart-compare' title='Countries' icon='globe' wide='of-two'>
            {CHARTS.compare()}
          </Widget>
          <Widget id='chart-rows' title='Order states' icon='layers' wide>{CHARTS.rows()}</Widget>
        </div>
      </div>
    </ShopShell>
  );
}

/** The other screens need few charts, so the styles of all the others load with this one. */
export const ready = (): Promise<void> => loadStylesheet('more-charts.css');
export const examples = { analytics: Analytics };
