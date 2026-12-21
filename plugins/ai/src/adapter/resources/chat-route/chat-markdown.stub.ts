/**
 * Type-checked source stub for the app-owned chat Markdown renderer component.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/**
 * Self-contained, XSS-safe Preact Markdown renderer emitted with the AI chat starter.
 *
 * Renders headings, fenced code blocks, lists, paragraphs, and inline code/emphasis using pure
 * Preact elements with no `dangerouslySetInnerHTML` and no extra npm dependencies beyond `preact`.
 * Applications that want rich GFM tables, KaTeX math, and syntax highlighting can install the
 * copy-based `markdown` Fresh UI registry item (`netscript ui add markdown`) and swap the import
 * inside `ChatIsland.tsx`.
 */
export const chatMarkdownStub: StubSource<never> = defineStub({
  source: `/**
 * App-owned Markdown renderer for AI chat replies.
 *
 * Renders headings, fenced code blocks, lists, paragraphs, and inline formatting as pure Preact
 * elements without \`dangerouslySetInnerHTML\`. Swap this component for \`netscript ui add markdown\`
 * if you want GFM tables, KaTeX math, and syntax highlighting.
 */

import type { ComponentChildren, JSX } from 'preact';

/** Props accepted by {@link ChatMarkdown}. */
export interface ChatMarkdownProps {
  /** Raw Markdown source text to render. */
  readonly children: string;
}

type MarkdownBlock =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly text: string }
  | { readonly kind: 'code'; readonly language: string; readonly code: string }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: 'paragraph'; readonly text: string };

const INLINE_TOKEN_PATTERN = /(\`[^\`]+\`|\\*\\*[^*]+\\*\\*|\\*[^*]+\\*)/g;

function renderInline(text: string): ComponentChildren[] {
  const parts = text.split(INLINE_TOKEN_PATTERN);
  return parts.map((part, index) => {
    if (part.startsWith('\`') && part.endsWith('\`') && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

function matchFenceStart(line: string): { marker: string; language: string } | null {
  const match = /^ {0,3}(\`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  return { marker: match[1], language: match[2].trim().split(/\\s+/)[0] ?? '' };
}

function isFenceEnd(line: string, marker: string): boolean {
  const closing = /^ {0,3}(\`+|~+)\\s*$/.exec(line);
  return Boolean(closing && closing[1].startsWith(marker));
}

function matchHeading(
  line: string,
): { readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly text: string } | null {
  const match = /^(#{1,6})\\s+(.*)$/.exec(line);
  if (!match) return null;
  const text = match[2].trim();
  if (text.length === 0) return null;
  return {
    level: match[1].length as 1 | 2 | 3 | 4 | 5 | 6,
    text,
  };
}

function isUnorderedListItem(line: string): boolean {
  return /^[-*+]\\s+/.test(line);
}

function isOrderedListItem(line: string): boolean {
  return /^\\d+\\.\\s+/.test(line);
}

function isBlockStarter(line: string): boolean {
  return (
    matchFenceStart(line) !== null ||
    matchHeading(line) !== null ||
    isUnorderedListItem(line) ||
    isOrderedListItem(line)
  );
}

function parseBlocks(source: string): readonly MarkdownBlock[] {
  const lines = source.replace(/\\r\\n?/g, '\\n').split('\\n');
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const startIndex = index;
    const line = lines[index];
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }

    const fence = matchFenceStart(line);
    if (fence !== null) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !isFenceEnd(lines[index], fence.marker)) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ kind: 'code', language: fence.language, code: codeLines.join('\\n') });
      continue;
    }

    const heading = matchHeading(line);
    if (heading !== null) {
      blocks.push({ kind: 'heading', level: heading.level, text: heading.text });
      index += 1;
      continue;
    }

    if (isUnorderedListItem(line)) {
      const items: string[] = [];
      while (index < lines.length && isUnorderedListItem(lines[index])) {
        items.push(lines[index].replace(/^[-*+]\\s+/, '').trim());
        index += 1;
      }
      blocks.push({ kind: 'list', ordered: false, items });
      continue;
    }

    if (isOrderedListItem(line)) {
      const items: string[] = [];
      while (index < lines.length && isOrderedListItem(lines[index])) {
        items.push(lines[index].replace(/^\\d+\\.\\s+/, '').trim());
        index += 1;
      }
      blocks.push({ kind: 'list', ordered: true, items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim().length > 0 &&
      (index === startIndex || !isBlockStarter(lines[index]))
    ) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    // Guarantee progress on every outer iteration so no malformed line can loop.
    if (index === startIndex) {
      index += 1;
    }
    if (paragraphLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paragraphLines.join(' ') });
    }
  }

  return blocks;
}

function renderHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  children: ComponentChildren,
  key: number,
): JSX.Element {
  switch (level) {
    case 1:
      return <h1 key={key}>{children}</h1>;
    case 2:
      return <h2 key={key}>{children}</h2>;
    case 3:
      return <h3 key={key}>{children}</h3>;
    case 4:
      return <h4 key={key}>{children}</h4>;
    case 5:
      return <h5 key={key}>{children}</h5>;
    case 6:
      return <h6 key={key}>{children}</h6>;
  }
}

/** Render assistant chat text with safe Markdown block and inline formatting. */
export function ChatMarkdown({ children }: ChatMarkdownProps): JSX.Element {
  const blocks = parseBlocks(children);
  return (
    <div class='ai-markdown'>
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          return renderHeading(block.level, renderInline(block.text), index);
        }
        if (block.kind === 'code') {
          return (
            <pre key={index} data-language={block.language || undefined}>
              <code>{block.code}</code>
            </pre>
          );
        }
        if (block.kind === 'list') {
          const items = block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item)}</li>
          ));
          return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
        }
        return <p key={index}>{renderInline(block.text)}</p>;
      })}
    </div>
  );
}
`,
  tokens: [],
});
