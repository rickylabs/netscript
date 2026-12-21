import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import { SheetDisclosure } from '@netscript/fresh-ui/interactive';
import { type SidebarNavEntry, SidebarShell } from '@registry/components/ui/sidebar-shell.tsx';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';
import type { ManifestNode, ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { Site } from '../site.ts';
import { Logo } from './logo.tsx';
import { ThemeButton } from './theme-switch.tsx';

export function Layout(
  { site, page, path, children }: {
    site: Site;
    page?: ManifestPage;
    path: string;
    children: VNode;
  },
): VNode {
  const url = (to: string) => resolveDocsUrl(site.baseUrl, to);
  const lane = site.navigation.navLanes.find((l) => l.id === page?.lane);
  const wide = !page || path === '/' || path === '/create/' ||
    path === '/comparisons/benchmarks/' || page.articleHtml.includes('assets/docs/pg18.css');
  const brand = (
    <a href={url('/')} aria-label='NetScript documentation'>
      <Logo />
    </a>
  );
  const lanes = (
    <nav class='docs-lanes' aria-label='Documentation lanes'>
      {site.navigation.navLanes.map((l) => (
        <a key={l.id} href={url(l.href)} aria-current={lane === l ? 'true' : undefined}>
          {l.label}
        </a>
      ))}
      <a href={url('/explore/')}>Explore</a>
      <a href={url('/benchmarks/')}>Benchmarks</a>
    </nav>
  );
  function entries(nodes: ManifestNode[]): SidebarNavEntry[] {
    return nodes.map((node) => {
      const link = node.href ? { href: url(node.href), label: node.label } : undefined;
      if (!node.children.length && link) return link;
      return {
        label: node.label,
        children: [...(link ? [{ ...link, label: 'Overview' }] : []), ...entries(node.children)],
      };
    });
  }
  const items = entries(lane?.children ?? []);
  function current(entry: SidebarNavEntry): boolean {
    return 'href' in entry ? entry.href === url(path) : entry.children.some(current);
  }
  function menu(items: readonly SidebarNavEntry[]): VNode {
    return (
      <ul>
        {items.map((item) => (
          <li key={item.label}>
            {'children' in item
              ? (
                <details open={current(item)}>
                  <summary>{item.label}</summary>
                  {menu(item.children)}
                </details>
              )
              : (
                <a href={item.href} aria-current={item.href === url(path) ? 'page' : undefined}>
                  {item.label}
                </a>
              )}
          </li>
        ))}
      </ul>
    );
  }
  const start = (
    <>
      <div class='docs-mobile'>
        <SheetDisclosure label='Menu' side='bottom'>
          <div class='docs-menu'>{lanes}{menu(items)}</div>
        </SheetDisclosure>
      </div>
      {lanes}
    </>
  );
  const end = (
    <div class='docs-tools'>
      <button class='docs-search' type='button' aria-label='Search documentation'>
        <Icon name='search' size={16} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <ThemeButton />
    </div>
  );
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
      <a href='#main-content' class='docs-skip'>Skip to content</a>
      {wide
        ? (
          <div class='docs-wide' data-base={url('/')}>
            <header class='docs-bar'>{brand}{start}{end}</header>
            <main id='main-content'>{children}</main>
          </div>
        )
        : (
          <SidebarShell
            layout='docs'
            class='manifest-shell'
            data-base={url('/')}
            pathname={url(path)}
            navigation={[{ items }]}
            navLabel={lane!.label + ' navigation'}
            topbarBrand={brand}
            brand={<strong>{lane!.label}</strong>}
            topbarStart={start}
            topbarEnd={end}
          >
            {children}
          </SidebarShell>
        )}
    </IconProvider>
  );
}
