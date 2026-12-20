import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ActionMenu } from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { ButtonGroup } from '@app/components/ui/button-group.tsx';
import { Calendar } from '@app/components/ui/calendar.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { Checkbox } from '@app/components/ui/checkbox.tsx';
import { AlertDialog } from '@app/components/ui/alert-dialog.tsx';
import { EmptyState } from '@app/components/ui/empty-state.tsx';
import { FormField } from '@app/components/ui/form-field.tsx';
import { IconButton } from '@app/components/ui/icon-button.tsx';
import { InlineNotice } from '@app/components/ui/inline-notice.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { MenuItems } from '@app/components/ui/menu-items.tsx';
import { PageHeader } from '@app/components/ui/page-header.tsx';
import { Progress } from '@app/components/ui/progress.tsx';
import { RadioGroup } from '@app/components/ui/radio-group.tsx';
import { ResponsiveTable } from '@app/components/ui/responsive-table.tsx';
import { Select } from '@app/components/ui/select.tsx';
import { Slider } from '@app/components/ui/slider.tsx';
import { Stepper } from '@app/components/ui/stepper.tsx';
import { Switch } from '@app/components/ui/switch.tsx';
import { Textarea } from '@app/components/ui/textarea.tsx';
import { ToggleGroup } from '@app/components/ui/toggle-group.tsx';
import { money, ORDER_LINES, PRODUCT_COUNTS, PRODUCT_STATUS, PRODUCTS } from './shop.ts';
import { Count, Facts, Pages, Person, screenHref, ShopShell, Tile, Widget } from './shell.tsx';

const choices = (...labels: string[]) => labels.map((label) => ({ value: label, label }));

function OrderSummary() {
  return (
    <Widget
      title='SO-10482'
      icon='package'
      aside={<Badge variant='success' iconStart={<Icon name='check' />}>Paid</Badge>}
      footer={
        <>
          <Button icon={<Icon name='truck' size={16} />}>Ship order</Button>
          <Button variant='outline' icon={<Icon name='printer' size={16} />}>Label</Button>
          <IconButton variant='outline' label='More actions' icon={<Icon name='ellipsis' />} />
        </>
      }
    >
      <Person name='Maya Rossi' detail='4 Dec, 14:32' />
      {ORDER_LINES.map(({ sku, name, quantity, price }) => (
        <div key={sku} class='shop-row'>
          <span class='shop-person'>
            <Tile icon={PRODUCTS.find((product) => product.sku === sku)!.icon} />
            <span>
              <strong>{name}</strong>
              <small>{quantity} × {money(price)}</small>
            </span>
          </span>
          <span class='shop-num'>{money(quantity * price)}</span>
        </div>
      ))}
      <Facts rows={[['Priority delivery', money(10)]]} total={['Total', money(1284)]} />
      <ButtonGroup aria-label='Change the order' size='sm'>
        <Button variant='outline' size='sm'>Edit</Button>
        <Button variant='outline' size='sm'>Copy</Button>
        <Button variant='outline' size='sm'>Refund</Button>
      </ButtonGroup>
    </Widget>
  );
}

function CustomerForm() {
  return (
    <Widget
      id='customer'
      title='Customer'
      icon='user'
      footer={
        <>
          <Button>Save customer</Button>
          <Button variant='outline'>Cancel</Button>
        </>
      }
    >
      <FormField label='Name' name='name'>
        <Input id='name' name='name' defaultValue='Elena García' iconStart={<Icon name='user' />} />
      </FormField>
      <FormField label='Email' name='email' error='Enter a complete email address.'>
        <Input
          id='email'
          name='email'
          defaultValue='elena.garcia'
          error
          aria-invalid='true'
          aria-describedby='email-error'
          iconStart={<Icon name='mail' />}
        />
      </FormField>
      <FormField label='Country' name='country'>
        <Select
          id='country'
          name='country'
          defaultValue='Spain'
          options={choices('France', 'Italy', 'Spain', 'Switzerland')}
        />
      </FormField>
      <FormField
        label='Note'
        name='note'
        helpText='Only your team can read this.'
        counter='33 / 200'
      >
        <Textarea
          id='note'
          name='note'
          rows={2}
          defaultValue='Leaves parcels with the neighbor.'
          aria-describedby='note-description note-counter'
        />
      </FormField>
    </Widget>
  );
}

