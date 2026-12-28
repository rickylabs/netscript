import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { ManifestLane } from '../../../tools/docs-site/manifest/contract.ts';
import { HUB_PATH } from '../content/hub-model.ts';
import type { Site } from '../site.ts';
import { Channels } from './channels.tsx';
import { Contents } from './contents.tsx';
import { Logo } from './logo.tsx';
import { ThemeButton } from './theme-switch.tsx';

interface HeaderProps {
  site: Site;
  /** The section of the documentation that the page belongs to. */
  lane?: ManifestLane;
  path: string;
  rootOnly: boolean;
  /** The page has sections, so a phone can show the current one. */
  hasSections: boolean;
  url: (to: string) => string;
}

function Lanes({ site, lane, path, url, isMenu }: HeaderProps & { isMenu?: boolean }): VNode {
  const own = (name: string, to: string) => (
    <a href={url(to)} aria-current={path === to ? 'page' : undefined}>{name}</a>
  );
  return (
    <nav
      class={isMenu ? 'docs-lanes docs-lanes--menu' : 'docs-lanes'}
      aria-label={isMenu ? 'Documentation sections' : 'Documentation lanes'}
    >
      {own('Docs', HUB_PATH)}
      {site.navigation.navLanes.map((entry) => (
        <a key={entry.id} href={url(entry.href)} aria-current={lane === entry ? 'true' : undefined}>
          {entry.label}
        </a>
      ))}
      {own('Explore', '/explore/')}
      {own('Benchmarks', '/benchmarks/')}
    </nav>
  );
}

/** The bar on top of every page, with the menu that holds the navigation of a phone. */
export function Header(props: HeaderProps): VNode {
  const { site, lane, path, rootOnly, hasSections, url } = props;
  return (
    <header class='docs-bar'>
      <div class='docs-wrap'>
        <a class='docs-brand' href={url('/')} aria-label='NetScript home'>
          <Logo />
        </a>
        {hasSections && (
          <button type='button' class='docs-where' title='On this page' data-open-sections>
            <span data-current-section />
            <Icon name='chevron-down' size={18} />
          </button>
        )}
        <Lanes {...props} />
        <div class='docs-tools'>
          <button class='docs-search' type='button' aria-label='Search documentation'>
            <Icon name='search' size={20} />
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          <Channels site={site} rootOnly={rootOnly} place='header' />
          <ThemeButton />
          <div class='docs-mobile'>
            <details data-ns-disclosure='sheet' data-side='bottom' data-close-label='Close'>
              <summary class='docs-round' title='Open the menu'>
                <Icon name='menu' size={22} />
                <span class='ns-sr-only'>Menu</span>
              </summary>
              <div class='ns-sheet__body docs-menu'>
                <Lanes {...props} isMenu />
                {lane && (
                  <nav class='docs-menu__tree' aria-label={lane.label + ' pages'}>
                    <Contents lane={lane} path={path} url={url} />
                  </nav>
                )}
                <div class='docs-menu__foot'>
                  <Channels site={site} rootOnly={rootOnly} place='menu' />
                  <ThemeButton />
                </div>
              </div>
            </details>
          </div>
        </div>
      </div>
    </header>
  );
}
