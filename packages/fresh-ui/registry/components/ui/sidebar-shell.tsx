import type { HTMLAttributes } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { ComponentResult, Renderable } from '../../lib/public-types.ts';
import { SidebarNavigation } from '../../lib/sidebar-navigation.tsx';
import type { SidebarNavSection } from '../../lib/sidebar-navigation.tsx';
export type {
  SidebarNavEntry,
  SidebarNavFolder,
  SidebarNavItem,
  SidebarNavSection,
} from '../../lib/sidebar-navigation.tsx';

/**
 * One app/sidebar/topbar family rendered as useful server markup.
 *
 * Below the drawer breakpoint `layouts.css` turns the sidebar into an off-canvas drawer that is
 * hidden from first paint. Place the `SidebarToggle` island in `topbarStart` to open it; the island
 * owns the drawer state, focus, Escape and backdrop behavior.
 */
export interface SidebarShellProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
  /** Main content; also the default chat thread. */
  children: Renderable;
  class?: string;
  /** Current app path used only for destination matching. */
  pathname: string;
  /** App-owned information architecture; functions require a shared island boundary. */
  navigation: readonly SidebarNavSection[];
  /** Mark and name. Put `data-part='brand-name'` on the name, so that an icon sidebar can hide it. */
  brand: Renderable;
  brandBadge?: Renderable;
  /** Below the navigation. An icon sidebar and navigation in the top bar have no room for it. */
  footer?: Renderable;
  topbarStart?: Renderable;
  topbarEnd?: Renderable;
  /** Optional identity shown at the start of the top bar. */
  topbarBrand?: Renderable;
  /** One search for the whole app. The theme decides where it stands. */
  search?: Renderable;
  contentId?: string;
  navLabel?: string;
  /** Dashboard/app, bounded chat, or full-width docs header geometry. */
  layout?: 'dashboard' | 'chat' | 'docs';
  /**
   * Desktop navigation presentation. `auto` leaves the choice to the theme, `collapsed` shows icons
   * only, `top` puts the navigation in the top bar, and `none` also removes the drawer. Below the
   * drawer breakpoint every other value is a drawer.
   */
  sidebar?: 'auto' | 'expanded' | 'collapsed' | 'top' | 'none';
  /** false aliases sidebar=none. */
  nav?: boolean;
  /** `auto` leaves the frame of the sidebar to the theme. */
  sidebarVariant?: 'auto' | 'sidebar' | 'floating' | 'inset';
  /** Show the desktop rail and its explicitly supplied mobile path. */
  rail?: boolean;
  railContent?: Renderable;
  mobileRailContent?: Renderable;
  /** Chat layout slots; `thread` defaults to `children`. */
  session?: Renderable;
  thread?: Renderable;
  composer?: Renderable;
}

/** Renders the shared app shell with navigation, topbar, content and optional rail slots. */
export function SidebarShell({
  children,
  class: className,
  pathname,
  navigation,
  brand,
  brandBadge,
  footer,
  topbarStart,
  topbarEnd,
  topbarBrand,
  search,
  contentId = 'main-content',
  navLabel = 'Sidebar navigation',
  layout = 'dashboard',
  sidebar = 'auto',
  nav = true,
  sidebarVariant = 'auto',
  rail = false,
  railContent,
  mobileRailContent,
  session,
  thread,
  composer,
  ...props
}: SidebarShellProps): ComponentResult {
  const hasNav = nav && sidebar !== 'none';
  return (
    <div
      {...props}
      class={cn('ns-dashboard', className)}
      data-part='root'
      data-scope='app-shell'
      data-layout={layout}
      data-nav={hasNav ? 'true' : 'false'}
      data-rail={rail ? 'true' : 'false'}
      data-sidebar-presentation={hasNav ? sidebar : 'none'}
    >
      {hasNav && (
        <div
          class='ns-dashboard__sidebar-backdrop'
          data-part='sidebar-backdrop'
          data-scope='app-shell'
          data-sidebar-backdrop
          aria-hidden='true'
        />
      )}
      {hasNav && (
        <SidebarNavigation
          pathname={pathname}
          navigation={navigation}
          brand={brand}
          brandBadge={brandBadge}
          footer={footer}
          navLabel={navLabel}
          collapsed={sidebar === 'collapsed'}
          variant={sidebar === 'top' ? 'sidebar' : sidebarVariant}
          idPrefix={contentId}
        />
      )}
      <header
        class='ns-dashboard__topbar'
        data-scope='top-bar'
        data-part='root'
        data-variant={layout === 'docs' ? 'docs' : 'app'}
      >
        <div class='ns-dashboard__topbar-start' data-scope='top-bar' data-part='topbar-start'>
          {topbarBrand && (
            <div class='ns-dashboard__topbar-brand' data-scope='top-bar' data-part='brand'>
              {topbarBrand}
            </div>
          )}
          {topbarStart}
        </div>
        {search
          ? (
            <div class='ns-dashboard__topbar-search' data-scope='top-bar' data-part='search'>
              {search}
            </div>
          )
          : null}
        <div class='ns-dashboard__topbar-end' data-scope='top-bar' data-part='topbar-end'>
          {topbarEnd}
        </div>
      </header>
      <div class='ns-dashboard__main' data-scope='app-shell' data-part='main'>
        <main
          class='ns-dashboard__content'
          data-scope='app-shell'
          data-part='content'
          id={contentId}
        >
          {layout === 'chat'
            ? (
              <>
                {session && (
                  <div class='ns-dashboard__session' data-scope='app-shell' data-part='session'>
                    {session}
                  </div>
                )}
                <div
                  class='ns-dashboard__thread'
                  data-scope='app-shell'
                  data-part='thread'
                  tabIndex={0}
                  role='region'
                  aria-label='Conversation'
                >
                  {thread ?? children}
                </div>
                {composer && (
                  <div class='ns-dashboard__composer' data-scope='app-shell' data-part='composer'>
                    {composer}
                  </div>
                )}
              </>
            )
            : children}
        </main>
        {rail && (
          <>
            <aside
              class='ns-dashboard__rail'
              data-scope='app-shell'
              data-part='rail'
              aria-label='On this page'
            >
              {railContent}
            </aside>
            <div class='ns-dashboard__mobile-rail' data-scope='app-shell' data-part='mobile-rail'>
              {mobileRailContent}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
