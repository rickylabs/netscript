import type { ComponentChildren } from 'preact';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { ButtonGroup } from '../../packages/fresh-ui/registry/components/ui/button-group.tsx';
import { Card } from '../../packages/fresh-ui/registry/components/ui/card.tsx';
import { Item } from '../../packages/fresh-ui/registry/components/ui/item.tsx';
import { ResponsiveTable } from '../../packages/fresh-ui/registry/components/ui/responsive-table.tsx';
import { Slider } from '../../packages/fresh-ui/registry/components/ui/slider.tsx';
import { StatsGrid } from '../../packages/fresh-ui/registry/components/ui/stats-grid.tsx';
import { Stepper } from '../../packages/fresh-ui/registry/components/ui/stepper.tsx';

function Column({ id, width, children }: {
  id: string;
  width: number;
  children: ComponentChildren;
}) {
  return (
    <section id={id} style={{ inlineSize: `${width}px`, marginBlockEnd: '24px' }}>
      {children}
    </section>
  );
}

const orders = [
  {
    id: 'SO-10482',
    customer: 'Maya Rossi',
    status: 'Awaiting payment',
    total: '$1,284.00',
  },
  {
    id: 'SO-10481',
    customer: 'Jonas Weber',
    status: 'Shipped',
    total: '$12,640.00',
  },
];

function OrderCard() {
  return (
    <Card>
      <Card.Header>
        <Card.Title>Latest orders</Card.Title>
      </Card.Header>
      <ResponsiveTable
        caption='Latest orders'
        captionHidden
        rows={orders}
        getRowKey={(order) => order.id}
        columns={[
          { key: 'id', label: 'Order', cell: (order) => order.id },
          {
            key: 'customer',
            label: 'Customer',
            cell: (order) => order.customer,
          },
          { key: 'status', label: 'Status', cell: (order) => order.status },
          {
            key: 'total',
            label: 'Total',
            align: 'end',
            cell: (order) => order.total,
          },
        ]}
      />
    </Card>
  );
}

function Figures({ joined }: { joined?: boolean }) {
  return (
    <StatsGrid columns={4} joined={joined}>
      {['$284,920.00', '3,182', '$89.54', '1.8%'].map((value) => (
        <StatsGrid.Card
          key={value}
          label='Figure'
          value={value}
          detail='vs. previous 30 days'
        />
      ))}
    </StatsGrid>
  );
}

/** Real components in columns of a fixed width: the layout follows the column, not the screen. */
export function ContainerLayouts() {
  return (
    <main>
      <h1>Container layouts</h1>
      <Column id='table-narrow' width={360}>
        <OrderCard />
      </Column>
      <Column id='table-medium' width={620}>
        <OrderCard />
      </Column>
      <Column id='figures-pairs' width={800}>
        <Figures />
      </Column>
      <Column id='figures-joined' width={860}>
        <Figures joined />
      </Column>
      <Column id='stepper-narrow' width={220}>
        <Stepper
          aria-label='Progress'
          steps={[
            { id: 'ordered', title: 'Ordered', status: 'complete' },
            { id: 'paid', title: 'Paid', status: 'complete' },
            { id: 'packed', title: 'Packed', status: 'current' },
            { id: 'shipped', title: 'Shipped', status: 'upcoming' },
          ]}
        />
      </Column>
      <Column id='slider-value' width={320}>
        <Slider label='Corner size' values={[40]} value />
        <p>The next element</p>
      </Column>
      <Column id='item-separators' width={320}>
        <Item.Group separators>
          <Item title='Halo pendant light' />
          <Item title='Woven runner' />
        </Item.Group>
      </Column>
      <Column id='chosen-button' width={320}>
        <ButtonGroup aria-label='Period'>
          <Button type='link' href='#7' variant='outline' aria-current='true'>7 days</Button>
          <Button type='link' href='#30' variant='outline'>30 days</Button>
        </ButtonGroup>
        <Button size='xs'>Small</Button>
      </Column>
    </main>
  );
}
