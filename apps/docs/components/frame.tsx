/** The frame around every page: header, contents list, footer and the two sheets of a phone. */
import { Icon } from '@netscript/fresh-ui/primitives';
import type {} from '@registry/lib/netscript-icons.ts';
import type { VNode } from 'preact';
import { type ContentsGroup, type ContentsSection, findGroup } from '../content/contents.ts';
import { pageAddress } from '../content/links.ts';
import { headingId, type Page } from '../content/page.ts';
import type { Site } from '../content/site.ts';
import { Logo, Mark } from './logo.tsx';
import { Inline } from './markdown.tsx';
import { BottomSheet } from './sheet.tsx';
import { ThemeButton, ThemeChoice } from './theme-switch.tsx';

const REPOSITORY = 'https://github.com/rickylabs/netscript';

const PROJECT_LINKS = [
  ['GitHub', REPOSITORY],
  ['Release notes', `${REPOSITORY}/releases`],
  ['Security', `${REPOSITORY}/security/policy`],
] as const;

interface FrameProps {
  readonly site: Site;
  readonly page: Page | undefined;
}

export function Header({ site, page }: FrameProps): VNode {
  return (
    <header
      aria-label='NetScript documentation'
      class='docs-header'
      data-base={pageAddress(site.baseUrl, '')}
    >
      <div class='docs-header__inner'>
        <a
          href={pageAddress(site.baseUrl, '')}
          class='docs-header__home'
          aria-label='NetScript documentation'
        >
          <Logo />
        </a>
        <Sections site={site} page={page} />
        <SearchButton />
        <div class='docs-header__tools'>
          <Version site={site} />
          <ThemeButton />
        </div>
        <SiteMenu site={site} page={page} />
      </div>
    </header>
  );
}

const destinations = [
  ['Guides', 'guides'],
  ['Architecture', 'architecture'],
  ['Explorer', 'explore'],
  ['Reference', 'reference'],
  ['Benchmarks', 'benchmarks'],
  ['Themes', 'create'],
] as const;

