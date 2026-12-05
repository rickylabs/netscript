import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from '@app/components/ui/button.tsx';
import { FilterForm } from '@app/components/ui/filter-form.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { Pagination } from '@app/components/ui/pagination.tsx';
import { NorthwindShell, OrderTable, screenHref } from './shell.tsx';
import { ORDERS } from './northwind.ts';

const FILTERS = [
  { label: 'All', count: '1,284', current: true },
  { label: 'Awaiting payment', count: '118' },
  { label: 'Paid', count: '812' },
  { label: 'Shipped', count: '296' },
  { label: 'Refunded', count: '58' },
] as const;

function Orders() {
  return (
    <NorthwindShell active='orders' title='Orders'>
      <div class='nw-page'>
        <PageHeader
          title='Orders'
          description='Every order across your online store and wholesale channels.'
          actions={
            <>
              <Button variant='outline' icon={<Icon name='download' size={16} />}>
                Export CSV
              </Button>
              <Button icon={<Icon name='plus' size={16} />}>New order</Button>
            </>
          }
        />
        <nav class='nw-tabs' aria-label='Order status'>
          {FILTERS.map((filter) => (
            <a
              key={filter.label}
              href={screenHref('orders')}
              aria-current={'current' in filter ? 'page' : undefined}
            >
              {filter.label} <span>{filter.count}</span>
            </a>
          ))}
        </nav>
        <FilterForm class='nw-filters'>
          <FilterForm.Body>
            <Input
              type='search'
              aria-label='Search orders'
              placeholder='Order, customer or email'
            />
            <Input type='date' aria-label='Placed from' value='2026-11-05' />
          </FilterForm.Body>
          <FilterForm.Actions>
            <Button type='submit' variant='secondary'>Apply filters</Button>
          </FilterForm.Actions>
        </FilterForm>
        <OrderTable
          rows={ORDERS}
          label='Orders'
          footer={
            <Pagination class='nw-pagination' variant='pager' aria-label='Orders pages'>
              <Pagination.Meta>Showing 1–6 of 1,284 orders</Pagination.Meta>
              <Pagination.Actions>
                <Pagination.Previous disabled />
                <Pagination.Next href={screenHref('orders')} />
              </Pagination.Actions>
            </Pagination>
          }
        />
      </div>
    </NorthwindShell>
  );
}

export const examples = { orders: Orders };
