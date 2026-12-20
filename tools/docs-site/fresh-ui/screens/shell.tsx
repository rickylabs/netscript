import type { ComponentProps } from 'preact';
import { useMemo } from 'preact/hooks';
import { Icon, type IconName, IconProvider, useIconSet } from '@netscript/fresh-ui/primitives';
import { Avatar } from '@app/components/ui/avatar.tsx';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { Item } from '@app/components/ui/item.tsx';
import { Pagination } from '@app/components/ui/pagination.tsx';
import {
  ResponsiveTable,
  type ResponsiveTableColumn,
} from '@app/components/ui/responsive-table.tsx';
import { Search } from '@app/components/ui/search.tsx';
import { SidebarShell } from '@app/components/ui/sidebar-shell.tsx';
import SidebarToggle from '@app/islands/SidebarToggle.tsx';
import { shopIconSet } from './icons.ts';
import { money, ORDER_COUNTS, ORDER_STATUS, type ShopOrder } from './shop.ts';

/** What a component of the registry accepts as content. */
type Content = ComponentProps<typeof Card>['children'];

/** Screen links use the preview query, so a full-page preview navigates the same way. */
export function screenHref(screen: string, part?: string): string {
  return `?component=${screen}${part ? `&part=${part}` : ''}`;
}

/** Ask the preview host to show another screen; it keeps the builder's screen tabs in sync. */
export function navigate(screen: string): void {
  dispatchEvent(new CustomEvent('ns-preview-navigate', { detail: screen }));
}

const item = (
  screen: string,
  label: string,
  icon: IconName,
  { part, count }: { part?: string; count?: number } = {},
) => ({
  href: screenHref(screen, part),
  label,
  icon: <Icon name={icon} size={16} />,
  count: count === undefined ? undefined : String(count),
});

/** Every entry leads to a screen of the preview, or to the part of a screen that shows it. */
const NAVIGATION = [
  {
    label: 'Shop',
    items: [
      item('overview', 'Overview', 'layout-grid'),
      item('orders', 'Orders', 'package', { count: ORDER_COUNTS.awaiting }),
      item('components', 'Products', 'tag', { part: 'products' }),
      item('components', 'Customers', 'users', { part: 'customer' }),
      item('components', 'Delivery', 'truck', { part: 'delivery' }),
    ],
  },
  {
    label: 'Design',
    items: [
      item('components', 'Components', 'layers'),
      item('command', 'Search', 'search'),
    ],
  },
];

/** Person with a picture, as in the footer of the sidebar, a table row or a list. */
export function Person({ name, detail }: { name: string; detail: Content }) {
  return (
    <span class='shop-person'>
      <Avatar name={name} size='sm' aria-hidden='true' />
      <span>
        <strong>{name}</strong>
        <small>{detail}</small>
      </span>
    </span>
  );
}

const BRAND = (
  <span class='shop-brand'>
    <span class='shop-mark' aria-hidden='true'>A</span>
    <span data-part='brand-name'>Acme</span>
  </span>
);

/** The frame of the shop. The theme decides where the navigation and the search stand. */
export function ShopShell(
  { active, children }: {
    active: 'overview' | 'orders' | 'components' | 'command';
    children: Content;
  },
) {
  const base = useIconSet();
  const iconSet = useMemo(() => shopIconSet(base), [base]);
  return (
    <IconProvider iconSet={iconSet}>
      <SidebarShell
        class='shop-app'
        pathname={screenHref(active)}
        contentId='shop-content'
        navLabel='Acme'
        navigation={NAVIGATION}
        brand={BRAND}
        footer={<Person name='Nora Keller' detail='Owner' />}
        topbarStart={<SidebarToggle openLabel='Open navigation' closeLabel='Close navigation' />}
        search={
          <Search
            class='shop-search'
            placeholder='Search'
            aria-label='Search orders, customers and commands'
            onOpen={() => navigate('command')}
          />
        }
        topbarEnd={
          <>
            <Button variant='ghost' size='icon' aria-label='Notifications'>
              <Icon name='bell' size={16} />
            </Button>
            <Button variant='ghost' size='icon' aria-label='Settings'>
              <Icon name='settings' size={16} />
            </Button>
          </>
        }
      >
        {children}
      </SidebarShell>
    </IconProvider>
  );
}