export function Sections({ site, page }: FrameProps): VNode {
  const section = findGroup(site.contents, page?.key)?.section.title;
  return (
    <nav class='docs-sections' aria-label='Sections'>
      <ul>
        {destinations.map(([label, key]) => {
          const current = page?.key === key || page?.key.startsWith(key + '/') ||
            section === label;
          return (
            <li key={key}>
              <a href={pageAddress(site.baseUrl, key)} aria-current={current ? 'true' : undefined}>
                {label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Version({ site }: { site: Site }): VNode {
  const base = new URL(site.baseUrl);
  const root = base.pathname.replace(/\/(?:(?:next|canary)\/)?(?:preview\/)?$/, '/');
  const stable = site.channel === 'stable';
  return (
    <label class='docs-version'>
      <select aria-label='Documentation channel' title={site.version}>
        <option selected={!stable} value={root + 'next/preview/'}>preview</option>
        <option selected={stable} value={root}>stable</option>
      </select>
      <Icon name='chevron-down' size={16} />
    </label>
  );
}

/** The pages of the section, at the left of the article. */
export function ContentsList({ site, page }: FrameProps): VNode | null {
  const place = findGroup(site.contents, page?.key);
  if (!place) return null;
  // The reference has hundreds of pages. Show the current package beside the article.
  const reference = place.section.title === 'Reference';
  const hub = page?.key === 'reference';
  const groups = reference ? [place.group] : place.section.groups;
  return (
    <nav class='docs-contents' aria-label={`Pages in ${place.section.title}`}>
      <div class='docs-contents__groups'>
        {reference && !hub && <a href={pageAddress(site.baseUrl, 'reference')}>All reference</a>}
        {groups.map((group) => (
          <section key={group.title}>
            <h2 aria-current={group === place.group ? 'true' : undefined}>{group.title}</h2>
            {hub
              ? <SectionLinks page={page} depth={3} />
              : <PageLinks site={site} page={page} group={group} />}
          </section>
        ))}
        {place.section.title === 'Architecture' && (
          <div class='chapter-links'>
            <a href={pageAddress(site.baseUrl, 'guides')}>
              Guide index →
            </a>
            <a
              href={pageAddress(site.baseUrl, 'explore') +
                '?view=system&scenario=service-placement&scale=map&path=service-placement'}
            >
              System explorer ↗
            </a>
          </div>
        )}
      </div>
    </nav>
  );
}

function PageLinks({ site, page, group }: FrameProps & { group: ContentsGroup }): VNode {
  return (
    <ul>
      {group.pages.map(({ key, title }) => (
        <li key={key}>
          <a
            href={pageAddress(site.baseUrl, key)}
            aria-current={key === page?.key ? 'page' : undefined}
            class={key === page?.key ? 'docs-raised' : undefined}
          >
            {title}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The menu of a phone. Without a script, its link leads to the footer. */
function SiteMenu({ site, page }: FrameProps): VNode {
  return (
    <BottomSheet
      name='menu'
      href='#site-links'
      title='Menu'
      heading={<Logo />}
      link='Menu'
    >
      <Sections site={site} page={page} />
      <SearchButton />
      <MenuGroups site={site} page={page} />
      <div class='docs-menu__end'>
        <ThemeChoice />
        <a href={REPOSITORY}>GitHub</a>
      </div>
    </BottomSheet>
  );
}

function MenuGroups({ site, page }: FrameProps): VNode {
  const place = findGroup(site.contents, page?.key);
  const sections: readonly ContentsSection[] = place ? [place.section] : site.contents;
  return (
    <div class='docs-menu__groups'>
      {sections.flatMap(({ title, groups }) =>
        groups.map((group) =>
          title === 'Reference' && group !== place?.group && group.pages[0]
            ? (
              <a
                key={group.title}
                class='docs-menu__group'
                href={pageAddress(site.baseUrl, group.pages[0].key)}
              >
                {group.title}
                <Icon name='chevron-right' size={18} />
              </a>
            )
            : (
              <details key={group.title} open={group === place?.group}>
                <summary aria-current={group === place?.group ? 'true' : undefined}>
                  {group.title}
                  <Icon name='chevron-down' size={18} />
                </summary>
                <PageLinks site={site} page={page} group={group} />
              </details>
            )
        )
      )}
    </div>
  );
}

/** The sections of the page as links. */
function SectionLinks({ page, depth = 2 }: { page: Page; depth?: 2 | 3 }): VNode {
  return (
    <ul class={depth === 2 ? 'docs-section-links' : undefined}>
      {page.blocks.flatMap(({ nodes }) => nodes).map((node) =>
        node.type === 'heading' && node.depth === depth
          ? (
            <li key={headingId(node)}>
              <a href={`#${headingId(node)}`}>
                <Inline nodes={node.children} />
              </a>
            </li>
          )
          : null
      )}
    </ul>
  );
}

/** "On this page" in the notes column. On a phone it appears when the bar below leads to it. */
export function PageSections({ page }: { page: Page }): VNode {
  return (
    <nav id='on-this-page' class='docs-page-sections' aria-labelledby='on-this-page-title'>
      <p id='on-this-page-title'>On this page</p>
      <SectionLinks page={page} />
    </nav>
  );
}

/** The bar with "On this page" below the header of a phone. */
export function PageBar({ site, page }: { site: Site; page: Page }): VNode {
  const place = findGroup(site.contents, page.key);
  if (place?.section.title === 'Architecture') {
    return (
      <nav class='docs-page-bar' aria-label='Architecture'>
        <BottomSheet
          name='sections'
          href='#site-links'
          title='Architecture'
          link={
            <>
              Architecture / All chapters<Icon name='chevron-down' size={18} />
            </>
          }
        >
          <div class='docs-menu__groups'>
            <PageLinks site={site} page={page} group={place.group} />
          </div>
        </BottomSheet>
      </nav>
    );
  }
  return (
    <nav class='docs-page-bar' aria-label='On this page'>
      <BottomSheet
        name='sections'
        href='#on-this-page'
        title='On this page'
        link={
          <>
            <Icon name='list' size={18} />
            On this page
            <Icon name='chevron-down' size={18} />
          </>
        }
      >
        <SectionLinks page={page} />
      </BottomSheet>
    </nav>
  );
}

export function Footer({ site, page }: FrameProps): VNode {
  return (
    <footer id='site-links' class='docs-footer' tabIndex={-1}>
      <noscript>
        <ContentsList site={site} page={page} />
      </noscript>
      <div class='docs-footer__main'>
        <Mark />
        <nav aria-label='Documentation'>
          {site.contents.filter(({ groups }) => groups.length > 0).map((section) => (
            <section key={section.title}>
              <h2>{section.title}</h2>
              <ul>
                {(section.title === 'Reference' ? section.groups.slice(0, 1) : section.groups).map((
                  { title, pages: [first] },
                ) => (
                  <li key={title}>
                    <a href={pageAddress(site.baseUrl, first.key)}>{title}</a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section>
            <h2>Project</h2>
            <ul>
              {PROJECT_LINKS.map(([title, address]) => (
                <li key={title}>
                  <a href={address}>{title}</a>
                </li>
              ))}
            </ul>
          </section>
        </nav>
      </div>
      <p>Apache-2.0</p>
    </footer>
  );
}

export function SearchButton(): VNode {
  return (
    <button
      type='button'
      class='docs-search'
      aria-label='Search the documentation'
      aria-haspopup='dialog'
    >
      <Icon name='search' size={20} />
      <span>Search</span>
      <kbd>⌘K</kbd>
    </button>
  );
}