const SERVICES = [
  ['economy', 'Economy', '2 to 3 days', '$7.00'],
  ['priority', 'Priority', 'Next day', '$10.00'],
  ['courier', 'Courier', 'Today before 18:00', '$24.00'],
  ['pickup', 'Pick up', 'Shop in Geneva', 'Free'],
];

function DeliveryChoice() {
  return (
    <Widget
      id='delivery'
      title='Delivery'
      icon='truck'
      footer={<Button>Save delivery</Button>}
    >
      <RadioGroup
        name='service'
        legend='Service'
        defaultValue='priority'
        options={SERVICES.map(([value, label, description, price]) => ({
          value,
          label: (
            <span class='shop-row'>
              {label}
              <span class='shop-num'>{price}</span>
            </span>
          ),
          description,
        }))}
      />
      <FormField label='Day' name='day'>
        <Select
          id='day'
          name='day'
          defaultValue='Saturday, 5 December'
          options={choices('Saturday, 5 December', 'Monday, 7 December')}
        />
      </FormField>
      <Checkbox defaultChecked>Ask for a signature</Checkbox>
      <Checkbox description='Paper and a card, $4.00'>Wrap as a gift</Checkbox>
    </Widget>
  );
}

const PRODUCT_FILTERS = [
  {
    value: 'all',
    label: 'All',
    count: Object.values(PRODUCT_COUNTS).reduce((sum, count) => sum + count, 0),
    rows: PRODUCTS,
  },
  {
    value: 'active',
    label: 'Active',
    count: PRODUCT_COUNTS.active,
    rows: PRODUCTS.filter(({ status }) => status !== 'draft' && status !== 'out'),
  },
  ...(['draft', 'out'] as const).map((value) => ({
    value,
    label: PRODUCT_STATUS[value].label,
    count: PRODUCT_COUNTS[value],
    rows: PRODUCTS.filter(({ status }) => status === value),
  })),
];

function ProductTable() {
  const [filter, setFilter] = useState('all');
  const { rows, count } = PRODUCT_FILTERS.find(({ value }) => value === filter)!;
  return (
    <Card id='products' class='shop-widget' data-wide>
      <Card.Header class='shop-tools'>
        <h2 class='shop-sr-only'>Products</h2>
        <ToggleGroup
          label='Products by state'
          variant='segmented'
          size='sm'
          items={PRODUCT_FILTERS.map(({ value, label, count }) => ({ value, label, count }))}
          value={[filter]}
          onValueChange={([value]) => setFilter(value ?? 'all')}
        />
        <div class='shop-filters'>
          <Button size='sm' variant='outline' icon={<Icon name='filter' size={16} />}>
            Filter
          </Button>
          <Button size='sm' icon={<Icon name='plus' size={16} />}>Add</Button>
        </div>
      </Card.Header>
      <ResponsiveTable
        caption='Products'
        captionHidden
        rows={rows}
        getRowKey={(product) => product.sku}
        columns={[
          {
            key: 'name',
            label: 'Product',
            priority: 'primary',
            cell: ({ name, sku, icon }) => (
              <span class='shop-person'>
                <Tile icon={icon} />
                <span>
                  <strong>{name}</strong>
                  <small>{sku}</small>
                </span>
              </span>
            ),
          },
          {
            key: 'status',
            label: 'Status',
            cell: (product) => {
              const { label, variant, icon } = PRODUCT_STATUS[product.status];
              return <Badge variant={variant} iconStart={<Icon name={icon} />}>{label}</Badge>;
            },
          },
          {
            key: 'stock',
            label: 'Stock',
            priority: 'tertiary',
            cell: ({ name, stock }) => (
              <span class='shop-stock'>
                <Progress
                  size='sm'
                  label={`Stock of ${name}`}
                  max={60}
                  value={stock}
                />
                <span class='shop-num'>{stock}</span>
              </span>
            ),
          },
          { key: 'price', label: 'Price', align: 'end', cell: ({ price }) => money(price) },
        ]}
      />
      <Card.Footer>
        <Pages
          label='Product pages'
          meta={`${rows.length} of ${count}`}
          href={screenHref('components', 'products')}
          last={Math.ceil(count / PRODUCTS.length)}
        />
      </Card.Footer>
    </Card>
  );
}

