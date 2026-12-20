import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, IconProvider, useIconSet } from '@netscript/fresh-ui/primitives';
import { ActionBar } from '../../../packages/fresh-ui/registry/components/ui/action-bar.tsx';
import { Avatar } from '../../../packages/fresh-ui/registry/components/ui/avatar.tsx';
import { DesktopWindowChrome } from '../../../packages/fresh-ui/registry/components/ui/desktop-window-chrome.tsx';
import { Button } from '../../../packages/fresh-ui/registry/components/ui/button.tsx';
import { Input } from '../../../packages/fresh-ui/registry/components/ui/input.tsx';
import { Select } from '../../../packages/fresh-ui/registry/components/ui/select.tsx';
import { SidebarShell } from '../../../packages/fresh-ui/registry/components/ui/sidebar-shell.tsx';
import { ToggleGroup } from '../../../packages/fresh-ui/registry/components/ui/toggle-group.tsx';
import SidebarToggle from '../../../packages/fresh-ui/registry/islands/SidebarToggle.tsx';
import { shopIconSet } from '../../docs-site/fresh-ui/screens/icons.ts';
import { fulfillment, type Order, orders, states, tabs } from './data.ts';
import { type Details, OrderForm, Updates } from './details.tsx';
import { Metrics } from './metrics.tsx';
import { OrderTable } from './table.tsx';

// These links lead to the other live shop examples on the documentation site.
function screenHref(screen: string, part?: string) {
  if (screen === 'northwind') return '#nw-content';
  const query = new URLSearchParams({
    component: screen,
    theme: document.documentElement.dataset.theme!,
    scheme: document.documentElement.dataset.scheme!,
  });
  if (part) query.set('part', part);
  return 'https://rickylabs.github.io/netscript/assets/fresh-ui/screens/?' + query;
}

const channels = [['Online store', '1,904'], ['Wholesale', '412'], ['Marketplace', '866']];
const statuses = [
  { value: '', label: 'Status' },
  ...Object.entries(states).map(([value, [label]]) => ({ value, label })),
];
const periods = [30, 7].map((days) => ({ value: String(days), label: 'Last ' + days + ' days' }));

function download(rows: Order[]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }),
  );
  link.download = 'orders.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

