/**
 * Consumer-shaped JSX render typecheck for the package-owned runtime.
 *
 * Run 1's no-slow-types pass once stamped `: unknown` returns on runtime
 * components; that only breaks at a consumer's JSX call site, which the
 * package's own gates never exercised (drift D-5c2-2). This fixture
 * constructs every interactive namespace and L0 primitive exactly the way
 * a consumer would, so `deno task check` fails if any export stops being a
 * valid JSX component type.
 */

import { assert, assertEquals, assertMatch } from '@std/assert';
import type { VNode } from 'preact';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { DataGrid, type DataGridRow } from '../mod.ts';
import {
  Accordion,
  Combobox,
  Dialog,
  Drawer,
  notificationAnatomy,
  NotificationLayer,
  NotificationTabList,
  Popover,
  Sheet,
  Tabs,
  Tooltip,
} from '../interactive.ts';
import { Icon, Show, SrOnly, VisuallyHidden } from '../primitives.tsx';

// @ts-expect-error A native dialog cannot be a status region.
void <Dialog.Content role='status'>Status</Dialog.Content>;
// @ts-expect-error A sheet has the same native dialog role contract.
void <Sheet.Content role='region'>Region</Sheet.Content>;
// @ts-expect-error A row destination must keep its native link role.
void ({ id: 'a', data: null, href: '/a', role: 'button' } satisfies DataGridRow<null>);
// @ts-expect-error A row has one activation target.
void ({ id: 'a', data: null, href: '/a', onSelect: () => {} } satisfies DataGridRow<null>);
// @ts-expect-error A checkbox cannot back a combobox.
void <Combobox.Input type='checkbox' />;

const accordion: VNode = (
  <Accordion.Root>
    <Accordion.Item value='first'>
      <Accordion.ItemTrigger>
        Trigger
        <Accordion.ItemIndicator>▾</Accordion.ItemIndicator>
      </Accordion.ItemTrigger>
      <Accordion.ItemContent>Content</Accordion.ItemContent>
    </Accordion.Item>
  </Accordion.Root>
);

const dialog: VNode = (
  <Dialog.Root>
    <Dialog.Trigger>Open</Dialog.Trigger>
    <Dialog.Content>
      <Dialog.Title>Title</Dialog.Title>
      <Dialog.Description>Description</Dialog.Description>
      <Dialog.Close>Close</Dialog.Close>
    </Dialog.Content>
  </Dialog.Root>
);

const drawer: VNode = (
  <Drawer.Root>
    <Drawer.Trigger>Open</Drawer.Trigger>
    <Drawer.Content>
      <Drawer.Title>Title</Drawer.Title>
      <Drawer.Description>Description</Drawer.Description>
      <Drawer.Close>Close</Drawer.Close>
    </Drawer.Content>
  </Drawer.Root>
);

const popover: VNode = (
  <Popover.Root>
    <Popover.Trigger>Open</Popover.Trigger>
    <Popover.Positioner>
      <Popover.Content>
        <Popover.Arrow>
          <Popover.ArrowTip />
        </Popover.Arrow>
        <Popover.Title>Title</Popover.Title>
        <Popover.Description>Description</Popover.Description>
        <Popover.Close>Close</Popover.Close>
      </Popover.Content>
    </Popover.Positioner>
  </Popover.Root>
);

const sheet: VNode = (
  <Sheet.Root>
    <Sheet.Trigger>Open</Sheet.Trigger>
    <Sheet.Content>
      <Sheet.Title>Title</Sheet.Title>
      <Sheet.Description>Description</Sheet.Description>
      <Sheet.Close>Close</Sheet.Close>
    </Sheet.Content>
  </Sheet.Root>
);

const tabs: VNode = (
  <Tabs.Root>
    <Tabs.List>
      <Tabs.Trigger value='one'>One</Tabs.Trigger>
      <Tabs.Trigger value='two'>Two</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value='one'>First</Tabs.Content>
    <Tabs.Content value='two'>Second</Tabs.Content>
  </Tabs.Root>
);

const tooltip: VNode = (
  <Tooltip.Root>
    <Tooltip.Trigger>Hover</Tooltip.Trigger>
    <Tooltip.Positioner>
      <Tooltip.Content>
        <Tooltip.Arrow>
          <Tooltip.ArrowTip />
        </Tooltip.Arrow>
        Help text
      </Tooltip.Content>
    </Tooltip.Positioner>
  </Tooltip.Root>
);

const combobox: VNode = (
  <Combobox.Root defaultInputValue=''>
    <Combobox.Input placeholder='Search…' />
    <Combobox.Content>
      <Combobox.Item value='one'>One</Combobox.Item>
      <Combobox.Item value='two'>Two</Combobox.Item>
      <Combobox.Empty>No matches</Combobox.Empty>
    </Combobox.Content>
  </Combobox.Root>
);

