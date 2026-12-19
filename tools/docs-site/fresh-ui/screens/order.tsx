import { Icon } from '@netscript/fresh-ui/primitives';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { DetailLayout } from '@app/components/ui/detail-layout.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { ResponsiveTable } from '@app/components/ui/responsive-table.tsx';
import { Stepper } from '@app/components/ui/stepper.tsx';
import { money, ORDER_LINES } from './northwind.ts';
import { Count, Facts, NorthwindShell, Person, Widget } from './shell.tsx';

const subtotal = ORDER_LINES.reduce((sum, line) => sum + line.quantity * line.price, 0);
const shipping = 10;

function Order() {
  return (
    <NorthwindShell active='orders'>
      <div class='nw-page'>
        <PageHeader
          variant='with-status'
          title='SO-10482'
          description='Ordered by Maya Rossi on 4 December 2026 at 14:32'
          status={
            <>
              <Badge variant='success' iconStart={<Icon name='check' />}>Paid</Badge>
              <Badge variant='warning' iconStart={<Icon name='clock' />}>Not packed</Badge>
            </>
          }
          actions={
            <>
              <Button variant='outline' icon={<Icon name='printer' size={16} />}>Print</Button>
              <Button icon={<Icon name='package' size={16} />}>Mark as packed</Button>
            </>
          }
        />
        <DetailLayout class='nw-detail'>
          <DetailLayout.Main>
            <Widget
              title='Items'
              icon='cart'
              flush
              aside={<Count>{ORDER_LINES.length}</Count>}
            >
              <ResponsiveTable
                caption={<span class='nw-sr-only'>Items</span>}
                rows={ORDER_LINES}
                getRowKey={(line) => line.sku}
                summary={
                  <Facts
                    rows={[['Subtotal', money(subtotal)], ['Priority delivery', money(shipping)]]}
                    total={['Total', money(subtotal + shipping)]}
                  />
                }
                columns={[
                  {
                    key: 'product',
                    label: 'Product',
                    priority: 'primary',
                    cell: (line) => (
                      <>
                        <strong>{line.name}</strong>
                        <small class='nw-sub'>{line.sku}</small>
                      </>
                    ),
                  },
                  { key: 'quantity', label: 'Quantity', align: 'end', cell: (l) => l.quantity },
                  { key: 'price', label: 'Price', align: 'end', cell: (l) => money(l.price) },
                  {
                    key: 'amount',
                    label: 'Amount',
                    align: 'end',
                    cell: (line) => money(line.quantity * line.price),
                  },
                ]}
              />
            </Widget>
            <Widget title='Progress' icon='truck'>
              <Stepper
                aria-label='Progress of the order'
                steps={[
                  {
                    id: 'ordered',
                    title: 'Ordered',
                    description: '4 Dec, 14:32',
                    status: 'complete',
                  },
                  { id: 'paid', title: 'Paid', description: '4 Dec, 14:33', status: 'complete' },
                  { id: 'packed', title: 'Packed', description: 'Now', status: 'current' },
                  { id: 'shipped', title: 'Shipped', status: 'upcoming' },
                ]}
              />
            </Widget>
          </DetailLayout.Main>
          <DetailLayout.Aside>
            <Widget title='Customer' icon='user'>
              <Person name='Maya Rossi' detail='maya.rossi@acme.example' />
              <Facts
                rows={[
                  ['Address', 'Rue du Lac 14, 1204 Geneva'],
                  ['Orders', `8, ${money(3146)} in total`],
                  ['Customer since', 'March 2024'],
                ]}
              />
            </Widget>
            <Widget title='Delivery' icon='package'>
              <Facts
                rows={[
                  ['Service', 'Priority, next day'],
                  ['Tracking', <code key='code'>NW 4829 1176 CH</code>],
                  ['Expected', '5 December 2026'],
                ]}
              />
            </Widget>
          </DetailLayout.Aside>
        </DetailLayout>
      </div>
    </NorthwindShell>
  );
}

export const examples = { order: Order };
