import { assert, assertEquals, assertMatch } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { ActionBar } from '../../../../registry/components/ui/action-bar.tsx';
import { Search } from '../../../../registry/components/ui/search.tsx';
import { SidebarShell } from '../../../../registry/components/ui/sidebar-shell.tsx';
import { StatsGrid } from '../../../../registry/components/ui/stats-grid.tsx';

/** Order of the named parts of one component in the markup. */
const parts = (html: string, scope: string): string[] =>
  [...html.matchAll(/<[a-z][^>]*>/g)].filter((tag) => tag[0].includes(`data-scope="${scope}"`))
    .map((tag) => /data-part="([^"]+)"/.exec(tag[0])?.[1] ?? '');

/** Props of the first element in a component's own output that match. */
function find(
  node: unknown,
  match: (props: Record<string, unknown>) => boolean,
): Record<string, unknown> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
    return undefined;
  }
  const props = (node as { props?: Record<string, unknown> } | null)?.props;
  if (!props) return undefined;
  // Precompiled JSX keeps the children of a plain element in `exprs`.
  return match(props) ? props : find([props.children, props.exprs], match);
}

Deno.test('a figure reads its change before the detail and colors it by meaning', () => {
  const card = (props: Partial<Parameters<typeof StatsGrid.Card>[0]>) =>
    render(<StatsGrid.Card label='Orders' value='42' {...props} />);
  const up = card({ delta: 'up', change: '+4.1%', detail: 'vs last month' });
  assertMatch(
    up,
    /data-part="delta"[^>]*data-tone="success"[^>]*><svg[\s\S]*\+4\.1%<\/span> vs last/,
  );
  assert(!/data-part="delta"[^>]*aria-hidden/.test(up), 'the change is text for screen readers');
  assertMatch(card({ delta: 'down', change: '−1%' }), /data-part="delta"[^>]*="destructive"/);
  assertMatch(card({ delta: 'up', change: '+1', deltaTone: 'warning' }), /delta"[^>]*="warning"/);
  assertMatch(card({ change: 0 }), /data-part="delta"[^>]*data-tone="neutral"[^>]*>0</);
  assertMatch(card({ delta: 'up', detail: 'more' }), /data-part="delta"[^>]*aria-hidden="true"/);
  for (const empty of [undefined, null, false, ''] as const) {
    assert(!card({ change: empty }).includes('data-part="detail"'));
  }
  assertMatch(card({ tone: 'info' }), /data-part="card"[^>]*data-tone="info"/);
  assert(!card({}).includes('data-tone'));
});

Deno.test('an action bar is a named group with its parts in reading order', () => {
  const html = render(
    <ActionBar label='Selected orders' count={3} main='New order' onClose={() => {}}>
      Export
    </ActionBar>,
  );
  assertMatch(html, /^<div[^>]*role="group" aria-label="Selected orders"[^>]*="floating"/);
  assertEquals(parts(html, 'action-bar'), [
    'root',
    'bar',
    'count',
    'separator',
    'actions',
    'close',
    'main',
  ]);
  assertMatch(html, /data-part="count" role="status">3</);
  assertMatch(html, /<button[^>]*aria-label="Close"/);
  let closed = 0;
  const bar = ActionBar({
    label: 'Page',
    children: null,
    onClose: () => closed++,
    closeLabel: 'Clear',
  });
  const close = find(bar, (props) => props.label === 'Clear');
  (close?.onClick as () => void)();
  assertEquals(closed, 1);
  assert(render(<ActionBar label='Page' count={0}>Export</ActionBar>).includes('>0</span>'));
  assert(!render(<ActionBar label='Page' count=''>Export</ActionBar>).includes('"count"'));
  const plain = render(<ActionBar label='Page' variant='inline'>Export</ActionBar>);
  assertEquals(parts(plain, 'action-bar'), ['root', 'bar', 'actions']);
});

Deno.test('a search gets a frame only for an end control, outside of its button', () => {
  assertMatch(render(<Search class='wide' />), /^<button[^>]*class="ns-search wide"/);
  for (const empty of ['', false, null] as const) {
    assertMatch(render(<Search end={empty} />), /^<button/);
  }
  const still = find(Search({ id: 'find' }), (props) => props.id === 'find');
  assertEquals(still?.onclick ?? still?.onClick, undefined);
  let opened = 0;
  const framed = Search({ id: 'find', onOpen: () => opened++, end: 'Account' });
  const trigger = find(framed, (props) => props.id === 'find');
  ((trigger?.onclick ?? trigger?.onClick) as () => void)();
  assertEquals(opened, 1);
  const html = render(<Search class='wide' end={<a href='#account'>Account</a>} />);
  assertMatch(html, /^<div class="ns-search-frame wide"[^>]*data-part="frame"/);
  assertMatch(html, /<\/button><div[^>]*data-part="end"[^>]*><a href="#account">/);
});

Deno.test('the app shell leaves its frame to the theme and keeps one navigation in every frame', () => {
  const shell = (props: Partial<Parameters<typeof SidebarShell>[0]>) =>
    render(
      <SidebarShell
        pathname='/orders'
        brand='Shop'
        navigation={[{ label: 'Work', items: [{ href: '/orders', label: 'Orders' }] }]}
        {...props}
      >
        Content
      </SidebarShell>,
    );
  const auto = shell({});
  assertMatch(auto, /data-sidebar-presentation="auto"/);
  assertMatch(auto, /data-sidebar="true" data-variant="auto" data-collapsible="expanded"/);
  for (const sidebar of ['auto', 'expanded', 'collapsed', 'top'] as const) {
    const html = shell({ sidebar, sidebarVariant: 'floating' });
    assertEquals(html.match(/<nav\b/g)?.length, 1);
    assertEquals(html.match(/data-sidebar-backdrop/g)?.length, 1, 'the drawer for a phone');
    assertEquals(html.includes('data-variant="floating"'), sidebar !== 'top');
    assertEquals(html.includes('data-collapsible="icon"'), sidebar === 'collapsed');
  }
  assert(!shell({ sidebar: 'none' }).includes('<nav'));
  assert(!auto.includes('data-part="search"'));
  assertEquals(parts(shell({ search: 'Search', topbarEnd: 'End' }), 'top-bar'), [
    'root',
    'topbar-start',
    'search',
    'topbar-end',
  ]);
});
