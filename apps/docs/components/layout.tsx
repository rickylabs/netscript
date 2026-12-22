import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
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
  const isStandalone = path === '/' || path === '/explore/' || path === '/benchmarks/';
  const lane = isStandalone ? undefined : site.navigation.navLanes.find((l) => l.id === page?.lane);
  const wide = !page || path === '/' || path === '/create/' ||
    path === '/comparisons/benchmarks/' || page.articleHtml.includes('assets/docs/pg18.css');
  const mountPath = new URL(site.baseUrl).pathname;
  const rootOnly = site.preview && !page;
  const stableChannel = site.channels.find((c) => c.id === 'stable');
  const brand = (
    <a href={url('/')} aria-label='NetScript documentation'>
      <Logo />
    </a>
  );
  const renderLanes = (mobile = false) => (
    <nav
      class={mobile ? 'docs-lanes docs-lanes--mobile' : 'docs-lanes'}
      aria-label={mobile ? 'Mobile documentation sections' : 'Documentation lanes'}
    >
      {site.navigation.navLanes.map((l) => (
        <a key={l.id} href={url(l.href)} aria-current={lane === l ? 'true' : undefined}>
          {l.label}
        </a>
      ))}
      <a href={url('/explore/')} aria-current={path === '/explore/' ? 'page' : undefined}>
        Explore
      </a>
      <a href={url('/benchmarks/')} aria-current={path === '/benchmarks/' ? 'page' : undefined}>
        Benchmarks
      </a>
    </nav>
  );
  const lanes = renderLanes(false);
  const desktopVersionSwitcher = (
    <details
      class='docs-ver'
      data-version-switcher
      data-current-channel={site.channel}
      data-mount-path={mountPath}
      data-versions-url={site.versionsBase + 'versions.json'}
      data-channel-root-only={rootOnly ? '' : undefined}
    >
      <summary
        aria-label={'Documentation version ' + site.channelLabel}
        title='Switch documentation release channel'
      >
        <span data-current-version-label>{site.channelLabel}</span>
        <Icon name='chevron-down' size={14} />
      </summary>
      <nav aria-label='Documentation versions'>
        {site.channels.map((ch) => (
          <a
            key={ch.id}
            href={ch.href}
            data-channel-link={ch.id}
            data-channel-mount={ch.mountPath}
            aria-current={ch.id === site.channel ? 'true' : undefined}
          >
            <span>{ch.label}</span>
            <span data-channel-version={ch.id}>{ch.version}</span>
          </a>
        ))}
      </nav>
    </details>
  );
  const mobileChannels = (
    <nav
      class='docs-ver-m'
      aria-label='Mobile documentation versions'
      data-version-mobile
      data-current-channel={site.channel}
      data-mount-path={mountPath}
      data-channel-root-only={rootOnly ? '' : undefined}
    >
      {site.channels.map((ch) => (
        <a
          key={ch.id}
          href={ch.href}
          data-channel-link={ch.id}
          data-channel-mount={ch.mountPath}
          aria-current={ch.id === site.channel ? 'true' : undefined}
        >
          <span>{ch.label}</span>
          <span data-channel-version={ch.id}>{ch.version}</span>
        </a>
      ))}
    </nav>
  );
  const channelBanner = site.channel !== 'stable' && stableChannel && (
    <div
      class='docs-banner'
      role='note'
      data-pagefind-ignore=''
      data-channel-root-only={rootOnly ? '' : undefined}
    >
      <span>
        Viewing <strong>{site.preview ? `${site.channel} preview` : site.channel}</strong>{' '}
        documentation{site.channelLabel !== site.channel ? ` (${site.channelLabel})` : ''}.
      </span>
      <a
        href={stableChannel.href}
        data-channel-link='stable'
        data-channel-mount={stableChannel.mountPath}
      >
        Switch to stable
      </a>
    </div>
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
  const laneHead = lane && (
    <div class='docs-lane-head'>
      <span class='docs-lane-head__title'>{lane.label}</span>
      {lane.subtitle && <span class='docs-lane-head__subtitle'>{lane.subtitle}</span>}
    </div>
  );
  const mobileMenu = (
    <div class='docs-mobile'>
      <details data-ns-disclosure='sheet' data-side='bottom' data-close-label='Close'>
        <summary class='docs-icon-button' title='Open navigation menu'>
          <Icon name='menu' size={18} />
          <span class='ns-sr-only'>Menu</span>
        </summary>
        <div class='ns-sheet__body'>
          <div class='docs-menu'>
            <div>
              <span class='docs-eyebrow'>Sections</span>
              {renderLanes(true)}
            </div>
            <div>
              <span class='docs-eyebrow'>Channel</span>
              {mobileChannels}
            </div>
            {items.length > 0 && (
              <div class='docs-menu__tree'>
                {laneHead}
                {menu(items)}
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
  const topbarBrand = (
    <div class='docs-brand'>
      {mobileMenu}
      {brand}
    </div>
  );
  const end = (
    <div class='docs-tools'>
      <button class='docs-search' type='button' aria-label='Search documentation'>
        <Icon name='search' size={16} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      {desktopVersionSwitcher}
      <ThemeButton />
    </div>
  );
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
      <a href='#main-content' class='docs-skip'>Skip to content</a>
      {wide
        ? (
          <div class='docs-wide' data-base={url('/')}>
            <header class='docs-bar'>
              <div>
                {topbarBrand}
                {lanes}
              </div>
              <div>{end}</div>
            </header>
            <main id='main-content'>
              {channelBanner}
              {children}
            </main>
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
            topbarBrand={topbarBrand}
            brand={laneHead}
            topbarStart={lanes}
            topbarEnd={end}
          >
            {channelBanner}
            {children}
          </SidebarShell>
        )}
    </IconProvider>
  );
}
