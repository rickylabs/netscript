/**
 * The page inside its frame: the place of every block, and the space above it.
 *
 * This is the only file that defines where a block goes. It gets the blocks with their roles, so
 * another layout needs no change to a page.
 */
import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import { Card } from '@registry/components/ui/card.tsx';
import { NETSCRIPT_ICONS, NETSCRIPT_MARKS } from '@registry/lib/netscript-icons.ts';
import type { Code } from 'mdast';
import type { ComponentChildren, VNode } from 'preact';
import { findGroup } from '../content/contents.ts';
import { pageAddress } from '../content/links.ts';
import type { Block, Page } from '../content/page.ts';
import type { Role } from '../content/roles.ts';
import type { Site } from '../content/site.ts';
import { CodeBlock, WrapLines } from './code/block.tsx';
import { GuideFilter, GuideGroup, GuidePath } from './guides.tsx';
import { ProjectFiles } from './file-tree.tsx';
import { ContentsList, Footer, Header, PageBar, PageSections, Sections } from './frame.tsx';
import { Markdown } from './markdown.tsx';
import { FigureDrawing } from './drawings/mod.tsx';
import { HomePage } from './home.tsx';
import { ExplorerIcons } from './explorer-icons.tsx';
import SystemExplorer from '../islands/SystemExplorer.tsx';
import type { Explorer } from '../content/explorer-model.ts';
import { CalloutBox, FactStrip, Recoveries, RelatedPages } from './parts.tsx';
import { Benchmark } from './benchmark.tsx';

export interface LayoutProps {
  readonly site: Site;
  readonly page: Page | undefined;
  readonly children: ComponentChildren;
}

/** Header, contents list and footer around the content of a page. */
export function Layout({ site, page, children }: LayoutProps): VNode {
  if (page?.key === 'explore') {
    return (
      <IconProvider iconSet={NETSCRIPT_ICONS}>
        <a href='#main-content' class='docs-skip'>Skip to content</a>
        <Header site={site} page={page} />
        <main id='main-content' tabIndex={-1} data-pagefind-body=''>{children}</main>
        <Footer site={site} page={page} />
      </IconProvider>
    );
  }
  if (page?.key === 'benchmarks') {
    return (
      <IconProvider iconSet={NETSCRIPT_ICONS}>
        <Header site={site} page={page} />
        <main id='main-content' data-pagefind-body='' tabIndex={-1}>{children}</main>
        <footer id='site-links'>
          <a href={pageAddress(site.baseUrl, '')}>NetScript docs</a>
          <ContentsList site={site} page={page} />
        </footer>
      </IconProvider>
    );
  }
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
      <a href='#main-content' class='docs-skip'>Skip to content</a>
      {site.preview && (
        <aside class='docs-banner' aria-label='Preview'>
          This preview of the new documentation is incomplete.{' '}
          <a href={site.currentSiteUrl}>Open the complete documentation</a>
        </aside>
      )}
      <Header site={site} page={page} />
      {page && !page.builder && page.frontMatter.type !== 'home' && (
        <PageBar site={site} page={page} />
      )}
      <div class='docs-columns'>
        <ContentsList site={site} page={page} />
        <main aria-label='Documentation' data-pagefind-body='' id='main-content' tabIndex={-1}>
          {children}
        </main>
      </div>
      {page?.key === ''
        ? (
          <noscript>
            <div id='site-links' class='docs-sheet--menu'>
              <Sections site={site} page={page} />
            </div>
          </noscript>
        )
        : <Footer site={site} page={page} />}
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
  figure: 'object',
  caption: 'text',
  callout: 'object',
  facts: 'object',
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
  /** A table with many columns, or a drawing, takes the place of the notes too. */
  readonly wide: boolean;
  /** The number of a step. */
  readonly step?: number;
}

