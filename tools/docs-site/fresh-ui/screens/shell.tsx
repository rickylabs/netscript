import type { ComponentChildren, ComponentProps } from 'preact';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Badge } from '@app/components/ui/badge.tsx';
import { Breadcrumb } from '@app/components/ui/breadcrumb.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { DataTable } from '@app/components/ui/data-table.tsx';
import { Search } from '@app/components/ui/search.tsx';
import { SidebarShell } from '@app/components/ui/sidebar-shell.tsx';
import SidebarToggle from '@app/islands/SidebarToggle.tsx';
import { money, type NorthwindOrder, ORDER_STATUS } from './northwind.ts';

/** Screen links use the preview query, so a full-page preview navigates the same way. */
export function screenHref(screen: string): string {
  return `?component=${screen}`;
}

/** Ask the preview host to show another screen; it keeps the builder's screen tabs in sync. */
export function navigate(screen: string): void {
  dispatchEvent(new CustomEvent('ns-preview-navigate', { detail: screen }));
}

const NAVIGATION = [
  { screen: 'overview', label: 'Overview', icon: 'globe' },
  { screen: 'orders', label: 'Orders', icon: 'file-text' },
  { screen: 'command', label: 'Search', icon: 'search' },
] as const;

/** The Northwind workspace frame: sidebar navigation, breadcrumb and top-bar actions. */
export function NorthwindShell(
  { active, title, children }: {
    active: 'overview' | 'orders' | 'command';
    title: string;
    children: ComponentProps<typeof SidebarShell>['children'];
  },
) {
  return (
    <SidebarShell
      class='nw-app'
      pathname={screenHref(active)}
      contentId='northwind-content'
      navLabel='Northwind'
      navigation={[{
        label: 'Workspace',
        items: NAVIGATION.map((item) => ({
          href: screenHref(item.screen),
          label: item.label,
          icon: <Icon name={item.icon} size={16} />,
        })),
      }]}
      brand={
        <span class='nw-brand'>
          <span class='nw-mark' aria-hidden='true'>N</span>Northwind
        </span>
      }
      brandBadge={<Badge variant='muted'>Live</Badge>}
      topbarStart={
        <>
          <SidebarToggle openLabel='Open navigation' closeLabel='Close navigation' />
          <Breadcrumb
            items={[{ label: 'Northwind', href: screenHref('overview') }, { label: title }]}
          />
        </>
      }
      topbarEnd={
        <>
          <Search
            class='nw-search'
            placeholder='Search orders…'
            aria-label='Search orders'
            onOpen={() => navigate('command')}
          />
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
  );
}

/** Orders table shared by the overview and the orders screen. */
export function OrderTable(
  { rows, label, footer }: {
    rows: readonly NorthwindOrder[];
    label: string;
    footer?: ComponentProps<typeof DataTable.Footer>['children'];
  },
) {
  return (
    <DataTable class='nw-orders'>
      <div class='nw-table-scroll' role='region' aria-label={label} tabIndex={0}>
        <table class='nw-table'>
          <thead>
            <tr>
              <th scope='col'>Order</th>
              <th scope='col'>Customer</th>
              <th scope='col'>Date</th>
              <th scope='col'>Status</th>
              <th scope='col' class='nw-num'>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <a class='nw-link' href={screenHref('order')}>{row.id}</a>
                  <span class='nw-sub'>{row.channel}</span>
                </td>
                <td>
                  <strong>{row.customer}</strong>
                  <span class='nw-sub'>{row.company}</span>
                </td>
                <td class='nw-date'>{row.date}</td>
                <td>
                  <Badge variant={ORDER_STATUS[row.status].variant}>
                    {ORDER_STATUS[row.status].label}
                  </Badge>
                </td>
                <td class='nw-num'>{money(row.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footer && <DataTable.Footer>{footer}</DataTable.Footer>}
    </DataTable>
  );
}

/** Section frame with a heading row, matching the scaffold's workspace sections. */
export function Section(
  { title, detail, aside, children }: {
    title: string;
    detail?: string;
    aside?: ComponentChildren;
    children: ComponentChildren;
  },
) {
  return (
    <section class='nw-section'>
      <header class='nw-section__head'>
        <div>
          <h2>{title}</h2>
          {detail && <p>{detail}</p>}
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}