/** One widget of a page: a card with an icon, a title and an action beside it. */
export function Widget(
  { id, title, icon, aside, footer, wide, flush, children }: {
    id?: string;
    title: string;
    icon: IconName;
    /** At the end of the title row. */
    aside?: Content;
    /** Buttons below the content. */
    footer?: Content;
    /** Takes two of three columns, the whole row, or the whole row only where there are two columns. */
    wide?: boolean | 'all' | 'of-two';
    /** The content reaches the edges, as a table does. */
    flush?: boolean;
    children: Content;
  },
) {
  return (
    <Card id={id} class='shop-widget' data-wide={wide || undefined}>
      <Card.Header>
        <h2 class='ns-card__title shop-title'>
          <Icon name={icon} size={16} />
          {title}
        </h2>
        {aside && <Card.Action>{aside}</Card.Action>}
      </Card.Header>
      {flush ? children : <Card.Body>{children}</Card.Body>}
      {footer && <Card.Footer class='shop-buttons'>{footer}</Card.Footer>}
    </Card>
  );
}

/** Number beside a title. */
export function Count({ children }: { children: Content }) {
  return <Badge variant='muted' dot={false}>{children}</Badge>;
}

/** An amount or a number does not break. An address can. */
const isWord = (value: Content): boolean => typeof value === 'string' && !/\s/.test(value);

/** Label and value in rows, as a description list. */
export function Facts(
  { rows, total }: {
    rows: readonly (readonly [string, Content])[];
    total?: readonly [string, Content];
  },
) {
  return (
    <dl class='shop-facts'>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd class={isWord(value) ? 'shop-num' : undefined}>{value}</dd>
        </div>
      ))}
      {total && (
        <div class='shop-facts__total'>
          <dt>{total[0]}</dt>
          <dd class={isWord(total[1]) ? 'shop-num' : undefined}>{total[1]}</dd>
        </div>
      )}
    </dl>
  );
}

/** A picture for something without a photo: an icon on a quiet or a toned ground. */
export function Tile({ icon, tone = 'muted' }: { icon: IconName; tone?: string }) {
  return (
    <span class='shop-tile' data-tone={tone} aria-hidden='true'>
      <Icon name={icon} size={16} />
    </span>
  );
}

/** Row that leads to the place where its task is solved. */
export function TaskRow(
  { title, detail, icon, tone, href }: {
    title: string;
    detail: string;
    icon: IconName;
    tone: string;
    href: string;
  },
) {
  return (
    <Item
      class='shop-item'
      media={<Tile icon={icon} tone={tone} />}
      title={<a class='shop-cover' href={href}>{title}</a>}
      description={detail}
      chevron
    />
  );
}

/** Orders table of the overview and the orders screen. A phone shows each row as a small card. */
export function OrderTable({ rows, caption, selection }: {
  rows: readonly ShopOrder[];
  caption: string;
  selection?: {
    ids: ReadonlySet<string>;
    column: ResponsiveTableColumn<ShopOrder>;
  };
}) {
  return (
    <ResponsiveTable
      class={selection && 'shop-orders'}
      caption={caption}
      captionHidden
      rows={rows}
      getRowKey={(row) => row.id}
      isRowSelected={selection && ((row) => selection.ids.has(row.id))}
      columns={[
        ...(selection ? [selection.column] : []),
        {
          key: 'customer',
          class: 'shop-customer',
          label: 'Customer',
          priority: 'primary',
          cell: (row) => (
            <Person
              name={row.customer}
              detail={<a href={screenHref('order')}>{row.id}</a>}
            />
          ),
        },
        {
          key: 'city',
          class: 'shop-city',
          label: 'City',
          priority: 'tertiary',
          cell: (row) => row.city,
        },
        {
          key: 'status',
          class: 'shop-status',
          label: 'Status',
          cell: (row) => {
            const { label, variant, icon } = ORDER_STATUS[row.status];
            return <Badge variant={variant} iconStart={<Icon name={icon} />}>{label}</Badge>;
          },
        },
        {
          key: 'date',
          class: 'shop-date',
          label: 'Date',
          priority: 'tertiary',
          cell: (row) => row.date,
        },
        {
          key: 'total',
          class: 'shop-total',
          label: 'Total',
          align: 'end',
          cell: (row) => money(row.total),
        },
      ]}
    />
  );
}

/** Page numbers below a table. */
export function Pages(
  { label, meta, href, last }: { label: string; meta: string; href: string; last: number },
) {
  return (
    <Pagination aria-label={label}>
      <Pagination.Meta>{meta}</Pagination.Meta>
      <Pagination.Actions>
        <Pagination.Link type='previous' disabled>
          <span class='shop-long'>Previous</span>
        </Pagination.Link>
        {[1, 2, 3].filter((page) => page <= last).map((page) => (
          <Pagination.Link key={page} href={href} current={page === 1}>{page}</Pagination.Link>
        ))}
        {last > 4 && <Pagination.Ellipsis />}
        {last > 3 && <Pagination.Link href={href}>{last}</Pagination.Link>}
        <Pagination.Link type='next' href={href} disabled={last < 2}>
          <span class='shop-long'>Next</span>
        </Pagination.Link>
      </Pagination.Actions>
    </Pagination>
  );
}
