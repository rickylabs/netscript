import { useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Alert } from '../../../packages/fresh-ui/registry/components/ui/alert.tsx';
import { Avatar } from '../../../packages/fresh-ui/registry/components/ui/avatar.tsx';
import { Button } from '../../../packages/fresh-ui/registry/components/ui/button.tsx';
import { Card } from '../../../packages/fresh-ui/registry/components/ui/card.tsx';
import { Checkbox } from '../../../packages/fresh-ui/registry/components/ui/checkbox.tsx';
import { FieldGroup } from '../../../packages/fresh-ui/registry/components/ui/form-field.tsx';
import { Input } from '../../../packages/fresh-ui/registry/components/ui/input.tsx';
import { Progress } from '../../../packages/fresh-ui/registry/components/ui/progress.tsx';
import { Select } from '../../../packages/fresh-ui/registry/components/ui/select.tsx';
import { Switch } from '../../../packages/fresh-ui/registry/components/ui/switch.tsx';
import { Textarea } from '../../../packages/fresh-ui/registry/components/ui/textarea.tsx';
import { activity, type Order } from './data.ts';

const shipping = ['Express · 1–2 business days', 'Standard · 3–5 business days', 'Pickup'].map(
  (label) => ({ label, value: label }),
);

function initial(order: Order) {
  const shipped = order.state === 'shipped';
  return {
    email: order.email,
    method: shipping[0].value,
    tracking: shipped ? '1Z 999 AA1 01 2345 6784' : '',
    discount: shipped ? 'AUTUMN24' : '',
    note: '',
    notify: true,
    priority: false,
  };
}
export type Details = ReturnType<typeof initial>;

export function OrderForm(
  { order, tonal, saved, save }: {
    order: Order;
    tonal: boolean;
    saved?: Details;
    save: (fields: Details) => void;
  },
) {
  const defaults = saved ?? initial(order);
  const [draft, set] = useState(defaults);
  const [notice, report] = useState('');
  const update = (fields: Partial<Details>) => {
    set({ ...draft, ...fields });
    report('');
  };
  const expired = draft.discount.trim().toUpperCase() === 'AUTUMN24';
  const Notification = tonal ? Checkbox : Switch;
  return (
    <Card class='nw-order' id='nw-order'>
      <div class='nw-person'>
        {tonal && <Avatar name={order.customer} aria-hidden='true' />}
        <div>
          <h2>Order {order.id}</h2>
          <p>{order.customer} · {order.channel} · {order.total}</p>
        </div>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (expired) {
            event.currentTarget.querySelector<HTMLInputElement>('[name=discount]')?.focus();
            report('Check the discount code.');
            return;
          }
          save(draft);
          report('Changes saved.');
        }}
        onReset={(event) => {
          event.preventDefault();
          set(defaults);
          report('Changes discarded.');
        }}
      >
        <FieldGroup legend='Customer'>
          <label class='nw-field'>
            <span>{tonal ? 'Customer email' : 'Email'}</span>
            <Input
              type='email'
              required
              value={draft.email}
              onInput={(e) => update({ email: e.currentTarget.value })}
            />
            {!tonal && <Icon name='chevron-right' size={14} />}
          </label>
          <label class='nw-field'>
            <span>Shipping method</span>
            <Select
              options={shipping}
              value={draft.method}
              onChange={(e) => update({ method: e.currentTarget.value })}
            />
            <Icon name={tonal ? 'chevron-down' : 'chevron-right'} size={tonal ? 20 : 14} />
          </label>
        </FieldGroup>
        <FieldGroup legend='Shipping'>
          <div>
            <label class='nw-field'>
              <span>Tracking number</span>
              <Input
                value={draft.tracking}
                onInput={(e) => update({ tracking: e.currentTarget.value })}
              />
            </label>
            {tonal && <small>Paste the carrier tracking ID.</small>}
          </div>
          <div>
            <label class='nw-field' data-error={expired}>
              <span>Discount code</span>
              <Input
                name='discount'
                aria-describedby={expired ? 'nw-error' : undefined}
                error={expired}
                value={draft.discount}
                onInput={(e) => update({ discount: e.currentTarget.value })}
              />
              {expired && <Icon name='circle-alert' size={tonal ? 22 : 16} />}
            </label>
            {expired && (
              <small id='nw-error'>This code expired on Oct 15. Remove it or choose another.</small>
            )}
          </div>
          <div class='nw-note'>
            <label class='nw-field'>
              <span>Internal note</span>
              <Textarea
                rows={tonal ? 3 : 1}
                maxLength={500}
                value={draft.note}
                onInput={(e) => update({ note: e.currentTarget.value })}
                placeholder={tonal
                  ? 'Visible to your team only. The customer never sees this note.'
                  : 'Visible to your team only'}
              />
            </label>
            {tonal && <small>Optional · {draft.note.length} / 500</small>}
          </div>
        </FieldGroup>
        <FieldGroup legend='Notifications'>
          <Notification
            checked={draft.notify}
            onChange={(e) => update({ notify: e.currentTarget.checked })}
          >
            {tonal ? 'Email the customer a shipping confirmation' : 'Email shipping confirmation'}
          </Notification>
          <Switch
            checked={draft.priority}
            onChange={(e) => update({ priority: e.currentTarget.checked })}
            description={tonal
              ? 'Priority orders are picked first and ship the same day.'
              : undefined}
          >
            Mark as priority
          </Switch>
        </FieldGroup>
        <div class='nw-actions'>
          <span role='status'>{notice}</span>
          <Button variant={tonal ? 'ghost' : 'outline'} type='reset'>Cancel</Button>
          <Button type='submit'>{tonal ? 'Save changes' : 'Save Changes'}</Button>
        </div>
      </form>
    </Card>
  );
}

export function Updates({ tonal, review }: { tonal: boolean; review: () => void }) {
  const [expanded, expand] = useState(false);
  const [dismissed, dismiss] = useState(false);
  return (
    <aside id='nw-updates' aria-label='Order updates'>
      {tonal && (
        <Card class='nw-import'>
          <div class='nw-person'>
            <span class='nw-symbol'>
              <Icon name='package' size={22} />
            </span>
            <div>
              <h2>Importing marketplace orders</h2>
              <p>214 of 314 · about 2 min left</p>
            </div>
          </div>
          <Progress label='Marketplace orders' value={214} max={314} />
        </Card>
      )}
      {!dismissed && (
        <Alert
          variant='warning'
          title='3 wholesale orders are waiting on payment'
          icon={<Icon name='alert-triangle' size={tonal ? 20 : 16} />}
          action={
            <>
              {tonal && <Button variant='ghost' onClick={() => dismiss(true)}>Dismiss</Button>}
              <Button variant={tonal ? 'secondary' : 'link'} onClick={review}>
                {tonal ? 'Review orders' : 'Review Orders'}
              </Button>
            </>
          }
        >
          Invoices older than 14 days are cancelled automatically on Nov 1.
        </Alert>
      )}
      <section class='nw-activity'>
        <header>
          <h2>{tonal ? 'Recent activity' : 'Activity'}</h2>
          <Button variant='link' aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? 'Show less' : tonal ? 'View all' : 'See All'}
          </Button>
        </header>
        <ul>
          {activity.slice(0, expanded ? activity.length : 4).map(([name, detail, time]) => (
            <li key={detail} class='nw-person'>
              <Avatar name={name} aria-hidden='true' />
              <div>
                <strong>{name}</strong>
                <small>{detail}</small>
              </div>
              <small>{time}</small>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