/** The text of a page with its notes and, in the preview, the current pages that it replaces. */
export function PageContent({ site, page }: { site: Site; page: Page }): VNode {
  if (page.key === 'explore' && 'graph' in page) {
    return (
      <>
        <ExplorerIcons />
        <SystemExplorer graph={page.graph as Explorer} />
      </>
    );
  }
  if (page.frontMatter.type === 'home') return <HomePage page={page} />;
  if (page.key === 'benchmarks') return <Benchmark page={page} />;
  const head = page.blocks.filter(({ role }) => KINDS[role] === 'head');
  const chapter = findGroup(site.contents, page.key)?.section.title === 'Architecture';
  const chapterPath = chapter ? page.blocks.find((b) => b.role === 'meta') : undefined;
  const paragraph = chapterPath?.nodes[0];
  const link = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined;
  const guidePath = !chapter
    ? page.blocks.find((b) => b.role === 'meta' && b.notes['system-path'])
    : undefined;
  const removedPath = link?.type === 'link' ? chapterPath : guidePath;
  const rows = readRows(
    removedPath ? page.blocks.filter((b) => b !== removedPath) : page.blocks,
  );
  const assets = collectFigureAssets(page.blocks);
  // The rows begin below the head, which is the first row of the grid.
  const placed = rows.map((row, index) => ({ ...row, line: index + 2 }));
  const taken = placed.filter(({ notes, wide }) => notes.length > 0 || wide);
  const nextTaken = (line: number) => taken.find((row) => row.line > line)?.line ?? rows.length + 2;
  return (
    <article
      class='docs-article'
      data-reference-hub={page.key === 'reference' || undefined}
    >
      {assets.diagramWidths.length > 0 && (
        <style>
          {assets.diagramWidths.map((w) =>
            `@container(max-width:${w - 1}px){.diagram-${w}{display:none}}`
          ).join('') +
            `@media(forced-colors:none){${
              assets.diagramWidths.map((w) =>
                `@container(min-width:${w}px){.diagram-${w}+ol{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}`
              ).join('')
            }}@media(forced-colors:active){.diagram{display:none}}.diagram-list li+li{margin-block-start:var(--ns-space-3)}.diagram-list li p:first-child{font-weight:var(--ns-weight-heading)}`}
        </style>
      )}
      {assets.drawingAssets && (
        <>
          <script type='module' src={assets.drawingAssets + 'load.js'} />
          <noscript>
            <style>{`@import url(${assets.drawingAssets}sim.css);`}</style>
          </noscript>
        </>
      )}
      <header>
        <Breadcrumb site={site} page={page} />
        {head.map((block, index) => (
          <div key={index} class={`docs-${block.role}`}>
            <Markdown nodes={block.nodes} />
          </div>
        ))}
        {page.key === 'guides' && <GuideFilter />}
      </header>
      {/* A column as high as the rows beside it, so that the list inside can stay in view. */}
      <div
        class='docs-article__sections'
        style={{ gridRow: `1 / ${nextTaken(1)}` }}
      >
        <PageSections page={page} />
        {link?.type === 'link' && (
          <Card class='system-path'>
            <span>System path</span>
            <strong>
              <Markdown nodes={link.children} />
            </strong>
            <a href={link.url}>Open in System explorer ↗</a>
          </Card>
        )}
        {guidePath && <GuidePath block={guidePath} />}
      </div>
      {placed.map(({ space, notes, wide, line, ...row }, index) => (
        <>
          <div
            key={index}
            class={`docs-row docs-${row.blocks[0].role}`}
            data-version-source={row.blocks[0].notes['version-source']}
            data-space={space}
            data-wide={wide || undefined}
            style={{ gridRow: line }}
          >
            {row.blocks[0].preview && (
              <iframe
                data-example=''
                title='Live example'
                width='100%'
                height='300'
                src={row.blocks[0].preview}
              />
            )}
            {chapter && row.blocks[0].role === 'next'
              ? (
                <nav class='chapter-next' aria-label='Next'>
                  <Card interactive>
                    <span>Next</span>
                    <Markdown nodes={row.blocks[0].nodes} />
                  </Card>
                </nav>
              )
              : (
                <RowContent
                  {...row}
                  chapter={chapter}
                  guide={Boolean(guidePath) || page.key === 'guides'}
                />
              )}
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
  let steps = 0;
  for (const [index, block] of blocks.entries()) {
    const last = rows.at(-1);
    const kind = KINDS[block.role];
    // The list of the sections ends beside the first row. A note there would move the text down, so
    // the output gets its own row and the note stands beside that one.
    const hasEarlyNote = rows.length === 1 && blocks[index + 1]?.role === 'margin-note';
    if (kind === 'head') continue;
    if (kind === 'note') last?.notes.push(block);
    else if (last?.notes.length === 0 && !hasEarlyNote && belongsTo(last.blocks, block)) {
      last.blocks.push(block);
    } else {
      const above = last?.blocks[0].role;
      rows.push({
        blocks: [block],
        above,
        space: spaceAbove(block, above),
        notes: [],
        step: block.role === 'step' ? ++steps : undefined,
      });
    }
  }
  return rows.map((row) => ({
    ...row,
    wide: row.notes.length === 0 &&
      (columnsOf(row.blocks[0]) > 3 || isWideFigure(row.blocks[0]) ||
        (!!row.blocks[0].part && 'drawing' in row.blocks[0].part &&
          row.blocks[0].part.drawing.name !== 'architecture')),
  }));
}

function isWideFigure(block: Block): boolean {
  return block.nodes.some((node) => {
    if (node.type !== 'list' || !node.data?.figure) return false;
    return 'html' in node.data.figure || node.data.figure.width > 600;
  });
}

function collectFigureAssets(blocks: readonly Block[]): {
  diagramWidths: number[];
  drawingAssets?: string;
} {
  let drawingAssets: string | undefined;
  const widths = new Set<number>();
  for (const block of blocks) {
    for (const node of block.nodes) {
      if (node.type !== 'list' || !node.data?.figure) continue;
      const figure = node.data.figure;
      if ('html' in figure) {
        drawingAssets ??= figure.assets;
      } else {
        widths.add(figure.width);
      }
    }
  }
  return { diagramWidths: [...widths].sort((a, b) => a - b), drawingAssets };
}

const CODE_ROLES: ReadonlySet<Role> = new Set(['code', 'result']);
const HEADING_ROLES: ReadonlySet<Role | undefined> = new Set(['section', 'step', 'subsection']);

function belongsTo([first, output]: readonly Block[], block: Block): boolean {
  if (first.role === 'section' && first.notes.mark) return !output && block.role === 'body';
  if (first.role === 'recovery') return block.role === 'recovery';
  // The box of a command has one output. Another one, such as a log, gets its own box.
  return first.role === 'code' && !output && block.role === 'result' &&
    codeOf(block).lang === 'text';
}

function spaceAbove({ role, part }: Block, above: Role | undefined): Space {
  const isDrawing = part !== undefined && 'drawing' in part;
  if (!above) return 'head';
  if (role === 'section' || role === 'step') return 'section';
  if (role === 'next') return 'end';
  // The box of a code block already has a space at its end.
  if (role === 'caption' && CODE_ROLES.has(above)) return 'text';
  const isText = KINDS[role] === 'text' && !isDrawing;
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
  { blocks, above, step, chapter, guide }: Pick<Row, 'blocks' | 'above' | 'step'> & {
    chapter: boolean;
    guide: boolean;
  },
): VNode {
  const [{ role, nodes, notes, part }, output] = blocks;
  if (role === 'section' && notes.mark && output) {
    return <GuideGroup heading={blocks[0]} body={output} />;
  }
  if (CODE_ROLES.has(role)) {
    return (
      <WrapLines.Provider value={chapter}>
        <CodeBlock
          node={codeOf(blocks[0])}
          output={output && codeOf(output)}
          choices={part && 'choices' in part ? part.choices : undefined}
        />
      </WrapLines.Provider>
    );
  }
  if (part && 'recovery' in part) {
    const recoveries = blocks.flatMap(({ part }) =>
      part && 'recovery' in part ? [part.recovery] : []
    );
    return <Recoveries recoveries={recoveries} label={!HEADING_ROLES.has(above)} />;
  }
  if (part && 'callout' in part) {
    return <CalloutBox callout={part.callout} info={notes.tone === 'info'} />;
  }
  if (part && 'facts' in part) return <FactStrip facts={part.facts} />;
  if (part && 'drawing' in part) {
    return (
      <>
        {notes.title && <p class='docs-figure__title'>{notes.title}</p>}
        <FigureDrawing drawing={part.drawing} />
        <Markdown nodes={nodes} />
      </>
    );
  }
  if (chapter && notes.layout === 'index' && nodes[0].type === 'list' && nodes[0].ordered) {
    const marks = [
      'contracts',
      'plugins',
      'jobs',
      'agents',
      'auth',
      'desktop',
      'telemetry',
    ] as const;
    return (
      <ol class='chapter-map'>
        {nodes[0].children.map(({ children: [line] }, i) => {
          if (line.type !== 'paragraph') throw new Error('Expected a chapter link and label');
          return (
            <li key={i}>
              <Icon iconSet={NETSCRIPT_MARKS} name={marks[i]} size={26} />
              <Markdown nodes={line.children} />
            </li>
          );
        })}
      </ol>
    );
  }
  if (part && 'tree' in part) return <ProjectFiles tree={part.tree} />;
  if (part && 'related' in part) return <RelatedPages pages={part.related} guide={guide} />;
  return (
    <>
      {step && <span class='docs-step__number docs-raised'>{step}</span>}
      <Markdown nodes={nodes} />
    </>
  );
}

function Breadcrumb({ site, page }: { site: Site; page: Page }): VNode | null {
  const place = findGroup(site.contents, page.key);
  if (!place || page.key === 'reference') return null;
  const { section, group } = place;
  if (section.title === 'Architecture') {
    const index = group.pages.findIndex((p) => p.key === page.key);
    return (
      <nav class='docs-breadcrumb' data-chapter='' aria-label='Breadcrumb'>
        <a href={pageAddress(site.baseUrl, group.pages[0].key)}>{section.title}</a> /{' '}
        {String(index + 1).padStart(2, '0')}
      </nav>
    );
  }
  const guide = group.pages[0]?.key === 'guides';
  const number = group.pages.findIndex((p) => p.key === page.key) + 1;
  return (
    <nav class='docs-breadcrumb' aria-label='Breadcrumb'>
      <ol>
        <li>
          <a href={pageAddress(site.baseUrl, section.groups[0].pages[0].key)}>{section.title}</a>
          {guide ? '/' : <Icon name='chevron-right' size={14} />}
        </li>
        <li>{guide ? String(number).padStart(2, '0') : group.title}</li>
      </ol>
    </nav>
  );
}

function Replaces({ site, page }: { site: Site; page: Page }): VNode {
  return (
    <section class='docs-replaces' aria-labelledby='replaces'>
      <p id='replaces'>Replaces these current pages</p>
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
