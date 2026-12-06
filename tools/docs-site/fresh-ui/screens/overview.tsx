import { Icon } from '@netscript/fresh-ui/primitives';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { ChartBlock } from '@app/components/ui/chart-block.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { StatsGrid } from '@app/components/ui/stats-grid.tsx';
import { NorthwindShell, OrderTable, screenHref, Section } from './shell.tsx';
import { ORDERS } from './northwind.ts';

/** Direction is explicit; an ordinary decline stays neutral and red stays reserved for errors. */
function Delta({ change, up }: { change: string; up: boolean }) {
  return (
    <span class='nw-delta' data-tone={up ? 'success' : 'neutral'}>
      {up ? '↗' : '↘'} {change} <span>vs. prior 30 days</span>
    </span>
  );
}

/** Overview content, reused behind the command palette on the ⌘K screen. */
export function OverviewContent() {
  return (
    <div class='nw-page'>
      <PageHeader
        title='Overview'
        description='Orders, revenue and fulfilment for the last 30 days.'
        actions={
          <>
            <Button variant='outline' icon={<Icon name='download' size={16} />}>Export</Button>
            <Button icon={<Icon name='plus' size={16} />}>New order</Button>
          </>
        }
      />
      <StatsGrid class='nw-stats'>
        <StatsGrid.Card
          label='Revenue'
          value='$48,290'
          detail={<Delta change='12.4%' up />}
        />
        <StatsGrid.Card label='Orders' value='1,284' detail={<Delta change='8.1%' up />} />
        <StatsGrid.Card
          label='Average order'
          value='$37.61'
          detail={<Delta change='1.2%' up={false} />}
        />
        <StatsGrid.Card
          label='Refund rate'
          value='1.8%'
          detail={<Delta change='0.4 pts' up={false} />}
        />
      </StatsGrid>
      <div class='nw-split'>
        <Section
          title='Revenue by week'
          detail='$48,290 in USD · 7-day groups · UTC'
          aside={<Badge variant='muted'>Last 30 days</Badge>}
        >
          <ChartBlock
            variant='column'
            valueDisplay='interactive'
            unit=' USD'
            aria-label='Weekly revenue in USD for the last 30 days'
            data={[
              { label: '4–10 Nov', value: 9840, tone: 'primary' },
              { label: '11–17 Nov', value: 11260, tone: 'primary' },
              { label: '18–24 Nov', value: 10980, tone: 'primary' },
              { label: '25 Nov–1 Dec', value: 12420, tone: 'primary' },
              { label: '2–4 Dec', value: 3790, tone: 'primary' },
            ]}
          />
        </Section>
        <Section title='Order status' detail='1,284 orders across every status'>
          <ChartBlock
            variant='bar'
            aria-label='Order status breakdown'
            data={[
              { label: 'Paid', value: 812, tone: 'success' },
              { label: 'Shipped', value: 296, tone: 'primary' },
              { label: 'Awaiting payment', value: 118, tone: 'warning' },
              { label: 'Refunded', value: 58 },
            ]}
          />
        </Section>
      </div>
      <Section
        title='Recent orders'
        detail='The latest orders across your online store and wholesale.'
        aside={<a class='nw-link' href={screenHref('orders')}>View all orders →</a>}
      >
        <OrderTable rows={ORDERS.slice(0, 5)} label='Recent orders' />
      </Section>
    </div>
  );
}

function Overview() {
  return (
    <NorthwindShell active='overview' title='Overview'>
      <OverviewContent />
    </NorthwindShell>
  );
}

export const examples = { overview: Overview };