export function Northwind() {
  const base = useIconSet();
  const icons = useMemo(() => shopIconSet(base), [base]);
  const tonal = document.documentElement.dataset.theme === 'tonal';
  const macWindow = new URLSearchParams(location.search).get('window') === 'macos';
  const [query, search] = useState('');
  const [tab, filter] = useState('all');
  const [status, restrict] = useState('');
  const [period, range] = useState('30');
  const phone = useMemo(() => matchMedia('(max-width: 740px)'), []);
  const [compact, setCompact] = useState(phone.matches);
  useEffect(() => {
    const resize = () => setCompact(phone.matches);
    phone.addEventListener('change', resize);
    return () => phone.removeEventListener('change', resize);
  }, [phone]);
  const [extra, show] = useState(0);
  const limit = (compact ? 3 : 6) + extra;
  const [editing, edit] = useState(false);
  const [copyResult, reportCopy] = useState('');
  const [filters, toggle] = useState(false);
  const [selected, select] = useState<string | undefined>('SO-10480');
  const [saved, save] = useState<Record<string, Details>>({});
  const [added, add] = useState<Order[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const all = [...added, ...orders].map((row) => ({
    ...row,
    email: saved[row.id]?.email ?? row.email,
  }));

  const matches = all.filter((row) =>
    (tab === 'all' || fulfillment(row.state) === tab) && (!status || status === row.state) &&
    row.daysAgo < Number(period) &&
    [row.customer, row.id, row.channel, row.email, states[row.state][0]].some((value) =>
      value.toLowerCase().includes(query.trim().toLowerCase())
    )
  );
  const rows = matches.slice(0, limit);
  const order = rows.find((row) => row.id === selected);
  const reveal = (selector: string) =>
    requestAnimationFrame(() => {
      const section = document.querySelector<HTMLElement>(selector);
      section?.scrollIntoView({ block: 'nearest' });
      section?.querySelector<HTMLElement>('input,button')?.focus({ preventScroll: true });
    });
  function reset() {
    search('');
    filter('all');
    restrict('');
    range('30');
    show(0);
  }
  function open(id: string) {
    select(id);
    edit(true);
    reveal('#nw-order');
  }
  function showUpdates() {
    edit(false);
    reveal('#nw-updates');
  }
  function review() {
    reset();
    restrict('waiting');
    toggle(true);
    reveal('.nw-table');
  }
  const find = (placeholder: string) => (
    <Input
      type='search'
      aria-label={placeholder}
      placeholder={placeholder}
      value={query}
      onInput={(e) => search(e.currentTarget.value)}
      iconStart={<Icon name='search' size={tonal ? 24 : 16} />}
    />
  );
  const create = () => dialog.current?.showModal();
  const navigation = [{
    label: 'Store',
    items: [
      {
        label: tonal ? 'Home' : 'Overview',
        icon: <Icon name='layout-grid' />,
        href: screenHref('overview'),
      },
      {
        label: 'Orders',
        icon: <Icon name='package' />,
        href: screenHref('northwind'),
        count: tonal ? undefined : '214',
      },
      {
        label: 'Customers',
        icon: <Icon name='users' />,
        href: screenHref('components', 'customer'),
      },
      { label: 'Products', icon: <Icon name='tag' />, href: screenHref('components', 'products') },
      {
        label: 'Analytics',
        icon: <Icon name='chart' />,
        href: screenHref('overview', 'analytics'),
      },
    ].map((item) => ({ ...item, marker: false })),
  }];
  const facets = (
    <div class='nw-facets'>
      <label>
        <Select
          aria-label='Order status'
          options={statuses}
          value={status}
          onChange={(e) => restrict(e.currentTarget.value)}
        />
        <Icon name='chevron-down' />
      </label>
      <label>
        <Icon name='check' />
        <Select
          aria-label='Date range'
          options={periods}
          value={period}
          onChange={(e) => range(e.currentTarget.value)}
        />
        <Icon name='chevron-down' />
      </label>
    </div>
  );
  return (
    <IconProvider iconSet={icons}>
      <SidebarShell
        class='nw'
        contentId='nw-content'
        navLabel='Northwind'
        pathname={screenHref('northwind')}
        navigation={navigation}
        brand={tonal
          ? (
            <a class='nw-panel' href={screenHref('overview')} aria-label='Store overview'>
              <Icon name='menu' size={22} />
            </a>
          )
          : (
            <div class='nw-brand'>
              {macWindow && (
                <div aria-hidden='true' inert>
                  <DesktopWindowChrome
                    title='Northwind'
                    platform='macos'
                    actions={['close', 'hide', 'show']}
                    disabled
                  />
                </div>
              )}
              <h2>
                <span class='nw-symbol'>
                  <Icon name='package' size={16} />
                </span>Northwind
              </h2>
              {find('Search')}
            </div>
          )}
        footer={!tonal && (
          <>
            <div class='nw-channels'>
              <h3>Channels</h3>
              {channels.map(([label, count]) => (
                <button
                  type='button'
                  key={label}
                  onClick={() => {
                    reset();
                    search(label);
                  }}
                >
                  {label}
                  <small>{count}</small>
                </button>
              ))}
            </div>
            <div class='nw-person'>
              <Avatar name='Maya Rossi' />
              <span>
                <strong>Maya Rossi</strong>
                <small>Store admin</small>
              </span>
            </div>
          </>
        )}
        topbarStart={<SidebarToggle openLabel='Open navigation' closeLabel='Close navigation' />}
        search={tonal && (
          <>
            {find(compact ? 'Search orders' : 'Search orders, customers, products')}
            <Avatar name='Maya Rossi' />
          </>
        )}
        topbarEnd={tonal && (
          <Button
            aria-label='Notifications'
            size='icon'
            variant='secondary'
            onClick={showUpdates}
          >
            <Icon name='bell' size={24} />
          </Button>
        )}
      >
        <div class='nw-page'>
          <header class='nw-heading'>
            <div>
              <h1>Orders</h1>
              <p>
                {tonal
                  ? 'Fulfilment, payments, and refunds across every sales channel.'
                  : '3,182 orders in the last 30 days'}
              </p>
            </div>
            <div class='nw-actions'>
              {!tonal && (
                <Button
                  variant='outline'
                  aria-expanded={filters}
                  icon={<Icon name='filter' size={16} />}
                  onClick={() => toggle(!filters)}
                >
                  Filter
                </Button>
              )}
              <Button
                variant='outline'
                icon={<Icon name='download' size={tonal ? 18 : 16} />}
                onClick={() => download(matches)}
              >
                Export
              </Button>
              {!tonal && (
                <Button icon={<Icon name='plus' size={16} />} onClick={create}>New Order</Button>
              )}
            </div>
          </header>
          <Metrics tonal={tonal} />
          <div class='nw-tools'>
            <ToggleGroup
              variant='segmented'
              label='Fulfilment'
              items={tabs}
              value={[tab]}
              onValueChange={([value]) => {
                filter(value ?? 'all');
                restrict('');
              }}
            />
            {!tonal && find('Search orders')}
            {(tonal || filters) && facets}
          </div>
          <section class='nw-list'>
            <OrderTable {...{ rows, tonal, selected, select, open }} />
            {(tonal || compact) && (
              <div class='nw-more'>
                <small>
                  Showing {rows.length} of {query || status || period !== '30'
                    ? matches.length
                    : tabs.find((item) => item.value === tab)?.count}
                </small>
                {matches.length > limit && (
                  <Button
                    variant='secondary'
                    onClick={() => show(extra + (compact ? 3 : 6))}
                    icon={<Icon name='chevron-down' size={16} />}
                  >
                    Load more
                  </Button>
                )}
                {(query || status || tab !== 'all' || period !== '30') && (
                  <Button variant='ghost' onClick={reset}>Clear filters</Button>
                )}
              </div>
            )}
          </section>
          <div class='nw-details'>
            {order
              ? (
                <div class='nw-editor'>
                  {compact && (
                    <Button
                      variant='secondary'
                      aria-expanded={editing}
                      aria-controls='nw-order'
                      onClick={() => edit(!editing)}
                      icon={<Icon name={editing ? 'chevron-up' : 'chevron-down'} />}
                    >
                      {editing ? 'Hide' : 'Edit'} {order.id} · {order.customer}
                    </Button>
                  )}
                  <div hidden={compact && !editing}>
                    <OrderForm
                      key={order.id}
                      {...{ order, tonal }}
                      saved={saved[order.id]}
                      save={(details) => save({ ...saved, [order.id]: details })}
                    />
                  </div>
                </div>
              )
              : <p>Select an order to see its details.</p>}
            {compact && editing && order && (
              <Button variant='ghost' onClick={showUpdates}>Show order updates</Button>
            )}
            <div hidden={Boolean(compact && editing && order)}>
              <Updates {...{ tonal, review }} />
            </div>
          </div>
          {tonal && (
            <ActionBar
              label='Order actions'
              main={
                <Button size='icon' aria-label='New order' onClick={create}>
                  <Icon name='plus' size={28} />
                </Button>
              }
            >
              <Button
                size='icon'
                variant='ghost'
                aria-label='Filter orders'
                onClick={() => reveal('.nw-tools')}
              >
                <Icon name='filter' />
              </Button>
              <Button
                size='icon'
                variant='ghost'
                aria-label='Export orders'
                onClick={() => download(matches)}
              >
                <Icon name='download' />
              </Button>
              <Button
                size='icon'
                variant='ghost'
                aria-label='Copy order number'
                disabled={!order}
                onClick={async () => {
                  if (!order) return;
                  try {
                    await navigator.clipboard.writeText(order.id);
                    reportCopy('Copied ' + order.id);
                  } catch {
                    reportCopy('Order number ' + order.id);
                  }
                }}
              >
                <Icon name='copy' />
              </Button>
              <Button
                size='icon'
                variant='ghost'
                aria-label='Order details'
                disabled={!order}
                onClick={() => order && open(order.id)}
              >
                <Icon name='ellipsis' />
              </Button>
            </ActionBar>
          )}
          <span class='sr-only' role='status'>{copyResult}</span>
          <dialog ref={dialog} aria-labelledby='nw-new'>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const id = 'SO-' + (10483 + added.length);
                add([{
                  id,
                  customer: String(data.get('name')),
                  email: String(data.get('email')),
                  state: 'waiting',
                  date: 'Today',
                  daysAgo: 0,
                  total: '$0.00',
                  channel: 'Online store',
                }, ...added]);
                e.currentTarget.reset();
                dialog.current?.close();
                reset();
                open(id);
              }}
            >
              <h2 id='nw-new'>New order</h2>
              <label>
                Customer<Input name='name' required />
              </label>
              <label>
                Email<Input name='email' type='email' required />
              </label>
              <div class='nw-actions'>
                <Button variant='ghost' onClick={() => dialog.current?.close()}>Cancel</Button>
                <Button type='submit'>Create order</Button>
              </div>
            </form>
          </dialog>
        </div>
      </SidebarShell>
    </IconProvider>
  );
}
