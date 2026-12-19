/**
 * The layout of every page: header, preview banner, blocks and the list of replaced pages.
 *
 * This is the only file that knows where a block goes. It gets the blocks with their roles, so
 * another layout needs no change to a page.
 */
import ThemeToggle from '@registry/islands/ThemeToggle.tsx';
import type { ComponentChildren, VNode } from 'preact';
import { pageAddress } from '../content/links.ts';
import type { Block, Page } from '../content/page.ts';
import type { Site } from '../content/site.ts';
import { Markdown } from './markdown.tsx';

/** Header and banner around the content of a page. */
export function Layout({ site, children }: { site: Site; children: ComponentChildren }): VNode {
  return (
    <>
      <a href='#main-content' class='docs-skip'>Skip to the content</a>
      {site.preview && <PreviewBanner site={site} />}
      <header class='docs-header'>
        <a href={pageAddress(site.baseUrl, '')} class='docs-brand'>NetScript docs</a>
        <ThemeToggle />
      </header>
      <main id='main-content' tabIndex={-1}>{children}</main>
    </>
  );
}

/** A page with its blocks and, in the preview, the current pages that it replaces. */
export function PageContent({ site, page }: { site: Site; page: Page }): VNode {
  return (
    <article>
      {page.blocks.map((block, index) => <PageBlock key={index} block={block} />)}
      {site.preview && page.replaces.length > 0 && (
        <aside class='docs-replaces' aria-labelledby='replaces'>
          <h2 id='replaces'>Replaces</h2>
          <ul>
            {page.replaces.map((address) => (
              <li key={address}>
                <a href={new URL(address.slice(1), site.currentSiteUrl).href}>{address}</a>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </article>
  );
}

/** The start page while the docs home has no text: every page with its task. */
export function PageList({ site }: { site: Site }): VNode {
  return (
    <>
      <h1>NetScript documentation</h1>
      <ul>
        {site.pages.map((page) => (
          <li key={page.key}>
            <a href={pageAddress(site.baseUrl, page.key)}>{page.frontMatter.title}</a>
            <br />
            {page.frontMatter.task}
          </li>
        ))}
      </ul>
    </>
  );
}

function PageBlock({ block }: { block: Block }): VNode {
  return (
    <div data-role={block.role}>
      {block.notes.file && <p class='docs-file'>{block.notes.file}</p>}
      <Markdown nodes={block.nodes} />
    </div>
  );
}

function PreviewBanner({ site }: { site: Site }): VNode {
  const groups = site.groups.length === 1
    ? `Page group ${site.groups[0]} is`
    : `Page groups ${site.groups.join(', ')} are`;
  return (
    <p class='docs-banner'>
      Preview of the new documentation. {groups} published so far.{' '}
      <a href={site.currentSiteUrl}>Read the complete documentation</a>
    </p>
  );
}
