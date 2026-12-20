import { Tabs } from '../../packages/fresh-ui/interactive.ts';
import { DataGrid } from '../../packages/fresh-ui/mod.ts';
import type { DataGridColumn } from '../../packages/fresh-ui/mod.ts';
import { Badge } from '../../packages/fresh-ui/registry/components/ui/badge.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { Card } from '../../packages/fresh-ui/registry/components/ui/card.tsx';
import { DataTable } from '../../packages/fresh-ui/registry/components/ui/data-table.tsx';
import { ResponsiveTable } from '../../packages/fresh-ui/registry/components/ui/responsive-table.tsx';
import { ToggleGroup } from '../../packages/fresh-ui/registry/components/ui/toggle-group.tsx';

interface Order {
  readonly id: string;
  readonly customer: string;
  readonly total: string;
}

const orders: readonly Order[] = [
  { id: 'SO-10482', customer: 'Maya Rossi', total: '$1,284.00' },
  { id: 'SO-10481', customer: 'Jonas Weber', total: '$12,640.00' },
  { id: 'SO-10480', customer: 'Aiko Tanaka', total: '$342.50' },
];
const columns: readonly DataGridColumn<Order>[] = [
  { key: 'id', header: 'Order', cell: 'strong', render: (order) => order.id },
  { key: 'customer', header: 'Customer', render: (order) => order.customer },
  { key: 'total', header: 'Total', cell: 'num', render: (order) => order.total },
];
const states = [
  { value: 'all', label: 'All', count: '3,182' },
  { value: 'waiting', label: 'Awaiting payment', count: '118' },
  { value: 'paid', label: 'Paid', count: '2,094' },
  { value: 'shipped', label: 'Shipped', count: '960' },
];

/** The parts that take their shape from the card, table and tab roles of a theme. */
export function ThemeRoles() {
  return (
    <main>
      <h1>Theme roles</h1>
      <section aria-label='Tabs'>
        <Tabs.Root defaultValue='overview'>
          <Tabs.List aria-label='Sections'>
            <Tabs.Trigger value='overview'>Overview</Tabs.Trigger>
            <Tabs.Trigger value='orders'>Orders</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value='overview'>Overview panel</Tabs.Content>
          <Tabs.Content value='orders'>Orders panel</Tabs.Content>
        </Tabs.Root>
        <Tabs.Root defaultValue='profile' orientation='vertical'>
          <Tabs.List aria-label='Settings'>
            <Tabs.Trigger value='profile'>Profile</Tabs.Trigger>
            <Tabs.Trigger value='notifications'>Notifications</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value='profile'>Profile panel</Tabs.Content>
          <Tabs.Content value='notifications'>Notifications panel</Tabs.Content>
        </Tabs.Root>
      </section>
      <section aria-label='Orders'>
        <DataTable>
          <DataTable.Header>
            <ToggleGroup
              label='Status'
              items={states}
              defaultValue={['all']}
              variant='segmented'
            />
          </DataTable.Header>
          <DataTable.Body>
            <DataGrid
              label='Latest orders'
              columns={columns}
              rows={orders.map((data) => ({
                id: data.id,
                data,
                selected: data.id === 'SO-10480',
                href: data.id === 'SO-10482' ? '#SO-10482' : undefined,
              }))}
            />
          </DataTable.Body>
          <DataTable.Footer>1 to 3 of 3,182</DataTable.Footer>
        </DataTable>
      </section>
      <section aria-label='Items'>
        <ResponsiveTable
          caption='Items of the order'
          columns={[
            { key: 'id', label: 'Order', cell: (order: Order) => order.id },
            { key: 'customer', label: 'Customer', cell: (order: Order) => order.customer },
            { key: 'total', label: 'Total', align: 'end', cell: (order: Order) => order.total },
          ]}
          rows={[...orders]}
          getRowKey={(order: Order) => order.id}
          summary='3 orders'
        />
      </section>
      <section aria-label='Ranking'>
        <ResponsiveTable
          caption='Best customers'
          layout='row'
          columns={[
            { key: 'customer', label: 'Customer', cell: (order: Order) => order.customer },
            { key: 'total', label: 'Total', align: 'end', cell: (order: Order) => order.total },
          ]}
          rows={[...orders]}
          getRowKey={(order: Order) => order.id}
        />
      </section>
      <section aria-label='Card'>
        <Card>
          <Card.Header>
            <Card.Title>Delivery</Card.Title>
            <Card.Action>
              <Button size='lg'>Edit</Button>
            </Card.Action>
          </Card.Header>
          <Card.Body>Geneva, two parcels.</Card.Body>
          <Card.Footer>
            <Button>Save</Button>
            <Button variant='secondary'>Duplicate</Button>
            <Button variant='destructive'>Delete</Button>
          </Card.Footer>
        </Card>
      </section>
      <section aria-label='Local colors'>
        <Badge variant='success'>Paid in full</Badge>
        <Button variant='ghost'>Review</Button>
        <Button variant='outline'>Download</Button>
      </section>
    </main>
  );
}
