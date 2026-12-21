import { IconProvider } from '@netscript/fresh-ui/primitives';
import { type SidebarNavItem, SidebarShell } from '@registry/components/ui/sidebar-shell.tsx';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';
import type { ManifestNode, ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { ManifestSlice } from '../content/manifest-loader.ts';
import { Logo } from './logo.tsx';
import { BottomSheet } from './sheet.tsx';
import { ThemeButton } from './theme-switch.tsx';
import { SearchButton } from './frame.tsx';

/** Server markup is the reading experience. Only the controls need browser enhancement. */
export function ManifestArticle({ baseUrl, page, navigation }: {
  baseUrl: string;
  page: ManifestPage;
  navigation: ManifestSlice['navigation'];
}): VNode {
  const url = (to: string) => resolveDocsUrl(baseUrl, to, { currentLogicalPage: page.logicalUrl });
  const lane = navigation.navLanes.find((l) => l.id === page.lane)!;
  function links(node: ManifestNode, level: 1 | 2 = 1): SidebarNavItem[] {
    const row = node.href ? [{ href: url(node.href), label: node.label, level }] : [];
    return [...row, ...node.children.flatMap((child) => links(child, 2))];
  }
  const sections = lane.children.map((node) => ({
    label: node.children.length ? node.label : undefined,
    collapsible: !!node.children.length,
    defaultOpen: !!node.href && page.logicalUrl.startsWith(node.href),
    items: links(node),
  }));
  const menu = sections.flatMap((s) =>
    s.items.map((i) => <a key={i.href} href={i.href}>{i.label}</a>)
  );
  const brand = (
    <a href={url('/')} aria-label='NetScript documentation'>
      <Logo />
    </a>
  );
  const lanes = (
    <nav aria-label='Documentation lanes'>
      {navigation.navLanes.map((l) => (
        <a key={l.id} href={url(l.href)} aria-current={l === lane ? 'true' : undefined}>
          {l.label}
        </a>
      ))}
      <a href={url('/explore/')}>Explorer</a>
    </nav>
  );
  const toc = (
    <nav aria-label='On this page' class='docs-section-links'>
      {page.headings.filter((h) => h.level > 1 && h.id).map((h) => (
        <a key={h.id} href={'#' + h.id} data-level={h.level}>{h.text}</a>
      ))}
    </nav>
  );
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
      <a class='docs-skip' href='#main-content'>Skip to content</a>
      <SidebarShell
        data-base={url('/')}
        class='manifest-shell'
        layout='docs'
        pathname={url(page.logicalUrl)}
        navigation={sections}
        navLabel={lane.label + ' navigation'}
        brand={brand}
        topbarBrand={brand}
        topbarStart={
          <>
            <BottomSheet name='menu' title='Menu' href='#site-links' link='Menu'>
              {lanes}
              {menu}
              {toc}
            </BottomSheet>
            {lanes}
          </>
        }
        topbarEnd={
          <>
            <SearchButton />
            <ThemeButton />
          </>
        }
      >
        {page.breadcrumbs.length > 0 && (
          <nav aria-label='Breadcrumb' class='docs-breadcrumb'>
            {page.breadcrumbs.map(({ label, href }, i) => (
              <>{i > 0 && ' / '}{href ? <a href={url(href)}>{label}</a> : label}</>
            ))}
          </nav>
        )}
        <div class='manifest-reader'>
          <article
            class='ns-prose'
            data-pagefind-body={page.indexingPolicy === 'index' ? '' : undefined}
            data-pagefind-filter={'lane:' + lane.label}
            // deno-lint-ignore react-no-danger -- rendered repository content from the build-only Lume compiler
            dangerouslySetInnerHTML={{ __html: page.articleHtml }}
          />
          <aside>
            {toc}
            {page.markdownTwin && (
              <a href={url('/' + page.markdownTwin.outputRelativePath)}>View as Markdown</a>
            )}
          </aside>
        </div>
        {(page.prev || page.next) && (
          <nav aria-label='Pagination' class='ns-nextprev'>
            {page.prev && <a rel='prev' href={url(page.prev.href)}>← {page.prev.label}</a>}
            {page.next && <a rel='next' href={url(page.next.href)}>{page.next.label} →</a>}
          </nav>
        )}
        <details id='site-links'>
          <summary>Documentation navigation</summary>
          {lanes}
          {menu}
        </details>
      </SidebarShell>
      <script type='module' src={url('/assets/docs/tabs.js')} />
    </IconProvider>
  );
}
