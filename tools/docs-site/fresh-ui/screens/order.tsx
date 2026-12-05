import { Icon } from '@netscript/fresh-ui/primitives';
import { Avatar } from '@app/components/ui/avatar.tsx';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { DetailLayout } from '@app/components/ui/detail-layout.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { Stepper } from '@app/components/ui/stepper.tsx';
import { NorthwindShell } from './shell.tsx';
import { money, ORDER_LINES } from './northwind.ts';

const subtotal = ORDER_LINES.reduce((sum, line) => sum + line.quantity * line.price, 0);
const discount = subtotal * 0.1;
const shipping = 54.3;

function Order() {
  return (
    <NorthwindShell active='orders' title='SO-10482'>
      <div class='nw-page'>
        <PageHeader
          variant='with-status'
          eyebrow='Order · Online store'
          title='SO-10482'
          description='Placed on 4 December 2026 at 09:42 by Maya Rossi.'
          status={
            <>
              <Badge variant='success'>Paid</Badge>
              <Badge variant='warning'>Awaiting fulfilment</Badge>
            </>
          }
          actions={
            <>
              <Button variant='outline' icon={<Icon name='copy' size={16} />}>Duplicate</Button>
              <Button icon={<Icon name='check' size={16} />}>Mark as packed</Button>
            </>
          }
        />
        <DetailLayout class='nw-detail'>
          <DetailLayout.Main>
            <Card>
              <Card.Header>
                <Card.Title>Items</Card.Title>
                <Card.Description>3 products · ships from Zürich</Card.Description>
              </Card.Header>
              <Card.Body>
                <table class='nw-table nw-lines'>
                  <caption class='nw-sr-only'>Order items</caption>
                  <thead>
                    <tr>
                      <th scope='col'>Product</th>
                      <th scope='col' class='nw-num'>Qty</th>
                      <th scope='col' class='nw-num'>Price</th>
                      <th scope='col' class='nw-num'>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ORDER_LINES.map((line) => (
                      <tr key={line.sku}>
                        <td>
                          <strong>{line.name}</strong>
                          <span class='nw-sub'>{line.sku}</span>
                        </td>
                        <td class='nw-num'>{line.quantity}</td>
                        <td class='nw-num'>{money(line.price)}</td>
                        <td class='nw-num'>{money(line.quantity * line.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <dl class='nw-totals'>
                  <div>
                    <dt>Subtotal</dt>
                    <dd>{money(subtotal)}</dd>
                  </div>
                  <div>
                    <dt>
                      Discount <code>AUTUMN24</code>
                    </dt>
                    <dd>−{money(discount)}</dd>
                  </div>
                  <div>
                    <dt>Shipping · Express</dt>
                    <dd>{money(shipping)}</dd>
                  </div>
                  <div class='nw-totals__total'>
                    <dt>Total</dt>
                    <dd>{money(subtotal - discount + shipping)}</dd>
                  </div>
                </dl>
              </Card.Body>
            </Card>
            <Card>
              <Card.Header>
                <Card.Title>Fulfilment</Card.Title>
                <Card.Description>Packing starts once payment clears.</Card.Description>
              </Card.Header>
              <Card.Body>
                <Stepper
                  aria-label='Fulfilment progress'
                  steps={[
                    {
                      id: 'placed',
                      title: 'Placed',
                      description: '4 Dec, 09:42',
                      status: 'complete',
                    },
                    { id: 'paid', title: 'Paid', description: '4 Dec, 09:43', status: 'complete' },
                    {
                      id: 'packed',
                      title: 'Packed',
                      description: 'In progress',
                      status: 'current',
                    },
                    { id: 'shipped', title: 'Shipped', status: 'upcoming' },
                  ]}
                />
              </Card.Body>
            </Card>
          </DetailLayout.Main>
          <DetailLayout.Aside>
            <Card>
              <Card.Header>
                <Card.Title>Customer</Card.Title>
              </Card.Header>
              <Card.Body>
                <div class='nw-person'>
                  <Avatar name='Maya Rossi' />
                  <div>
                    <strong>Maya Rossi</strong>
                    <a class='nw-sub' href='mailto:maya.rossi@alpenhaus.ch'>
                      maya.rossi@alpenhaus.ch
                    </a>
                  </div>
                </div>
                <dl class='nw-facts'>
                  <div>
                    <dt>Company</dt>
                    <dd>Alpenhaus</dd>
                  </div>
                  <div>
                    <dt>Ship to</dt>
                    <dd>Bahnhofstrasse 21, 8001 Zürich, Switzerland</dd>
                  </div>
                  <div>
                    <dt>Orders</dt>
                    <dd>8 orders · {money(3146)} lifetime</dd>
                  </div>
                </dl>
              </Card.Body>
            </Card>
            <Card>
              <Card.Header>
                <Card.Title>Shipping</Card.Title>
              </Card.Header>
              <Card.Body>
                <dl class='nw-facts'>
                  <div>
                    <dt>Carrier</dt>
                    <dd>Swiss Post · Express</dd>
                  </div>
                  <div>
                    <dt>Tracking</dt>
                    <dd>
                      <code>NW 4829 1176 CH</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Estimated</dt>
                    <dd>6 December 2026</dd>
                  </div>
                </dl>
              </Card.Body>
            </Card>
          </DetailLayout.Aside>
        </DetailLayout>
      </div>
    </NorthwindShell>
  );
}

export const examples = { order: Order };
