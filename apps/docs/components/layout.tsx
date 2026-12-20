/**
 * The page inside its frame: the place of every block, and the space above it.
 *
 * This is the only file that defines where a block goes. It gets the blocks with their roles, so
 * another layout needs no change to a page.
 */
import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { Code } from 'mdast';
import type { ComponentChildren, VNode } from 'preact';
import { findGroup } from '../content/contents.ts';
import { pageAddress } from '../content/links.ts';
import type { Block, Page } from '../content/page.ts';
import type { Role } from '../content/roles.ts';
import type { Site } from '../content/site.ts';
import { CodeSample, Output } from './code.tsx';
import { ProjectFiles } from './file-tree.tsx';
import { ContentsList, Footer, Header, PageBar, PageSections } from './frame.tsx';
import { Markdown } from './markdown.tsx';
import { CalloutBox, Recoveries, RelatedPages } from './parts.tsx';

export interface LayoutProps {
  readonly site: Site;
  readonly page: Page | undefined;
  readonly children: ComponentChildren;
}

/** Header, contents list and footer around the content of a page. */
export function Layout({ site, page, children }: LayoutProps): VNode {
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
      <a href='#main-content' class='docs-skip'>Skip to the content</a>
      {site.preview && (
        <aside class='docs-banner' aria-label='Preview'>
          This preview of the new documentation is incomplete.{' '}
          <a href={site.currentSiteUrl}>Open the complete documentation</a>
        </aside>
      )}
      <Header site={site} page={page} />
      {page && <PageBar page={page} />}
      <div class='docs-columns'>
        <ContentsList site={site} page={page} />
        <main id='main-content' tabIndex={-1}>{children}</main>
      </div>
      <Footer site={site} page={page} />
    </IconProvider>
  );
}

/**
 * What a block is to the blocks around it.
 *
 * `head` is the top of the page, `note` stands beside the block above it, and `object` is
 * everything that is no line of text, such as code or a table.
 */
type Kind = 'head' | 'heading' | 'text' | 'object' | 'note';

const KINDS: Readonly<Record<Role, Kind>> = {
  title: 'head',
  lede: 'head',
  meta: 'text',
  body: 'text',
  section: 'heading',
  step: 'heading',
  subsection: 'text',
  code: 'object',
  result: 'object',
  table: 'object',
  tree: 'object',
  figure: 'text',
  caption: 'text',
  callout: 'object',
  'margin-note': 'note',
  recovery: 'object',
  next: 'object',
};

/** The space above a row. `assets/article.css` has the size of each one. */
type Space = 'head' | 'section' | 'heading' | 'heading-object' | 'text' | 'object' | 'end';

interface Row {
  /** More than one block for a command with its output, and for errors in a row. */
  readonly blocks: readonly [Block, ...Block[]];
  /** Role of the row above. */
  readonly above: Role | undefined;
  readonly space: Space;
  readonly notes: readonly Block[];
  /** A table with many columns takes the place of the notes too. */
  readonly wide: boolean;
  /** The number of a step. */
  readonly step?: number;
  /** Name of a code block for a screen reader, with a number if the page has that name before. */
  readonly label?: string;
}

/** The text of a page with its notes and, in the preview, the current pages that it replaces. */
export function PageContent({ site, page }: { site: Site; page: Page }): VNode {
  const head = page.blocks.filter(({ role }) => KINDS[role] === 'head');
  const rows = readRows(page.blocks);
  // The rows begin below the head, which is the first row of the grid.
  const placed = rows.map((row, index) => ({ ...row, line: index + 2 }));
  const taken = placed.filter(({ notes, wide }) => notes.length > 0 || wide);
  const nextTaken = (line: number) => taken.find((row) => row.line > line)?.line ?? rows.length + 2;
  return (
    <article class='docs-article'>
      <header>
        <Breadcrumb site={site} page={page} />
        {head.map((block, index) => (
          <div key={index} class={`docs-${block.role}`}>
            <Markdown nodes={block.nodes} />
          </div>
        ))}
      </header>
      {/* A column as high as the rows beside it, so that the list inside can stay in view. */}
      <div class='docs-article__sections' style={{ gridRow: `1 / ${nextTaken(1)}` }}>
        <PageSections page={page} />
      </div>
      {placed.map(({ space, notes, wide, line, ...row }, index) => (
        <>
          <div
            key={index}
            class={`docs-row docs-${row.blocks[0].role}`}
            data-space={space}
            data-wide={wide || undefined}
            style={{ gridRow: line }}
          >
            <RowContent {...row} />
          </div>
          {notes.length > 0 && (
            <div
              class='docs-note'
              role='note'
              data-space={space}
              style={{ gridRow: `${line} / ${nextTaken(line)}` }}
            >
              {notes.map((note, index) => <Markdown key={index} nodes={note.nodes} />)}
            </div>
          )}
        </>
      ))}
      {site.preview && page.replaces.length > 0 && <Replaces site={site} page={page} />}
    </article>
  );
}

