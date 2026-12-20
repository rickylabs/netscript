/** Writes a page as Markdown for coding agents, with the same text as its HTML. */
import type { BlockContent, Code, Nodes, RootContent } from 'mdast';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { toMarkdown } from 'mdast-util-to-markdown';
import { stringify } from 'yaml';
import type { CodeBlock, CodeLine } from './code/model.ts';
import { pageAddress } from './links.ts';
import type { Block, Page } from './page.ts';
import type { Part } from './parts.ts';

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
function writeBlock({ role, notes, nodes, part }: Block): readonly RootContent[] {
  const [first, ...rest] = nodes;
  if (notes['version-source'] === 'receipt' && first?.type === 'paragraph') {
    return [{
      ...first,
      children: [...first.children, {
        type: 'html',
        value: '<!-- copy-ok: version Measured versions from the benchmark receipts. -->',
      }],
    }, ...rest];
  }
  switch (role) {
    case 'code':
      return nodes.flatMap((node) => expandCode(node, notes.file));
    case 'callout':
      return [{
        type: 'blockquote',
        children: nodes.flatMap((node) => expandCode(node, notes.file)).filter(isBlock),
      }];
    case 'next':
      return [
        { type: 'paragraph', children: [{ type: 'text', value: 'Related pages:' }] },
        ...nodes,
      ];
    default:
      return [
        ...nodes.flatMap((node) => expandCode(node, notes.file)),
        ...writeDrawing(part),
      ];
  }
}

function writeDrawing(part: Part | undefined): readonly RootContent[] {
  if (!part || !('drawing' in part)) return [];
  if (part.drawing.name === 'themes') {
    return [{
      type: 'paragraph',
      children: [{
        type: 'link',
        url: part.drawing.builder,
        children: [{ type: 'text', value: `All ${part.drawing.count} themes` }],
      }],
    }];
  }
  if (part.drawing.name === 'answers') {
    return part.drawing.answers.flatMap((answer): RootContent[] => [
      {
        type: 'paragraph',
        children: [{ type: 'text', value: `${answer.status} ${answer.label}` }],
      },
      ...writePreparedBlock(answer.response),
    ]);
  }
  return [];
}

function expandCode(node: RootContent, fallbackFile?: string): readonly RootContent[] {
  if (node.type === 'code') return writeCodeNode(node, fallbackFile);
  if (node.type === 'blockquote') {
    return [{
      ...node,
      children: node.children.flatMap((child) => expandCode(child, fallbackFile)).filter(isBlock),
    }];
  }
  if (node.type === 'list') {
    return [{
      ...node,
      children: node.children.map((item) => ({
        ...item,
        children: item.children.flatMap((child) => expandCode(child, fallbackFile)).filter(isBlock),
      })),
    }];
  }
  return [node];
}

function writeCodeNode(node: Code, fallbackFile?: string): readonly RootContent[] {
  const prepared: CodeBlock | undefined = node.data?.block;
  if (!prepared) {
    const file = node.data?.notes?.file ?? fallbackFile;
    return [
      file ? { ...node, lang: node.lang || 'text', meta: `title="${file}"` } : node,
    ];
  }
  return writePreparedBlock(prepared);
}

function writePreparedBlock(prepared: CodeBlock): readonly RootContent[] {
  switch (prepared.type) {
    case 'check':
      return [{
        type: 'paragraph',
        children: [{
          type: 'text',
          value:
            `The compiler checked the code on this page on ${prepared.day} with NetScript ${prepared.version}.`,
        }],
      }];
    case 'files':
      return prepared.files.map((file): Code => ({
        type: 'code',
        lang: file.language || 'text',
        ...(file.name ? { meta: `title="${file.name}"` } : {}),
        value: linesToText(file.lines),
      }));
    case 'changes': {
      const [before, after] = prepared.versions;
      return [
        {
          type: 'paragraph',
          children: [{ type: 'text', value: `Changes from ${before} to ${after}:` }],
        },
        {
          type: 'code',
          lang: 'diff',
          ...(prepared.file.name ? { meta: `title="${prepared.file.name}"` } : {}),
          value: diffLinesToText(prepared.file.lines),
        },
      ];
    }
    case 'cases':
      return prepared.cases.flatMap((entry): RootContent[] => [
        { type: 'paragraph', children: [{ type: 'text', value: entry.label }] },
        {
          type: 'code',
          lang: 'ts',
          ...(prepared.name ? { meta: `title="${prepared.name}"` } : {}),
          value: linesToText(entry.lines),
        },
        ...(entry.error
          ? [{
            type: 'paragraph' as const,
            children: [{
              type: 'text' as const,
              value: entry.error.cause
                ? `${entry.error.message} ${entry.error.cause}`
                : entry.error.message,
            }],
          }]
          : []),
      ]);
  }
}

function linesToText(lines: readonly CodeLine[]): string {
  return lines.map(({ tokens }) => tokens.map(([text]) => text).join('')).join('\n');
}

function diffLinesToText(lines: readonly CodeLine[]): string {
  return lines.map(({ tokens, change }) => {
    const prefix = change === 'added' ? '+' : change === 'removed' ? '-' : '';
    return prefix + tokens.map(([text]) => text).join('');
  }).join('\n');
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
