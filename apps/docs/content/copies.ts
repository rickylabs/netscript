/** Writes a page as Markdown for coding agents, with the same text as its HTML. */
import type { BlockContent, Nodes, RootContent } from 'mdast';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { toMarkdown } from 'mdast-util-to-markdown';
import { stringify } from 'yaml';
import { pageAddress } from './links.ts';
import type { Block, Page } from './page.ts';

/**
 * The Markdown copy of a page.
 *
 * The front matter has the title, the description and the address. The MCP server reads the first
 * two for its list of pages.
 */
export function writeCopy(page: Page, baseUrl: string): string {
  const url = new URL(pageAddress(baseUrl, page.key), baseUrl).href;
  const head = stringify(
    { title: page.frontMatter.title, description: describe(page), url },
    { lineWidth: 0 },
  );
  const children = page.blocks.flatMap(writeBlock).map((node) => withFullLinks(node, url));
  const body = toMarkdown({ type: 'root', children }, {
    bullet: '-',
    emphasis: '_',
    fences: true,
    listItemIndent: 'one',
    rule: '-',
    extensions: [gfmToMarkdown({ tablePipeAlign: false })],
  });
  return `---\n${head}---\n\n${body}`;
}

/** What a reader does with the page and when, from its front matter. */
export function describe({ frontMatter: { task, when } }: Page): string {
  return [task, when].map((text) => /[.!?]$/.test(text) ? text : `${text}.`).join(' ');
}

/** The nodes of a block without its role. The name of a file goes into the first line of its code. */
function writeBlock({ role, notes, nodes }: Block): readonly RootContent[] {
  switch (role) {
    case 'code':
      return nodes.map((node) =>
        node.type === 'code' && notes.file
          ? { ...node, lang: node.lang || 'text', meta: `title="${notes.file}"` }
          : node
      );
    case 'callout':
      return [{ type: 'blockquote', children: nodes.filter(isBlock) }];
    case 'next':
      return [
        { type: 'paragraph', children: [{ type: 'text', value: 'Related pages:' }] },
        ...nodes,
      ];
    default:
      return nodes;
  }
}

/** `parts.ts` accepts a callout of paragraphs only, so this filter drops nothing. */
function isBlock(node: RootContent): node is BlockContent {
  return ['blockquote', 'code', 'list', 'paragraph', 'table'].includes(node.type);
}

/** A copy can be read outside the site, so its links have the host. */
function withFullLinks<T extends Nodes>(node: T, url: string): T {
  if (node.type === 'link') return { ...node, url: new URL(node.url, url).href };
  if (!('children' in node)) return node;
  return {
    ...node,
    children: (node.children as Nodes[]).map((child) => withFullLinks(child, url)),
  } as T;
}