/** Sort the blocks into rows. A note belongs to the row of the block above it. */
function readRows(blocks: readonly Block[]): readonly Row[] {
  const rows: (Omit<Row, 'wide'> & { blocks: [Block, ...Block[]]; notes: Block[] })[] = [];
  const names = new Map<string, number>();
  let steps = 0;
  for (const [index, block] of blocks.entries()) {
    const last = rows.at(-1);
    const kind = KINDS[block.role];
    // The list of the sections ends beside the first row. A note there would move the text down, so
    // the output gets its own row and the note stands beside that one.
    const hasEarlyNote = rows.length === 1 && blocks[index + 1]?.role === 'margin-note';
    if (kind === 'head') continue;
    if (kind === 'note') last?.notes.push(block);
    else if (last?.notes.length === 0 && !hasEarlyNote && belongsTo(last.blocks[0], block)) {
      last.blocks.push(block);
    } else {
      const above = last?.blocks[0].role;
      rows.push({
        blocks: [block],
        above,
        space: spaceAbove(block.role, above),
        notes: [],
        step: block.role === 'step' ? ++steps : undefined,
        label: block.role === 'code' ? labelOf(block.notes.file, names) : undefined,
      });
    }
  }
  return rows.map((row) => ({
    ...row,
    wide: row.notes.length === 0 && columnsOf(row.blocks[0]) > 3,
  }));
}

function labelOf(name: string | undefined, names: Map<string, number>): string | undefined {
  if (!name) return undefined;
  const count = (names.get(name) ?? 0) + 1;
  names.set(name, count);
  return count > 1 ? `${name} (${count})` : name;
}

const CODE_ROLES: ReadonlySet<Role> = new Set(['code', 'result']);
const HEADING_ROLES: ReadonlySet<Role | undefined> = new Set(['section', 'step', 'subsection']);

function belongsTo(first: Block, block: Block): boolean {
  if (first.role === 'recovery') return block.role === 'recovery';
  return first.role === 'code' && block.role === 'result' && codeOf(block).lang === 'text';
}

function spaceAbove(role: Role, above: Role | undefined): Space {
  if (!above) return 'head';
  if (role === 'section' || role === 'step') return 'section';
  if (role === 'next') return 'end';
  // The box of a code block already has a space at its end.
  if (role === 'caption' && CODE_ROLES.has(above)) return 'text';
  const isText = KINDS[role] === 'text';
  if (KINDS[above] === 'heading') return isText ? 'heading' : 'heading-object';
  return isText && KINDS[above] === 'text' ? 'text' : 'object';
}

function columnsOf({ nodes: [node] }: Block): number {
  return node?.type === 'table' ? node.children[0].children.length : 0;
}

/** `content/parts.ts` stops the build when the role `code` or `result` has another node. */
function codeOf({ nodes: [node] }: Block): Code {
  return node as Code;
}

function RowContent(
  { blocks, above, step, label }: Pick<Row, 'blocks' | 'above' | 'step' | 'label'>,
): VNode {
  const [{ role, notes, nodes, part }, output] = blocks;
  if (role === 'code') {
    return (
      <CodeSample
        node={codeOf(blocks[0])}
        name={notes.file}
        label={label}
        output={output && codeOf(output)}
      />
    );
  }
  if (role === 'result') return <Output node={codeOf(blocks[0])} />;
  if (part && 'recovery' in part) {
    const recoveries = blocks.flatMap(({ part }) =>
      part && 'recovery' in part ? [part.recovery] : []
    );
    return <Recoveries recoveries={recoveries} label={!HEADING_ROLES.has(above)} />;
  }
  if (part && 'callout' in part) return <CalloutBox callout={part.callout} />;
  if (part && 'tree' in part) return <ProjectFiles tree={part.tree} />;
  if (part && 'related' in part) return <RelatedPages pages={part.related} />;
  return (
    <>
      {step && <span class='docs-step__number'>{step}</span>}
      <Markdown nodes={nodes} />
    </>
  );
}

function Breadcrumb({ site, page }: { site: Site; page: Page }): VNode | null {
  const place = findGroup(site.contents, page.key);
  if (!place) return null;
  const { section, group } = place;
  return (
    <nav class='docs-breadcrumb' aria-label='Breadcrumb'>
      <ol>
        <li>
          <a href={pageAddress(site.baseUrl, section.groups[0].pages[0].key)}>{section.title}</a>
          <Icon name='chevron-right' size={14} />
        </li>
        <li>{group.title}</li>
      </ol>
    </nav>
  );
}

function Replaces({ site, page }: { site: Site; page: Page }): VNode {
  return (
    <section class='docs-replaces' aria-labelledby='replaces'>
      <p id='replaces'>Pages of the current documentation that this page replaces</p>
      <ul>
        {page.replaces.map((address) => (
          <li key={address}>
            <a href={new URL(address.slice(1), site.currentSiteUrl).href}>{address}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The start page while the docs home has no text: every page with its task. */
export function PageList({ site }: { site: Site }): VNode {
  return (
    <article class='docs-article'>
      <header>
        <div class='docs-title'>
          <h1>NetScript documentation</h1>
        </div>
      </header>
      <ul class='docs-page-list'>
        {site.pages.map((page) => (
          <li key={page.key}>
            <a href={pageAddress(site.baseUrl, page.key)}>{page.frontMatter.title}</a>
            <br />
            {page.frontMatter.task}
          </li>
        ))}
      </ul>
    </article>
  );
}
