import { useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { ActionBar } from '@app/components/ui/action-bar.tsx';
import { Alert } from '@app/components/ui/alert.tsx';
import { Avatar } from '@app/components/ui/avatar.tsx';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { DetailLayout } from '@app/components/ui/detail-layout.tsx';
import { FieldGroup, FormField } from '@app/components/ui/form-field.tsx';
import { IconButton } from '@app/components/ui/icon-button.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { Item } from '@app/components/ui/item.tsx';
import { Progress } from '@app/components/ui/progress.tsx';
import { Select } from '@app/components/ui/select.tsx';
import { StatsGrid } from '@app/components/ui/stats-grid.tsx';
import { Switch } from '@app/components/ui/switch.tsx';
import { Textarea } from '@app/components/ui/textarea.tsx';
import { money, ORDER_COUNTS, ORDER_STATUS, ORDERS, type ShopOrder } from './shop.ts';
import { Widget } from './shell.tsx';

const unpaid = ORDERS.filter((order) => order.status === 'awaiting').slice(0, 2);

interface Shipping {
  email: string;
  method: string;
  tracking: string;
  discount: string;
  note: string;
  notify: boolean;
  priority: boolean;
}

function initialShipping(order: ShopOrder): Shipping {
  const shipped = order.status === 'shipped';
  return {
    email: `${order.id.toLowerCase()}@example.com`,
    method: shipped ? 'express' : 'standard',
    tracking: shipped ? '1Z 9A0 000 03 001 2345' : '',
    discount: shipped ? 'AUTUMN24' : '',
    note: '',
    notify: true,
    priority: false,
  };
}

interface EditorProps {
  order?: ShopOrder;
  reviewPayments: () => void;
}

function RecentActivity() {
  const [expanded, setExpanded] = useState(false);
  return (
    <Widget
      title='Recent activity'
      icon='clock'
      aside={
        <Button
          size='sm'
          variant='ghost'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'View all'}
        </Button>
      }
    >
      <Item.Group separators>
        {(expanded ? ORDERS : ORDERS.slice(0, 4)).map((row) => (
          <Item
            key={row.id}
            class='shop-item'
            media={
              <Avatar name={row.customer} data-color={row.avatar} size='sm' aria-hidden='true' />
            }
            title={row.customer}
            description={`${row.id} · ${ORDER_STATUS[row.status].label}`}
            time={row.date.split(', ')[1]}
          />
        ))}
      </Item.Group>
    </Widget>
  );
}

function OrderSummary({ amount, tracking }: { amount: number; tracking: string }) {
  return (
    <StatsGrid columns={2} class='shop-order-summary'>
      <StatsGrid.Card
        label='Amount'
        value={money(amount)}
        badge={
          <IconButton
            label='Edit discount'
            variant='outline'
            icon={<Icon name='pencil' size={16} />}
            onClick={() => document.getElementById('discount')?.focus()}
          />
        }
      />
      <StatsGrid.Card
        label='Tracking'
        value={tracking || 'Not set'}
        badge={
          <IconButton
            label='Edit tracking'
            variant='outline'
            icon={<Icon name='pencil' size={16} />}
            onClick={() => document.getElementById('tracking')?.focus()}
          />
        }
      />
    </StatsGrid>
  );
}

function OrderShortcuts({ id }: { id: string }) {
  const focus = (field: string) => () => document.getElementById(field)?.focus();
  return (
    <ActionBar
      class='shop-shortcuts'
      count='1 selected'
      label={`Shortcuts for ${id}`}
      main={<IconButton icon={<Icon name='plus' />} label='Add a note' onClick={focus('note')} />}
    >
      <IconButton
        variant='ghost'
        icon={<Icon name='filter' />}
        label='Filter orders'
        onClick={focus('order-search')}
      />
      <IconButton
        variant='ghost'
        icon={<Icon name='mail' />}
        label='Edit customer email'
        onClick={focus('email')}
      />
      <IconButton
        variant='ghost'
        icon={<Icon name='truck' />}
        label='Edit tracking number'
        onClick={focus('tracking')}
      />
      <IconButton
        variant='ghost'
        icon={<Icon name='tag' />}
        label='Edit discount code'
        onClick={focus('discount')}
      />
    </ActionBar>
  );
}