const primitives: VNode = (
  <Show when>
    <Icon name='check' title='Complete' />
    <Icon name='key-round' />
    <Icon name='lock' />
    <Icon name='lock-open' />
    <VisuallyHidden>hidden</VisuallyHidden>
    <SrOnly>screen-reader only</SrOnly>
  </Show>
);

type SessionRow = {
  name: string;
  tokens: number;
  status: 'active' | 'idle';
};

const dataGrid: VNode = (
  <DataGrid<SessionRow>
    label='Sessions'
    columns={[
      { key: 'name', header: 'Session', cell: 'strong' },
      { key: 'tokens', header: 'Tokens', width: '8rem', cell: 'num' },
      { key: 'status', header: 'Status', render: (row) => <span>{row.status}</span> },
    ]}
    rows={[
      {
        id: 'session-1',
        data: { name: 'VS3', tokens: 1280, status: 'active' },
        href: '/sessions/session-1',
      },
    ]}
  />
);

Deno.test('runtime namespaces construct consumer-shaped JSX trees', () => {
  for (
    const tree of [
      accordion,
      combobox,
      dataGrid,
      dialog,
      drawer,
      popover,
      sheet,
      tabs,
      tooltip,
      primitives,
      <NotificationLayer key='notifications' open onClose={() => {}}>
        <NotificationTabList value='all' onChange={() => {}}>Inbox</NotificationTabList>
      </NotificationLayer>,
    ]
  ) {
    assert(tree && typeof tree === 'object' && 'type' in tree);
  }
});

Deno.test('dialog and sheet preserve their default and explicit alert roles on the native dialog', () => {
  for (const tree of [dialog, sheet, drawer]) {
    assertMatch(render(tree), /<dialog\b[^>]* role="dialog"/);
  }
  const alertDialog = (
    <Dialog.Root>
      <Dialog.Content role='alertdialog'>Confirm</Dialog.Content>
    </Dialog.Root>
  );
  const alertSheet = (
    <Sheet.Root>
      <Sheet.Content role='alertdialog'>Confirm</Sheet.Content>
    </Sheet.Root>
  );
  for (const tree of [alertDialog, alertSheet]) {
    const markup = render(tree);
    assertMatch(markup, /<dialog\b[^>]* role="alertdialog"/);
    assertMatch(markup, /<dialog\b[^>]* aria-modal="true"/);
  }
});

Deno.test('DataGrid keeps table semantics and native navigation on the link, separate from the row', () => {
  const markup = render(dataGrid);
  assertMatch(markup, /<table\b[^>]* role="table"/);
  assertMatch(markup, /<tr\b(?=[^>]* role="row")[^>]* data-type="link"/);
  const links = markup.match(/<a\b[^>]*>/g) ?? [];
  assertEquals(links.length, 1);
  assert(links[0]);
  assertMatch(links[0], / href="\/sessions\/session-1"/);
  assert(!links[0].includes(' role='));
});

Deno.test('combobox input semantics support text and native search suggestions', () => {
  assertMatch(render(combobox), /<input\b[^>]* role="combobox"/);
  const search = render(
    <Combobox.Root>
      <Combobox.Input type='search' list='suggestions' />
    </Combobox.Root>,
  );
  assertMatch(search, /<input\b[^>]* type="search"/);
  assertMatch(search, /<input\b[^>]* list="suggestions"/);
  assertMatch(search, /<input\b[^>]* role="combobox"/);
});

Deno.test('notification feeds retain native article semantics', () => {
  const item = notificationAnatomy.item(
    { id: '1', kind: 'notice', title: 'Notice', severity: 'info', createdAt: '2026-01-01' },
    'Notice',
    { open() {}, seen() {}, read() {}, archive() {} },
  );
  const markup = render(
    <div {...notificationAnatomy.feed(false)}>
      <article {...item}>Notice</article>
    </div>,
  );
  assertMatch(markup, /<div\b[^>]* role="feed"/);
  assertMatch(markup, /<article\b[^>]* aria-label="Notice"/);
  assert(!/<article\b[^>]* role=/.test(markup));
});

Deno.test('static dialog and sheet disclosures expose their content before scripts load', () => {
  const html = render(
    <>
      <Sheet.Disclosure side='bottom' label='Contents'>
        <a href='#page'>Page</a>
      </Sheet.Disclosure>
      <Dialog.Disclosure label='Details'>More information</Dialog.Disclosure>
      <Combobox.Root defaultOpen>
        <Combobox.Content>
          <Combobox.Item value='guide' href='/guide/'>Guide</Combobox.Item>
        </Combobox.Content>
      </Combobox.Root>
    </>,
  );
  assertMatch(html, /<details[^>]*data-side="bottom"[^>]*><summary>Contents<\/summary>/);
  assertMatch(html, /<summary>Details<\/summary><div>More information/);
  assertMatch(html, /<a [^>]*href="\/guide\/"/);
});
