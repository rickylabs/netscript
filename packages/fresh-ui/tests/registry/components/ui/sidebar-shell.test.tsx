import { assert, assertEquals, assertMatch } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { SidebarShell } from '../../../../registry/components/ui/sidebar-shell.tsx';
import SidebarToggle from '../../../../registry/islands/SidebarToggle.tsx';

function renderShell(): string {
  return render(
    <SidebarShell
      pathname='/orders'
      brand={<a href='/'>Brand</a>}
      contentId='app-main'
      navigation={[
        {
          label: 'Workspace',
          items: [
            { href: '/', label: 'Overview' },
            { href: '/orders', label: 'Orders', matchPrefix: true },
          ],
        },
        { items: [{ href: '/settings', label: 'Settings' }] },
      ]}
      topbarStart={<SidebarToggle />}
    >
      <p>Content</p>
    </SidebarShell>,
  );
}

Deno.test('sidebar navigation anchors keep their native link role inside real lists', () => {
  const html = renderShell();
  const anchors = html.match(/<a [^>]*data-part="nav-item"[^>]*>/g) ?? [];
  assertEquals(anchors.length, 3);
  for (const anchor of anchors) {
    assert(!/\srole=/.test(anchor), `nav anchors must not override the link role: ${anchor}`);
  }
  assertEquals(html.match(/<ul [^>]*role="list"/g)?.length, 2);
  assertEquals(
    html.match(/<li\s*><a [^>]*data-part="nav-item"/g)?.length,
    3,
    'every nav anchor is the only child of a list item',
  );
  assert(!html.includes('role="listitem"'));
});

Deno.test('labelled sidebar groups name their list after the visible group label', () => {
  const html = renderShell();
  assertMatch(
    html,
    /<span [^>]*data-part="nav-group-label"[^>]*id="app-main-nav-group-0"[^>]*>Workspace<\/span><ul [^>]*aria-labelledby="app-main-nav-group-0"/,
  );
  // An unlabelled group has no dangling reference.
  assertEquals(html.match(/aria-labelledby=/g)?.length, 1);
  assertMatch(html, /<a href="\/orders"[^>]*aria-current="page"/);
});

Deno.test('the server-rendered toggle is a collapsed button that never submits', () => {
  const html = render(<SidebarToggle />);
  assertMatch(html, /^<button [^>]*type="button"/);
  assertMatch(html, /aria-expanded="false"/);
  assertMatch(html, /aria-label="Open sidebar"/);
  assertMatch(html, /data-scope="sidebar-toggle"/);
});
