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
        <a href={pageAddress(site.baseUrl, '')} class='docs-header__home'>
          <Logo />
          <span class='docs-sr'>NetScript documentation</span>
        </a>
        <Sections site={site} page={page} />
        <SearchButton />
        <div class='docs-header__tools'>
          <Version site={site} />
          <a href={REPOSITORY} class='docs-icon-button' aria-label='NetScript on GitHub'>
            <Icon name='repo' size={20} />
          </a>
          <ThemeButton />
        </div>
        <SiteMenu site={site} page={page} />
      </div>
    </header>
  );
}

/** Show a section once it has a destination. */
function Sections({ site, page }: FrameProps): VNode {
  // The home page belongs to the first section.
  const current = page?.key === ''
    ? site.contents[0]
    : findGroup(site.contents, page?.key)?.section;
  return (
    <nav class='docs-sections' aria-label='Sections'>
      <ul>
        {site.contents.map((section) => {
          const first = section.groups[0]?.pages[0];
          if (!first) return null;
          return (
            <li key={section.title}>
              <a
                href={pageAddress(site.baseUrl, first.key)}
                aria-current={section === current ? 'true' : undefined}
              >
                {section.title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Version({ site }: { site: Site }): VNode {
  return (
    <p class='docs-version'>
      <span class='docs-sr'>Version</span> {site.version}
    </p>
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
      link={
        <>
          <Icon name='menu' size={20} />
          <span class='docs-sr'>Menu</span>
        </>
      }
    >
      <Sections site={site} page={page} />
      <SearchButton />
      <MenuGroups site={site} page={page} />
      <div class='docs-menu__end'>
        <ThemeChoice />
        <Version site={site} />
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
export function PageBar({ page }: { page: Page }): VNode {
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

function SearchButton(): VNode {
  return (
    <button
      type='button'
      class='docs-search'
      aria-label='Search the documentation'
      aria-haspopup='dialog'
    >
      <Icon name='search' size={20} />
      <span>Search</span>
      <kbd>/</kbd>
    </button>
  );
}
