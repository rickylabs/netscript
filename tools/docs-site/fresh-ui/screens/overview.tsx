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
  type NorthwindFigure,
  type NorthwindOrder,
  type NorthwindProduct,
  type NorthwindTask,
  ORDERS,
  PRODUCTS,
  TASKS,
  WEEKS,
} from './northwind.ts';
import { Count, NorthwindShell, OrderTable, screenHref, TaskRow, Tile, Widget } from './shell.tsx';

interface Amount {
  readonly label: string;
  readonly value: number;
  readonly tone: 'primary';
}

/** Data of the overview. An app loads it from its services. */
export interface OverviewData {
  readonly period: string;
  readonly figures: readonly NorthwindFigure[];
  readonly weeks: readonly Amount[];
  readonly categories: readonly Amount[];
  readonly tasks: readonly NorthwindTask[];
  readonly orders: readonly NorthwindOrder[];
  readonly products: readonly NorthwindProduct[];
}

/** What a shop owner wants to know first: how it goes, what waits, and what came in. */
export function OverviewPage({ data }: { data: OverviewData }) {
  return (
    <div class='nw-page'>
      <PageHeader
        title='Overview'
        description={data.period}
        actions={
          <>
            <Button variant='outline' icon={<Icon name='calendar' size={16} />}>
              Last 30 days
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
      <div class='nw-grid'>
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
            {data.tasks.map(({ screen, ...task }) => (
              <TaskRow key={task.title} {...task} href={screenHref(screen)} />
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
        <Widget title='Revenue by category' icon='tag'>
          <ChartBlock
            variant='bar'
            unit='k'
            aria-label='Revenue by category in thousand USD'
            data={data.categories.map((entry) => ({
              ...entry,
              value: Math.round(entry.value / 1000),
            }))}
          />
          <h3 class='nw-subtitle'>Best sellers</h3>
          <Item.Group separators>
            {data.products.map((product) => (
              <Item
                key={product.sku}
                class='nw-item'
                media={<Tile icon={product.icon} />}
                title={product.name}
                description={`${product.sold} sold`}
                time={money(product.sold * product.price)}
              />
            ))}
          </Item.Group>
        </Widget>
      </div>
    </div>
  );
}

/** The overview of Northwind, also used behind the command palette. */
export const NORTHWIND_OVERVIEW: OverviewData = {
  period: '5 November to 4 December 2026',
  figures: FIGURES,
  weeks: WEEKS,
  categories: CATEGORIES,
  tasks: TASKS,
  orders: ORDERS,
  products: PRODUCTS.slice(0, 3),
};

function Overview() {
  return (
    <NorthwindShell active='overview'>
      <OverviewPage data={NORTHWIND_OVERVIEW} />
    </NorthwindShell>
  );
}

export const examples = { overview: Overview };