function DispatchDays() {
  return (
    <Widget
      title='Dispatch'
      icon='calendar'
      aside={<Count>4 days</Count>}
      footer={<Button variant='outline'>Book a pickup</Button>}
    >
      <Calendar
        mode='range'
        defaultMonth='2026-12-01'
        defaultValue={['2026-12-08', '2026-12-11']}
        today='2026-12-04'
        weekStartsOn={1}
        isDateDisabled={(date) => new Date(date).getUTCDay() === 0 || date === '2026-12-25'}
      />
      <Facts rows={[['Orders', '38'], ['Parcels', '44'], ['Weight', '212 kg']]} />
    </Widget>
  );
}

/** Closed, it stands on the page through `preview.css`. Its button opens it as a real dialog. */
function RefundDialog() {
  const stage = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const still = (value: boolean) =>
    stage.current!.querySelector('dialog')!.toggleAttribute('inert', value);
  // A closed dialog must not take the focus, and an open one needs it at once.
  useLayoutEffect(() => void still(!open), [open]);
  return (
    <div class='shop-widget shop-stage' ref={stage}>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          still(!next);
          setOpen(next);
        }}
        triggerLabel='Open as a dialog'
        title='Refund the cutlery set?'
        description='SO-10476. Noah Baumann gets the money back in 3 to 5 working days.'
        mediaIcon={<Icon name='undo' size='1.25em' />}
        summary={
          <Facts
            rows={[['Paid', money(148)], ['Kept: Stoneware mug set', money(-73)]]}
            total={['Refund', money(75)]}
          />
        }
        cancelLabel='Cancel'
        actionLabel='Refund $75.00'
      >
        <Checkbox defaultChecked>Put the set back in stock</Checkbox>
      </AlertDialog>
    </div>
  );
}

/** Closed, it stands on the page through `preview.css` as a picture. Its button opens a real menu. */
function OrderMenu() {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState(true);
  return (
    <Widget title='SO-10479' icon='package'>
      <div class='shop-still-menu'>
        <ActionMenu.Root open={open} onOpenChange={setOpen}>
          <ActionMenu.Trigger class='ns-btn' data-variant='outline' data-size='md'>
            Actions <Icon name='chevron-down' size={16} />
          </ActionMenu.Trigger>
          <ActionMenu.Content
            class='ns-menu-items__content'
            aria-label='Actions for SO-10479'
            inert={!open}
          >
            <MenuItems
              onClose={() => setOpen(false)}
              items={[
                { id: 'order', kind: 'label', label: 'Order' },
                { id: 'edit', label: 'Edit order', shortcut: 'E' },
                { id: 'print', label: 'Print packing slip', shortcut: 'P' },
                { id: 'copy', label: 'Copy order', shortcut: 'C' },
                {
                  id: 'mine',
                  kind: 'checkbox',
                  label: 'Assign to me',
                  checked: mine,
                  onCheckedChange: setMine,
                },
                { id: 'line', kind: 'separator' },
                { id: 'cancel', label: 'Cancel order', intent: 'destructive', shortcut: 'X' },
              ]}
            />
          </ActionMenu.Content>
        </ActionMenu.Root>
      </div>
      <Person
        name={mine ? 'Nora Keller' : 'Not assigned'}
        detail={mine ? 'Packs this order' : 'Nobody packs this order'}
      />
    </Widget>
  );
}

