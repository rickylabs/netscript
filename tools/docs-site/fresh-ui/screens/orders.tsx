import { useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { Checkbox } from '@app/components/ui/checkbox.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { ToggleGroup } from '@app/components/ui/toggle-group.tsx';
import { ORDER_COUNTS, ORDER_STATUS, ORDERS, type OrderStatus } from './shop.ts';
import { Pages } from './pages.tsx';
import { OrderFigures } from './order-figures.tsx';
import { OrderEditor } from './order-editor.tsx';
import { OrderTable, screenHref, ShopShell } from './shell.tsx';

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
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const query = search.trim().toLowerCase();
  const rows = ORDERS.filter((row) =>
    (filter === 'all' || row.status === filter) &&
    `${row.id} ${row.customer}`.toLowerCase().includes(query)
  );
  const edited = selected.size === 1 ? rows.find((row) => selected.has(row.id)) : undefined;
  const show = (status: string) => {
    setSearch('');
    setFilter(status);
    document.getElementById('order-search')?.focus();
  };
  const { total, count } = FILTERS.find((entry) => entry.value === filter)!;
  return (
    <ShopShell active='orders'>
      <div class='shop-page'>
        <PageHeader
          title={
            <>
              Orders<span class='shop-order-count'>{' (' + count + ')'}</span>
            </>
          }
          description='31 October to 4 December 2026'
          actions={
            <>
              <Button variant='outline' icon={<Icon name='download' size={16} />}>Export</Button>
              <Button icon={<Icon name='plus' size={16} />}>New order</Button>
            </>
          }
        />
        <OrderFigures />
        <Card>
          <Card.Header class='shop-tools'>
            <h2 class='shop-recent'>Recent ({rows.length})</h2>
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
                id='order-search'
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
                aria-label='Find an order'
                placeholder='Order or customer'
                iconStart={<Icon name='search' />}
              />
              <Button
                variant='outline'
                icon={<Icon name='filter' size={16} />}
                onClick={() => show('all')}
                disabled={!search && filter === 'all'}
              >
                Reset
              </Button>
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
            <div class='shop-buttons'>
              <span role='status' class='shop-sub'>
                {selected.size === 0
                  ? 'Select an order to edit it.'
                  : selected.size > 1
                  ? 'Select just one order to edit it.'
                  : edited
                  ? `Editing ${edited.id}`
                  : 'The filters hide the selected order.'}
              </span>
              {selected.size === 1 && !edited && (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => show('all')}
                >
                  Show selected order
                </Button>
              )}
              {selected.size > 0 && (
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => setSelected(new Set())}
                >
                  Clear selection ({selected.size})
                </Button>
              )}
            </div>
            <Pages
              label='Order pages'
              meta={`${rows.length} of ${count}`}
              href={screenHref('orders')}
              last={Math.ceil(total / ORDERS.length)}
            />
          </Card.Footer>
        </Card>
        <OrderEditor order={edited} reviewPayments={() => show('awaiting')} />
      </div>
    </ShopShell>
  );
}

export const examples = { orders: Orders };
