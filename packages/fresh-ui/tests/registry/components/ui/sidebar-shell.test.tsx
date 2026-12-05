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

Deno.test('the closed mobile drawer is hidden by CSS before the toggle hydrates', async () => {
  const css = await Deno.readTextFile(
    new URL('../../../../registry/styles/layouts.css', import.meta.url),
  );
  const drawer =
    css.match(/@media \(max-width: 1024px\) \{\n {2}\.ns-dashboard \{[\s\S]*?\n\}/)?.[0] ??
      '';
  // Closed (no `data-state` yet, or `rest`) is hidden from Tab and the accessibility tree; the
  // hiding waits for the slide-out, and opening shows the drawer at once.
  assertMatch(
    drawer,
    /\n {2}\.ns-dashboard__sidebar \{[^}]*visibility: hidden;[^}]*visibility 0s 200ms;[^}]*\}/,
  );
  assertMatch(
    drawer,
    /\.ns-dashboard__sidebar\[data-state='open'\] \{[^}]*visibility: visible;[^}]*transition-delay: 0s;/,
  );
  // Desktop never hides the sidebar.
  const desktop = css.slice(0, css.indexOf('@media (max-width: 1024px) {\n  .ns-dashboard {'));
  assert(!/\.ns-dashboard__sidebar \{[^}]*visibility/.test(desktop));
});