function Messages() {
  return (
    <Widget
      title='Messages'
      icon='bell'
      aside={<Count>4</Count>}
      footer={
        <Button variant='outline' icon={<Icon name='check' size={16} />}>Mark all as read</Button>
      }
    >
      <InlineNotice variant='success' title='SO-10480 shipped'>
        Aiko Tanaka has the tracking link.
      </InlineNotice>
      <InlineNotice variant='warning' title='Linen apron: 4 left'>
        The shop sells about 11 a day.
      </InlineNotice>
      <InlineNotice
        variant='destructive'
        title='Payment failed'
        actions={<Button size='xs' variant='link'>Try again</Button>}
      >
        Elena García, SO-10477, $56.00.
      </InlineNotice>
      <InlineNotice variant='info' title='Enamel pot: 40 arrive on 9 December'>
        Customers can order it from that day.
      </InlineNotice>
    </Widget>
  );
}

function NotificationSettings() {
  return (
    <Widget title='Notifications' icon='mail'>
      <Switch defaultChecked description='An email for each order'>New orders</Switch>
      <Switch defaultChecked description='When fewer than 5 are left'>Low stock</Switch>
      <Switch defaultChecked description='Immediately, also as a text message'>
        Failed payments
      </Switch>
      <Switch description='Monday at 08:00'>Weekly report</Switch>
    </Widget>
  );
}

function ProductFilter() {
  const [price, setPrice] = useState<readonly number[]>([40, 144]);
  return (
    <Widget
      title='Filters'
      icon='filter'
      aside={<Button size='xs' variant='link'>Reset</Button>}
      footer={<Button>Show 128 products</Button>}
    >
      <span class='shop-row'>
        Price
        <output class='shop-num'>{price.map((value) => `$${value}`).join(' to ')}</output>
      </span>
      <Slider
        label='Price in dollars'
        labels={['Lowest price', 'Highest price']}
        thumbs={2}
        max={200}
        values={price}
        onValuesChange={setPrice}
      />
      <Checkbox defaultChecked>In stock</Checkbox>
      <Checkbox defaultChecked>Almost sold out</Checkbox>
      <Checkbox>Sold out</Checkbox>
      <div class='shop-badges'>
        <Badge dot={false} emphasis='outline' variant='muted'>Kitchen</Badge>
        <Badge dot={false} emphasis='outline' variant='muted'>Handmade</Badge>
        <Badge dot={false} emphasis='outline' variant='muted'>Gifts</Badge>
      </div>
    </Widget>
  );
}

const FILES = [
  ['products.csv', '148 of 231 rows', 64, 'primary'],
  ['customers.csv', '412 rows added', 100, 'success'],
  ['prices.csv', 'Row 69 of 231 has no price', 30, 'destructive'],
] as const;

function FileImport() {
  return (
    <Widget
      title='Import'
      icon='upload'
      footer={
        <>
          <Button variant='outline'>Stop import</Button>
          <Button variant='secondary' loading>Working</Button>
        </>
      }
    >
      {FILES.map(([name, detail, value, variant]) => (
        <div key={name} class='shop-file'>
          <span class='shop-row'>
            <strong>{name}</strong>
            <span class='shop-num'>{value}%</span>
          </span>
          <Progress label={name} value={value} variant={variant} />
          <small>{detail}</small>
        </div>
      ))}
    </Widget>
  );
}

function NewOrder() {
  return (
    <Widget
      title='New order'
      icon='cart'
      footer={
        <>
          <Button iconPosition='right' icon={<Icon name='chevron-right' size={16} />}>
            Continue
          </Button>
          <Button variant='outline'>Back</Button>
        </>
      }
    >
      <Stepper
        aria-label='Order steps'
        steps={[
          { id: 'customer', title: 'Customer', status: 'complete' },
          { id: 'products', title: 'Products', status: 'complete' },
          { id: 'delivery', title: 'Delivery', status: 'current' },
        ]}
      />
      <Facts
        rows={[
          ['2 × Cutlery set', money(150)],
          ['1 × Stoneware mug set', money(73)],
          ['Delivery', money(10)],
        ]}
        total={['Total', money(233)]}
      />
    </Widget>
  );
}

