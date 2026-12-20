import { useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { Checkbox } from '@app/components/ui/checkbox.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { ToggleGroup } from '@app/components/ui/toggle-group.tsx';
import { FIGURES, ORDER_COUNTS, ORDER_STATUS, ORDERS, type OrderStatus } from './shop.ts';
import { Figures } from './figures.tsx';
import { OrderTable, Pages, screenHref, ShopShell } from './shell.tsx';

const FILTERS = [
  {
    value: 'all',
    label: 'All',
    total: Object.values(ORDER_COUNTS).reduce((sum, count) => sum + count, 0),
  },
  ...Object.entries(ORDER_COUNTS).map(([status, total]) => ({
    value: status,
    label: ORDER_STATUS[status as OrderStatus].label,
    total,
  })),
].map((entry) => ({ ...entry, count: entry.total.toLocaleString('en-US') }));

function Orders() {
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(new Set<string>());
  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const rows = filter === 'all' ? ORDERS : ORDERS.filter((order) => order.status === filter);
  const { total, count } = FILTERS.find((entry) => entry.value === filter)!;
  return (
    <ShopShell active='orders'>
      <div class='shop-page'>
        <PageHeader
          title='Orders'
          description='31 October to 4 December 2026'
          actions={
            <>
              <Button variant='outline' icon={<Icon name='download' size={16} />}>Export</Button>
              <Button icon={<Icon name='plus' size={16} />}>New order</Button>
            </>
          }
        />
        <Figures figures={FIGURES} />
        <Card>
          <Card.Header class='shop-tools'>
            <ToggleGroup
              label='Order status'
              variant='segmented'
              size='sm'
              items={FILTERS}
              value={[filter]}
              onValueChange={([value]) => setFilter(value ?? 'all')}
            />
            <div class='shop-filters'>
              <Input
                type='search'
                aria-label='Find an order'
                placeholder='Order or customer'
                iconStart={<Icon name='search' />}
              />
              <Button variant='outline' icon={<Icon name='filter' size={16} />}>Filter</Button>
            </div>
          </Card.Header>
          <OrderTable
            rows={rows}
            caption='Orders'
            selection={{
              ids: selected,
              column: {
                key: 'select',
                class: 'shop-choice',
                label: 'Select',
                cell: (row) => (
                  <Checkbox
                    class='shop-select'
                    aria-label={`Select ${row.id}`}
                    checked={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                  >
                    {null}
                  </Checkbox>
                ),
              },
            }}
          />
          <Card.Footer>
            {selected.size > 0 && (
              <Button
                size='sm'
                variant='ghost'
                onClick={() => setSelected(new Set())}
              >
                Clear selection ({selected.size})
              </Button>
            )}
            <Pages
              label='Order pages'
              meta={`${rows.length} of ${count}`}
              href={screenHref('orders')}
              last={Math.ceil(total / ORDERS.length)}
            />
          </Card.Footer>
        </Card>
      </div>
    </ShopShell>
  );
}

export const examples = { orders: Orders };
