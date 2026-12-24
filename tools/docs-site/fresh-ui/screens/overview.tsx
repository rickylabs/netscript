import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { OverTime } from '@netscript/charts/over-time';
import { Ranking } from '@netscript/charts/ranking';
import { Item } from '@app/components/ui/item.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { Figures } from './figures.tsx';
import {
  CATEGORIES,
  FIGURES,
  money,
  ORDERS,
  PRODUCTS,
  type ShopFigure,
  type ShopOrder,
  type ShopProduct,
  type ShopTask,
  TASKS,
  WEEKS,
} from './shop.ts';
import { Count, OrderTable, screenHref, ShopShell, TaskRow, Tile, Widget } from './shell.tsx';

interface Amount {
  readonly label: string;
  readonly value: number;
  readonly tone: 'primary';
}

interface CategoryAmount extends Amount {
  /** The same time before. */
  readonly before: number;
  readonly weeks: readonly number[];
}

const thousands = (amount: number): number => Math.round(amount / 1000);

/** Data of the overview. An app loads it from its services. */
export interface OverviewData {
  readonly period: string;
  readonly figures: readonly ShopFigure[];
  readonly weeks: readonly Amount[];
  readonly categories: readonly CategoryAmount[];
  readonly tasks: readonly ShopTask[];
  readonly orders: readonly ShopOrder[];
  readonly products: readonly ShopProduct[];
}

/** What a shop owner wants to know first: how it goes, what waits, and what came in. */
export function OverviewPage({ data }: { data: OverviewData }) {
  return (
    <div class='shop-page'>
      <PageHeader
        title='Overview'
        description={data.period}
        actions={
          <>
            <Button variant='outline' icon={<Icon name='calendar' size={16} />}>
              Last 5 weeks
            </Button>
            <Button icon={<Icon name='plus' size={16} />}>New order</Button>
          </>
        }
      />
      <Figures figures={data.figures} />
      <div class='shop-grid'>
        <Widget title='Revenue per week' icon='chart' wide>
          <OverTime
            title='Weekly sales in USD'
            data={data.weeks}
            x='label'
            y='value'
            label='Revenue'
            format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }}
          />
        </Widget>
        <Widget
          title='Needs attention'
          icon='bell'
          aside={<Count>{data.tasks.length}</Count>}
        >
          <Item.Group separators>
            {data.tasks.map(({ screen, part, ...task }) => (
              <TaskRow key={task.title} {...task} href={screenHref(screen, part)} />
            ))}
          </Item.Group>
        </Widget>
        <Widget title='Revenue by category' icon='tag'>
          <Ranking
            title='Thousands of USD'
            name='label'
            value='value'
            data={data.categories.map(({ label, value, before, weeks }) => ({
              label,
              value: thousands(value),
              before: thousands(before),
              weeks: weeks.map(thousands),
            }))}
            before='before'
            history={(row) => row.weeks}
          />
          <h3 class='shop-subtitle'>Best sellers</h3>
          <Item.Group separators>
            {data.products.map((product) => (
              <Item
                key={product.sku}
                class='shop-item'
                media={<Tile icon={product.icon} />}
                title={product.name}
                description={`${product.sold} sold`}
                time={money(product.sold * product.price)}
              />
            ))}
          </Item.Group>
        </Widget>
        <Widget
          title='Latest orders'
          icon='package'
          wide
          flush
          aside={
            <Button type='link' size='sm' variant='outline' href={screenHref('orders')}>
              All orders
            </Button>
          }
        >
          <OrderTable rows={data.orders} caption='Latest orders' />
        </Widget>
      </div>
    </div>
  );
}

/** The overview of Acme, also used behind the command palette. */
export const SHOP_OVERVIEW: OverviewData = {
  period: '31 October to 4 December 2026, compared with the 5 weeks before',
  figures: FIGURES,
  weeks: WEEKS,
  categories: CATEGORIES,
  tasks: TASKS,
  orders: ORDERS.slice(0, 5),
  products: PRODUCTS.slice(0, 3),
};

function Overview() {
  return (
    <ShopShell active='overview'>
      <OverviewPage data={SHOP_OVERVIEW} />
    </ShopShell>
  );
}

export const examples = { overview: Overview };
