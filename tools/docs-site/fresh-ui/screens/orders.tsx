import { useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { ToggleGroup } from '@app/components/ui/toggle-group.tsx';
import { ORDERS } from './northwind.ts';
import { NorthwindShell, OrderTable, Pages, screenHref } from './shell.tsx';

const FILTERS = [
  { value: 'all', label: 'All', count: '3,182' },
  { value: 'awaiting', label: 'Awaiting payment', count: '118' },
  { value: 'paid', label: 'Paid', count: '2,094' },
  { value: 'shipped', label: 'Shipped', count: '883' },
  { value: 'refunded', label: 'Refunded', count: '57' },
];

function Orders() {
  const [filter, setFilter] = useState('all');
  const rows = filter === 'all' ? ORDERS : ORDERS.filter((order) => order.status === filter);
  const total = FILTERS.find((entry) => entry.value === filter)!.count;
  return (
    <NorthwindShell active='orders'>
      <div class='nw-page'>
        <PageHeader
          title='Orders'
          description='5 November to 4 December 2026'
          actions={
            <>
              <Button variant='outline' icon={<Icon name='download' size={16} />}>Export</Button>
              <Button icon={<Icon name='plus' size={16} />}>New order</Button>
            </>
          }
        />
        <Card>
          <Card.Header class='nw-tools'>
            <ToggleGroup
              label='Order status'
              variant='segmented'
              size='sm'
              items={FILTERS}
              value={[filter]}
              onValueChange={([value]) => setFilter(value ?? 'all')}
            />
            <div class='nw-filters'>
              <Input
                type='search'
                aria-label='Find an order'
                placeholder='Order or customer'
                iconStart={<Icon name='search' />}
              />
              <Button variant='outline' icon={<Icon name='filter' size={16} />}>Filter</Button>
            </div>
          </Card.Header>
          <OrderTable rows={rows} caption='Orders' />
          <Card.Footer>
            <Pages
              label='Pages of orders'
              meta={`1 to ${rows.length} of ${total}`}
              href={screenHref('orders')}
              last={455}
            />
          </Card.Footer>
        </Card>
      </div>
    </NorthwindShell>
  );
}

export const examples = { orders: Orders };