const TEAM = [
  ['Nora Keller', 'Geneva', 'Owner'],
  ['Samir Benali', 'Geneva', 'Manager'],
  ['Ines Lopes', 'Warehouse', 'Packing'],
];

function Team() {
  return (
    <Widget
      title='Team'
      icon='users'
      aside={<Count>{TEAM.length}</Count>}
      footer={
        <Button variant='outline' icon={<Icon name='user-plus' size={16} />}>
          Send invitation
        </Button>
      }
    >
      {TEAM.map(([name, place, role]) => (
        <div key={name} class='shop-row'>
          <Person name={name} detail={place} />
          <Select
            aria-label={`Role of ${name}`}
            defaultValue={role}
            options={choices('Owner', 'Manager', 'Packing')}
          />
        </div>
      ))}
      <FormField label='Invite' name='invite'>
        <Input
          id='invite'
          name='invite'
          type='email'
          placeholder='name@acme.example'
          iconStart={<Icon name='mail' />}
        />
      </FormField>
    </Widget>
  );
}

function Returns() {
  return (
    <Widget title='Returns' icon='undo' wide='of-two'>
      <EmptyState heading='No open returns'>
        <p>New returns appear here.</p>
        <Button variant='outline' icon={<Icon name='plus' size={16} />}>Create a return</Button>
      </EmptyState>
    </Widget>
  );
}

/** Each row shows one component in the states that its properties set. */
function States() {
  const states = [
    { label: 'Normal' },
    { label: 'Error', error: true, 'aria-invalid': true },
    { label: 'Disabled', disabled: true },
  ];
  return (
    <Widget title='States' icon='settings' wide='all'>
      <table class='shop-states'>
        <thead>
          <tr>
            <td />
            {states.map(({ label }) => <th key={label} scope='col'>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope='row'>Buttons</th>
            {states.map(({ label, error, disabled }) => (
              <td key={label} data-label={label}>
                {error ? <span class='shop-sub'>None</span> : (
                  <div class='shop-buttons'>
                    <Button size='sm' disabled={disabled}>Save</Button>
                    <Button size='sm' variant='outline' disabled={disabled}>Print</Button>
                    <Button size='sm' variant='destructive' disabled={disabled}>Delete</Button>
                  </div>
                )}
              </td>
            ))}
          </tr>
          <tr>
            <th scope='row'>Field</th>
            {states.map(({ label, ...state }) => (
              <td key={label} data-label={label}>
                <Input aria-label={`Field, ${label}`} defaultValue='Cutlery set' {...state} />
              </td>
            ))}
          </tr>
          <tr>
            <th scope='row'>Checkbox</th>
            {states.map(({ label, ...state }) => (
              <td key={label} data-label={label}>
                <Checkbox defaultChecked {...state}>In stock</Checkbox>
              </td>
            ))}
          </tr>
          <tr>
            <th scope='row'>Switch</th>
            {states.map(({ label, ...state }) => (
              <td key={label} data-label={label}>
                <Switch defaultChecked {...state}>Online</Switch>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </Widget>
  );
}

/** Everyday tasks of one shop, so each basic component stands where an app would use it. */
function Components() {
  return (
    <ShopShell active='components'>
      <div class='shop-page'>
        <PageHeader
          title='Components'
          description='Everyday tasks in the shop, and the states of the controls'
        />
        <div class='shop-grid'>
          <OrderSummary />
          <CustomerForm />
          <DeliveryChoice />
          <DispatchDays />
          <ProductTable />
          <RefundDialog />
          <OrderMenu />
          <Messages />
          <NotificationSettings />
          <ProductFilter />
          <FileImport />
          <NewOrder />
          <Team />
          <Returns />
          <States />
        </div>
      </div>
    </ShopShell>
  );
}

export const examples = { components: Components };
