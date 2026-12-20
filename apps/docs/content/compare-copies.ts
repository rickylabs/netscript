/** Compares the HTML of a page with its Markdown copy. */
import type { Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { frontMatterLength } from './front-matter.ts';
import { textOf, visit } from './page.ts';

/** The parts that a reader of one form must also find in the other. */
interface Parts {
  readonly headings: readonly string[];
  readonly 'code blocks': readonly string[];
  readonly links: readonly string[];
  /** Commands and names inside a text. */
  readonly 'names in code': readonly string[];
}

/** Every difference as a message. `address` is the address of the page with its host. */
export function compareCopy(html: string, copy: string, address: string): readonly string[] {
  const page = readHtml(html, address);
  const markdown = readMarkdown(copy, address);
  return (Object.keys(page) as (keyof Parts)[]).flatMap((kind) => [
    ...missing(page[kind], markdown[kind]).map((text) =>
      `The Markdown copy of ${address} is missing the ${kind} entry: ${text}`
    ),
    ...missing(markdown[kind], page[kind]).map((text) =>
      `${address} is missing the ${kind} entry from its Markdown copy: ${text}`
    ),
  ]);
}

/** The entries of `expected` that `actual` does not have as often. */
function missing(expected: readonly string[], actual: readonly string[]): readonly string[] {
  const left = [...actual];
  return expected.filter((text) => {
    const index = left.indexOf(text);
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  }).map((text) => JSON.stringify(text.length > 120 ? `${text.slice(0, 120)}…` : text));
}

function readMarkdown(copy: string, address: string): Parts {
  const root = fromMarkdown(copy.slice(frontMatterLength(copy)), {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const parts = {
    headings: [] as string[],
    'code blocks': [] as string[],
    links: [] as string[],
    'names in code': [] as string[],
  };
  visit(root.children, (node: Nodes) => {
    if (node.type === 'heading') parts.headings.push(normalize(textOf(node.children)));
    if (node.type === 'code') parts['code blocks'].push(normalizeCode(node.value));
    if (node.type === 'link') parts.links.push(new URL(node.url, address).href);
    if (node.type === 'inlineCode') parts['names in code'].push(normalizeName(node.value));
  });
  return parts;
}

function readHtml(html: string, address: string): Parts {
  // The frame, the list of the sections, type-card templates and replaced pages are not prose.
  const article = (/<article[\s\S]*<\/article>/.exec(html)?.[0] ?? '')
    .replace(/<template\b[\s\S]*?<\/template>/g, '')
    .replace(/<nav class="docs-breadcrumb"[\s\S]*?<\/nav>/g, '')
    .replace(/<section class="docs-replaces"[\s\S]*?<\/section>/g, '')
    .replace(/<div class="docs-article__sections"[\s\S]*?<\/nav>/g, '')
    // A phone shows the files of a tree a second time, by folder.
    .replace(/<div class="docs-folders">[\s\S]*?<\/div>/g, '')
    .replace(
      /<span data-scope="file-tree" data-part="name">([\s\S]*?)<\/span>/g,
      '<code>$1</code>',
    );
  const articleWithoutDrawings = stripElement(article, 'div', 'data-drawing');
  const texts = (source: string, pattern: RegExp, clean = normalize) =>
    [...source.matchAll(pattern)].map(([, text]) => clean(decode(text.replace(/<[^>]*>/g, ''))));
  // Legacy copy buttons hold the code without prompts. Step 4 renders clean lines inside <pre><code>.
  const buttons = [...article.matchAll(/data-clipboard="([^"]*)"/g)]
    .map(([, text]) => normalizeCode(decode(text)));
  const prose = articleWithoutDrawings.replace(
    /<figure[\s\S]*?<\/figure>/g,
    (figure) => figure.includes('ns-code') ? outputOf(figure) : figure,
  );
  const preBlocks = [...prose.matchAll(/<pre[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)]
    .map(([, raw]) => {
      const clean = stripSpan(stripSpan(raw, 'code-block__hidden'), 'code-block__message')
        .replace(/<span class="code-block__sign">\u2212<\/span>/g, '-')
        .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/g, '✅');
      return normalizeCode(decode(clean.replace(/<[^>]*>/g, '')));
    });
  // Single-line home commands render inside `.code-command` instead of `<pre><code>`.
  const commandBlocks = [
    ...prose.matchAll(
      /<div class="code-command">[\s\S]*?<code[^>]*>([\s\S]*?)<\/code>[\s\S]*?<\/div>/g,
    ),
  ].map(([, raw]) => normalizeCode(decode(raw.replace(/<[^>]*>/g, ''))));
  return {
    headings: texts(articleWithoutDrawings, /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g),
    'code blocks': [...buttons, ...preBlocks, ...commandBlocks],
    links: [...articleWithoutDrawings.matchAll(/<a [^>]*?href="([^"]*)"/g)]
      .map(([, url]) => new URL(decode(url), address).href),
    'names in code': texts(
      prose
        .replace(/<pre[\s\S]*?<\/pre>/g, '')
        .replace(/<div class="code-command">[\s\S]*?<\/div>/g, ''),
      /<code[^>]*>([\s\S]*?)<\/code>/g,
    ).map(normalizeName),
  };
}

/** Remove every balanced `<tag ...>` whose opening tag contains `marker`. */
function stripElement(source: string, tag: string, marker: string): string {
  const open = new RegExp(`<${tag}\\b[^>]*${marker}[^>]*>`, 'g');
  const openTag = `<${tag}`;
  const closeTag = `</${tag}>`;
  let out = '';
  let cursor = 0;
  while (true) {
    open.lastIndex = cursor;
    const match = open.exec(source);
    if (!match) return out + source.slice(cursor);
    out += source.slice(cursor, match.index);
    let depth = 0;
    let index = match.index;
    while (index < source.length) {
      if (source.startsWith(openTag, index) && /[\s>]/.test(source[index + openTag.length] ?? '')) {
        depth++;
      } else if (source.startsWith(closeTag, index)) {
        depth--;
        index += closeTag.length;
        if (depth === 0) break;
        continue;
      }
      index++;
    }
    cursor = index;
  }
}

/** Remove every `<span class="...">...</span>` matching `className`, handling nested spans. */
function stripSpan(source: string, className: string): string {
  const openTag = `<span class="${className}"`;
  let out = '';
  let cursor = 0;
  while (true) {
    const start = source.indexOf(openTag, cursor);
    if (start < 0) return out + source.slice(cursor);
    out += source.slice(cursor, start);
    let depth = 0;
    let index = start;
    while (index < source.length) {
      if (source.startsWith('<span', index)) depth++;
      else if (source.startsWith('</span>', index)) {
        depth--;
        index += 7;
        if (depth === 0) break;
        continue;
      }
      index++;
    }
    cursor = index;
  }
}

/** The output of a command, which stands in the box of its code. */
function outputOf(figure: string): string {
  return /<p class="docs-output__label">[\s\S]*/.exec(figure)?.[0] ?? '';
}

function normalize(text: string): string {
  return text.replaceAll('’', "'").replace(/\s+/g, ' ').trim();
}

/** Preserve indentation and literal spacing in code while normalizing line endings. */
function normalizeCode(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

/** The tree of files shows a folder with an icon, and the Markdown has a slash at its end. */
function normalizeName(text: string): string {
  return normalize(text).replace(/(?<=.)\/$/, '');
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

function decode(text: string): string {
  return text.replace(
    /&(#x?)?(\w+);/g,
    (match, number: string | undefined, name: string) =>
      number
        ? String.fromCodePoint(parseInt(name, number === '#x' ? 16 : 10))
        : ENTITIES[name] ?? match,
  );
}
