import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { ChartBlock } from '@app/components/ui/chart-block.tsx';
import { Item } from '@app/components/ui/item.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { StatsGrid } from '@app/components/ui/stats-grid.tsx';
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

/** Data of the overview. An app loads it from its services. */
export interface OverviewData {
  readonly period: string;
  readonly figures: readonly ShopFigure[];
  readonly weeks: readonly Amount[];
  readonly categories: readonly Amount[];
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
      <StatsGrid columns={4}>
        {data.figures.map((figure) => (
          <StatsGrid.Card
            key={figure.label}
            label={figure.label}
            value={figure.value}
            change={figure.change}
            delta='up'
            deltaTone={figure.tone}
            detail={figure.detail}
            icon={<Icon name={figure.icon} size={16} />}
          />
        ))}
      </StatsGrid>
      <div class='shop-grid'>
        <Widget title='Revenue per week' icon='chart' wide>
          <ChartBlock
            variant='column'
            valueDisplay='interactive'
            unit=' USD'
            aria-label='Revenue per week in USD'
            data={[...data.weeks]}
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
          <ChartBlock
            variant='bar'
            unit='k'
            aria-label='Revenue by category in thousands of USD'
            data={data.categories.map((entry) => ({
              ...entry,
              value: Math.round(entry.value / 1000),
            }))}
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
  orders: ORDERS,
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
