import type { Heading, Nodes, Root, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { type FrontMatter, frontMatterLength, readFrontMatter } from './front-matter.ts';
import type { CodeBlock, TypeData } from './code/model.ts';
import type { Part } from './parts.ts';
import type { Problems } from './problems.ts';
import type { Role } from './roles.ts';

/** The nodes between two `role` comments. The layout places a block by its role. */
export interface Block {
  readonly preview?: string;
  readonly role: Role;
  /** Line of the role in the file, so that an error names it. */
  readonly line: number;
  /** The notes of the block, such as `file` and `focus` of a code block. */
  readonly notes: Readonly<Record<string, string>>;
  readonly nodes: readonly RootContent[];
  /** What the nodes say, for a role with a fixed form such as `recovery`. */
  readonly part?: Part;
}

/** A page of the documentation. A pass returns a page with more or other values. */
export interface Page {
  /** Address of the page without slashes at its ends, such as `guides/ui/change-the-theme`. */
  readonly key: string;
  /** Trusted HTML produced by the theme builder at build time. */
  readonly builder?: string;
  /** Path of the Markdown file in the repository. */
  readonly file: string;
  readonly frontMatter: FrontMatter;
  readonly blocks: readonly Block[];
  /** Addresses of the current pages that this page replaces. */
  readonly replaces: readonly string[];
  /** Types and definitions that the browser loads when the reader opens one. */
  readonly types?: TypeData;
}

declare module 'mdast' {
  interface CodeData {
    /** The notes above the block, such as `file` and `focus`. */
    notes?: Readonly<Record<string, string>>;
    /** The block that the page shows. `content/code/pass.ts` adds it. */
    block?: CodeBlock;
  }
}

/** The nodes that `components/markdown.tsx` renders. */
const SUPPORTED_NODES = new Set([
  'blockquote',
  'break',
  'code',
  'delete',
  'emphasis',
  'heading',
  'inlineCode',
  'link',
  'list',
  'listItem',
  'paragraph',
  'strong',
  'table',
  'tableCell',
  'tableRow',
  'text',
  'thematicBreak',
]);

/** Parse the Markdown body of a file (preserving source line numbers) and assign heading IDs. */
export function parseBody(source: string): Root {
  const normalized = source.replaceAll('\r\n', '\n');
  // Blank lines in place of the front matter keep the line numbers of the Markdown.
  const end = frontMatterLength(normalized);
  const body = normalized.slice(0, end).replace(/[^\n]/g, '') + normalized.slice(end);
  const root = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  nameHeadings(root);
  return root;
}

/** Parse a page whose tokens are already replaced. */
export function parsePage(
  source: string,
  key: string,
  file: string,
  problems: Problems,
): Page | undefined {
  const frontMatter = readFrontMatter(source, file, problems);
  if (!frontMatter) return undefined;
  const root = parseBody(source);
  return { key, file, frontMatter, blocks: readBlocks(root, file, problems), replaces: [] };
}

/** Call `visitor` for every node below `nodes`, parents first. */
export function visit(nodes: readonly Nodes[], visitor: (node: Nodes) => void): void {
  for (const node of nodes) {
    visitor(node);
    if ('children' in node) visit(node.children, visitor);
  }
}

/** The text of the nodes without their format. */
export function textOf(nodes: readonly Nodes[]): string {
  let text = '';
  visit(nodes, (node) => {
    if (node.type === 'text' || node.type === 'inlineCode') text += node.value;
  });
  return text;
}

/** Line of a node in its file. */
export function lineOf(node: Nodes): number {
  return node.position?.start.line ?? 1;
}

/** The anchor of a heading. */
export function headingId(heading: Heading): string | undefined {
  return (heading.data as { id?: string } | undefined)?.id;
}

function readBlocks(root: Root, file: string, problems: Problems): Block[] {
  const blocks: {
    role: Role;
    line: number;
    notes: Record<string, string>;
    nodes: RootContent[];
  }[] = [];
  // The notes above a code block belong to this block, so one role can have several files.
  let codeNotes: Record<string, string> = {};
  for (const node of root.children) {
    if (node.type === 'html') {
      const comment = /^<!--\s*([\s\S]*?)\s*-->$/.exec(node.value)?.[1];
      if (comment === undefined) {
        const html = node.value.split('\n')[0];
        problems.add(
          file,
          lineOf(node),
          `The site does not render the HTML ${html}. Use Markdown.`,
        );
        continue;
      }
      const notes = readNotes(comment);
      if (notes.role) {
        // `roles.ts` compares each name with the roles of the page type.
        blocks.push({ role: notes.role as Role, line: lineOf(node), notes: {}, nodes: [] });
      } else Object.assign(blocks.at(-1)?.notes ?? {}, notes);
      codeNotes = notes.role ? {} : { ...codeNotes, ...notes };
      continue;
    }
    if (node.type === 'code') node.data = { ...node.data, notes: codeNotes };
    codeNotes = {};
    visit([node], (inner) => {
      if (!SUPPORTED_NODES.has(inner.type)) {
        problems.add(
          file,
          lineOf(inner),
          `The site does not render the Markdown element "${inner.type}". Remove it, or add it to ` +
            'SUPPORTED_NODES in apps/docs/content/page.ts and to apps/docs/components/markdown.tsx.',
        );
      }
    });
    if (blocks.length === 0) {
      blocks.push({ role: 'body', line: lineOf(node), notes: {}, nodes: [] });
    }
    blocks.at(-1)!.nodes.push(node);
  }
  return blocks;
}

/** Read `name: value | name: value` from a comment. */
function readNotes(comment: string): Record<string, string> {
  return Object.fromEntries(
    comment.split(' | ').map((part) => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    }),
  );
}

/** Give every heading an anchor that is unique on its page. */
export function nameHeadings(root: Root): void {
  const used = new Map<string, number>();
  visit(root.children, (node) => {
    if (node.type !== 'heading') return;
    const name = textOf(node.children).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim()
      .replace(/\s+/g, '-');
    const count = used.get(name) ?? 0;
    used.set(name, count + 1);
    node.data = { ...node.data, id: count ? `${name}-${count}` : name } as Heading['data'];
  });
}