/** Keep each draft through filtering and changes of selection. Saves live only in the preview. */
export function OrderEditor({ order, reviewPayments }: EditorProps) {
  const [saved, setSaved] = useState<Record<string, Shipping>>({});
  const [drafts, setDrafts] = useState<Record<string, Shipping>>({});
  if (!order) return null;
  const { id, customer, city } = order;
  const value = drafts[id] ?? saved[id] ?? initialShipping(order);
  const change = (fields: Partial<Shipping>) =>
    setDrafts({ ...drafts, [id]: { ...value, ...fields } });
  const discard = () => {
    const remaining = { ...drafts };
    delete remaining[id];
    setDrafts(remaining);
  };
  const expired = value.discount.trim().toUpperCase() === 'AUTUMN24';
  return (
    <div class='shop-editor'>
      <DetailLayout class='shop-detail'>
        <DetailLayout.Main>
          <form
            key={id}
            aria-label={`Edit order ${id}`}
            onSubmit={(event) => {
              event.preventDefault();
              if (expired) {
                event.currentTarget.querySelector<HTMLInputElement>('#discount')?.focus();
                return;
              }
              setSaved({ ...saved, [id]: value });
              discard();
            }}
          >
            <Card class='shop-widget'>
              <Card.Header>
                <Avatar class='shop-editor-avatar' name={customer} size='lg' aria-hidden='true' />
                <h2 class='ns-card__title'>
                  <span class='shop-order-prefix'>Order</span>
                  {' ' + id}
                </h2>
                <span class='shop-editor-status'>
                  <Badge variant={ORDER_STATUS[order.status].variant}>
                    {ORDER_STATUS[order.status].label}
                  </Badge>
                  <strong>{money(order.total)}</strong>
                </span>
                <Card.Description>
                  {customer} · {city}
                  <span class='shop-editor-total'>{' · ' + money(order.total)}</span>
                </Card.Description>
                <OrderSummary amount={order.total} tracking={value.tracking} />
              </Card.Header>
              <Card.Body>
                <FieldGroup legend='Customer' class='shop-shipping'>
                  <FormField label='Customer email' name='email' required>
                    <Input
                      type='email'
                      id='email'
                      required
                      value={value.email}
                      onInput={(e) => change({ email: e.currentTarget.value })}
                    />
                  </FormField>
                  <FormField label='Shipping method' name='method'>
                    <Select
                      id='method'
                      options={[
                        { value: 'standard', label: 'Standard' },
                        { value: 'express', label: 'Express' },
                      ]}
                      value={value.method}
                      onChange={(e) => change({ method: e.currentTarget.value })}
                    />
                  </FormField>
                </FieldGroup>
                <FieldGroup legend='Shipping' class='shop-shipping'>
                  <FormField
                    label='Tracking number'
                    name='tracking'
                    helpText='Use the number from the carrier.'
                  >
                    <Input
                      id='tracking'
                      aria-describedby='tracking-description'
                      value={value.tracking}
                      onInput={(e) => change({ tracking: e.currentTarget.value })}
                    />
                  </FormField>
                  <FormField
                    label='Discount code'
                    name='discount'
                    error={expired
                      ? 'This code expired. Remove it or enter another code.'
                      : undefined}
                  >
                    <Input
                      id='discount'
                      error={expired}
                      aria-describedby={expired ? 'discount-error' : undefined}
                      value={value.discount}
                      onInput={(e) => change({ discount: e.currentTarget.value })}
                    />
                  </FormField>
                  <FormField
                    class='shop-note'
                    label='Internal note'
                    name='note'
                    counter={`${value.note.length} / 500`}
                  >
                    <Textarea
                      id='note'
                      rows={2}
                      maxLength={500}
                      aria-describedby='note-counter'
                      placeholder='Only your team can read this.'
                      value={value.note}
                      onInput={(e) => change({ note: e.currentTarget.value })}
                    />
                  </FormField>
                </FieldGroup>
                <FieldGroup legend='Notifications'>
                  <Switch
                    checked={value.notify}
                    onChange={(e) => change({ notify: e.currentTarget.checked })}
                  >
                    Email a shipping confirmation
                  </Switch>
                  <Switch
                    checked={value.priority}
                    onChange={(e) => change({ priority: e.currentTarget.checked })}
                  >
                    Mark as priority
                  </Switch>
                </FieldGroup>
              </Card.Body>
              <Card.Footer class='shop-buttons'>
                <span role='status' class='shop-sub'>
                  {drafts[id] ? 'Unsaved changes' : saved[id] && 'Saved in this preview.'}
                </span>
                <Button variant='ghost' onClick={discard}>Cancel</Button>
                <Button type='submit' icon={<Icon name='check' size={18} />} iconPosition='right'>
                  Save changes
                </Button>
              </Card.Footer>
            </Card>
          </form>
        </DetailLayout.Main>
        <DetailLayout.Aside>
          <Alert
            title='Importing marketplace orders'
            icon={<Icon name='package' />}
          >
            214 of 314 · About 2 minutes left
            <Progress label='Marketplace orders' value={214} max={314} />
          </Alert>
          <Alert
            variant='warning'
            icon={
              <>
                <Icon name='alert-triangle' />
                <span class='shop-unpaid'>
                  {unpaid.map((row) => (
                    <Avatar key={row.id} name={row.customer} data-color={row.avatar} />
                  ))}
                  <Avatar
                    name='Other unpaid orders'
                    initials={'+' + (ORDER_COUNTS.awaiting - unpaid.length)}
                    data-color='3'
                  />
                </span>
              </>
            }
            title={`${ORDER_COUNTS.awaiting} orders are awaiting payment`}
            description='Review the unpaid orders before you ship them.'
            action={<Button variant='ghost' onClick={reviewPayments}>Review orders</Button>}
          />
          <RecentActivity />
        </DetailLayout.Aside>
      </DetailLayout>
      <OrderShortcuts id={id} />
    </div>
  );
}
