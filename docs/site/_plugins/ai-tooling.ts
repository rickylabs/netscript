import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { CALLOUT_TYPES, calloutType } from '../../../tools/docs-site/callout-types.ts';
import { Page } from 'lume/core/file.ts';
import { releaseVersion } from '../_data.ts';
import { buildLlmsFull, sectionOf, SECTIONS } from './llms-policy.ts';
import { TREE_SOURCE_ATTRIBUTE } from './file-tree.ts';
import { diagramName } from '../../../tools/docs-site/diagram-figure.ts';
import { ALERT_ATTRIBUTE } from './callout.ts';

/**
 * AI-affordance tooling for the NetScript docs site (SOTA study rec #1).
 *
 * At build time this plugin emits, for every rendered content page:
 *   1. a per-page Markdown twin (`<page>/index.md`) — clean Markdown distilled
 *      from the page's rendered `.ns-prose` body (component tags already
 *      resolved to HTML), so agents can fetch source-quality Markdown instead
 *      of parsing chrome-wrapped HTML;
 *   2. a tiered `/llms.txt` index (llms.txt convention) generated from the live
 *      page graph — an H1 + blurb + an "For AI agents" note + IA-shaped H2
 *      sections listing `[Title](absolute-url): summary` for every real page;
 *   3. an optional `/llms-full.txt` concatenation of every twin (nice-to-have).
 *
 * Mechanism: a single `afterRender` listener. At that point `site.pages` holds
 * the rendered HTML with all Vento components expanded, and the `base_path`
 * processor (which only matches `.html`) has NOT run yet — so body hrefs are
 * still root-relative and are absolutised here against `site.location`. The new
 * `.md`/`.txt` pages are pushed onto `site.pages`; `base_path` skips them (wrong
 * extension), so their output is never mangled.
 *
 * Docs-only: this file lives entirely under `docs/site/`. It adds no runtime or
 * client dependency — the "Copy as Markdown" affordance in `base.vto` is a plain
 * link to the twin.
 */

/** Block-level HTML tags (used to decide inline-vs-block flattening). */
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

const NODE_TEXT = 3;
const NODE_ELEMENT = 1;

export interface AiToolingOptions {
  /** Emit the concatenated `/llms-full.txt` corpus. Default: true. */
  full?: boolean;
}

interface PageInfo {
  url: string;
  title: string;
  summary: string;
  markdown: string;
}

/** Lume plugin: `site.use(aiTooling())`. Register LAST in `_config.ts`. */
export function aiTooling(options: AiToolingOptions = {}) {
  const emitFull = options.full ?? true;

  return (site: Lume.Site) => {
    const origin = site.options.location;
    // Resolve article-relative links and interactive frames before extracting either edition.
    site.addEventListener('afterRender', () => {
      for (const page of site.pages) {
        const article = page.document?.querySelector('article.ns-prose');
        if (!article) continue;
        for (const element of article.querySelectorAll('[href], [src], [data-preview-url]')) {
          for (const name of ['href', 'src', 'data-preview-url']) {
            const raw = element.getAttribute(name);
            if (!raw || raw.startsWith('#')) continue;
            // Browsers can navigate a heading in HTML, but not in a plain Markdown response.
            const href = name === 'href' && !/^(?:[a-z]+:|\/\/)/i.test(raw)
              ? raw.replace(/\/index\.md(?=#)/, '/')
              : raw;
            const resolved = resolveDocsUrl(origin, href, { currentLogicalPage: page.data.url });
            if (resolved !== raw) element.setAttribute(name, resolved);
          }
        }
      }
    });

    site.addEventListener('afterRender', () => {
      const infos: PageInfo[] = [];
      const newPages: Page[] = [];

      for (const page of site.pages) {
        const outputPath = page.outputPath;
        if (!outputPath.endsWith('.html') || page.data.internal === true) continue;

        const doc = page.document;
        if (!doc) continue;
        const article = doc.querySelector('article.ns-prose');
        if (!article) continue;

        const url = page.data.url as string;
        const title = String(page.data.title ?? deriveTitle(article) ?? url);

        let body = articleToMarkdown(article, origin);
        if (!article.querySelector('h1')) {
          body = `# ${title}\n\n${body}`;
        }

        const twinUrl = markdownTwinUrl(url);
        newPages.push(Page.create({ url: twinUrl, content: body }));

        infos.push({
          url,
          title,
          summary: firstParagraph(article),
          markdown: body,
        });
      }

      newPages.push(
        Page.create({ url: '/llms.txt', content: buildLlmsIndex(infos, origin, emitFull) }),
      );
      if (emitFull) {
        newPages.push(
          Page.create({
            url: '/llms-full.txt',
            content: buildLlmsFull(infos, origin, releaseVersion),
          }),
        );
      }

      for (const page of newPages) {
        site.pages.push(page);
      }
    });
  };
}

export default aiTooling;

/* ------------------------------------------------------------------ */
/* URL helpers                                                         */
/* ------------------------------------------------------------------ */

/** The `.md` twin URL for a page URL (mirrors the link in `base.vto`). */
function markdownTwinUrl(url: string): string {
  if (url.endsWith('/')) return `${url}index.md`;
  if (url.endsWith('.html')) return `${url.slice(0, -5)}.md`;
  return `${url}.md`;
}

/** Resolve a root-relative or bare href to an absolute canonical URL. */
function absoluteUrl(href: string, origin: URL): string {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return trimmed;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasScheme && !trimmed.startsWith(origin.origin + '/')) return trimmed;
  try {
    const base = origin.pathname.replace(/\/$/, '');
    const prefixed = base !== '' && (trimmed === base || trimmed.startsWith(base + '/'));
    const path = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
    const url = hasScheme
      ? new URL(trimmed)
      : prefixed
      ? new URL(trimmed, origin.origin)
      : new URL(path, origin);
    // xref/url rendering and an earlier base_path pass may both have prefixed a link.
    // Canonicalization stays idempotent for source, built and absolute same-origin URLs.
    while (base && (url.pathname === base + base || url.pathname.startsWith(base + base + '/'))) {
      url.pathname = url.pathname.slice(base.length);
    }
    return url.href;
  } catch {
    return trimmed;
  }
}

/* ------------------------------------------------------------------ */
/* HTML -> Markdown (rendered `.ns-prose` body)                        */
/* ------------------------------------------------------------------ */

/** Serialize a rendered `.ns-prose` article as its Markdown twin. */
export function articleToMarkdown(article: Element, origin: URL): string {
  return childBlocks(article, origin)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

/**
 * Serialize an element's children as a sequence of Markdown blocks.
 *
 * Consecutive inline nodes form one paragraph. Without this, a block sibling (a `<pre>` in a
 * callout body, a nested list in a list item) would turn each text node and `<code>` around
 * it into a separate paragraph and drop its inline formatting.
 */
function childBlocks(el: Element | ParentNode, origin: URL): string {
  const parts: string[] = [];
  let inline = '';
  const flushInline = () => {
    const text = paragraphMd(inline);
    if (text) parts.push(text);
    inline = '';
  };
  for (const child of Array.from(el.childNodes)) {
    if (isInlineNode(child)) {
      inline += inlineMd(child, origin);
      continue;
    }
    flushInline();
    const block = blockMd(child, origin);
    if (block && block.trim()) parts.push(block.trim());
  }
  flushInline();
  return parts.join('\n\n');
}

/** Text, comments and phrasing elements without block children belong to the current paragraph. */
function isInlineNode(node: ChildNode): boolean {
  if (node.nodeType !== NODE_ELEMENT) return true;
  const el = node as Element;
  return !BLOCK_TAGS.has(el.tagName.toLowerCase()) && !hasBlockChild(el);
}

function hasBlockChild(el: Element): boolean {
  for (const child of Array.from(el.childNodes)) {
    if (
      child.nodeType === NODE_ELEMENT &&
      BLOCK_TAGS.has((child as Element).tagName.toLowerCase())
    ) {
      return true;
    }
  }
  return false;
}

function isDecorative(el: Element): boolean {
  return el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('data-twin-ignore');
}

/** Serialize a single node as a block-level Markdown string. */
function blockMd(node: ChildNode, origin: URL): string {
  if (node.nodeType === NODE_TEXT) return paragraphMd(inlineMd(node, origin));
  if (node.nodeType !== NODE_ELEMENT) return ''; // drops comments

  const el = node as Element;
  if (isDecorative(el)) return '';
  const tag = el.tagName.toLowerCase();

  switch (tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const text = singleLineMd(inlineChildren(el, origin));
      if (!text) return '';
      const id = el.getAttribute('id')?.trim();
      const defaultSlug = text.toLowerCase().trim()
        .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-|-$/g, '');
      const suffix = id && /^[A-Za-z0-9_-]+$/.test(id) && id !== defaultSlug ? ` {#${id}}` : '';
      return `${'#'.repeat(Number(tag[1]))} ${text}${suffix}`;
    }
    case 'p':
      return paragraphMd(inlineChildren(el, origin));
    case 'ul': {
      // A fenced `tree` keeps its authored ASCII; the nested list is presentation only.
      const tree = el.getAttribute(TREE_SOURCE_ATTRIBUTE);
      if (tree !== null) return `\`\`\`text\n${tree}\n\`\`\``;
      return listMd(el, origin, false);
    }
    case 'ol':
      return listMd(el, origin, true);
    case 'pre':
      return codeBlockMd(el);
    case 'aside': {
      // Preserve severity in twins when the visible label is an author's custom title.
      const kind = el.getAttribute('data-variant');
      const label = el.querySelector('.ns-callout__label');
      const body = el.querySelector('.ns-callout__body');
      const content = body
        ? (hasBlockChild(body)
          ? childBlocks(body, origin)
          : paragraphMd(inlineChildren(body, origin))).trim()
        : '';
      // Keep authored titles/body, but normalize legacy aliases to supported GitHub markers.
      const marker = el.getAttribute(ALERT_ATTRIBUTE);
      if (el.classList.contains('ns-callout') && kind && label && body && marker) {
        const title = singleLineMd(inlineChildren(label, origin));
        const canonicalMarker = CALLOUT_TYPES[calloutType(marker)].markdown;
        const head = title && title !== CALLOUT_TYPES[calloutType(kind)].label
          ? `[!${canonicalMarker}]\n**${title}**\n`
          : `[!${canonicalMarker}]`;
        return quoteMd(`${head}\n${content}`);
      }
      if (el.classList.contains('ns-callout') && kind && label && body) {
        return quoteMd(
          `[!${CALLOUT_TYPES[calloutType(kind)].markdown}]\n${
            protectLineStarts(singleLineMd(inlineChildren(label, origin)))
          }\n\n${content}`,
        );
      }
      return quoteMd(childBlocks(el, origin));
    }
    case 'blockquote':
      return quoteMd(childBlocks(el, origin));
    case 'hr':
      return '---';
    case 'table':
      return tableMd(el, origin);
    case 'figure':
      return figureMd(el, origin);
    case 'img':
      return imageMd(el, origin);
    case 'figcaption': {
      const text = singleLineMd(inlineChildren(el, origin));
      return text ? `*${text}*` : '';
    }
    case 'button':
    case 'script':
    case 'style':
    case 'template':
      return '';
    default: {
      if (hasBlockChild(el)) return childBlocks(el, origin);
      return paragraphMd(inlineChildren(el, origin));
    }
  }
}

/* ------------------------------------------------------------------ */
/* Literal text in Markdown                                            */
/* ------------------------------------------------------------------ */

/** A Markdown hard line break. Unlike two trailing spaces, it survives whitespace cleanup. */
const HARD_BREAK = '\\\n';

/**
 * Backslash-escape literal text so a Markdown renderer with raw HTML enabled (the site's own
 * parser, GitHub, agent UIs) shows it as written: `defineFreshApp<State>` must not become an
 * element, nor `*stars*` emphasis. Only characters that could start markup are escaped, so
 * prose stays readable. Markup this serializer generates is never passed through here.
 */
export function escapeMarkdownText(text: string): string {
  return text
    // A backslash that would otherwise escape the next character, or end the text.
    .replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\')
    .replace(/[`*]/g, '\\$&')
    // Raw HTML, comments, declarations and autolinks.
    .replace(/<(?=[A-Za-z/!?])/g, '\\<')
    // Entity and numeric character references.
    .replace(/&(?=#?[0-9A-Za-z]+;)/g, '\\&')
    // Underscores that could delimit emphasis; intraword ones cannot.
    .replace(
      /_/g,
      (underscore: string, offset: number, whole: string) =>
        WORD.test(whole[offset - 1] ?? '') && WORD.test(whole[offset + 1] ?? '')
          ? underscore
          : '\\_',
    )
    // Inline links and images, and strikethrough.
    .replace(/\](?=\()/g, '\\]')
    .replace(/~~/g, '\\~\\~');
}

const WORD = /[0-9A-Za-z]/;

/** Line starts that would open a heading, quote, list, rule, setext underline or definition. */
const BLOCK_START =
  /^(?:#{1,6}(?:\s|$)|>|[-+](?:\s|$)|\d{1,9}[.)](?:\s|$)|=+\s*$|-+\s*$|\[[^\]]*\]:)/;

/** Escape the marker of any line whose literal text would otherwise start a block. */
function protectLineStarts(markdown: string): string {
  return markdown.split('\n').map((line) => {
    const indent = line.length - line.trimStart().length;
    const rest = line.slice(indent);
    if (!BLOCK_START.test(rest)) return line;
    const digits = rest.match(/^\d+/)?.[0] ?? '';
    return `${line.slice(0, indent)}${digits}\\${rest.slice(digits.length)}`;
  }).join('\n');
}

/** One paragraph of inline Markdown: no hard break at either edge, no accidental block start. */
function paragraphMd(inline: string): string {
  const text = inline
    .replace(/\\\n[ \t]*/g, HARD_BREAK)
    .replace(/^(?:\s*\\\n)+/, '')
    .replace(/(?:\\\n\s*)+$/, '')
    .trim();
  return protectLineStarts(text);
}

/** Inline Markdown that must stay on one line: headings, titles, table cells and captions. */
function singleLineMd(inline: string): string {
  return inline.replaceAll(HARD_BREAK, ' ').replace(/\s*\n\s*/g, ' ').trim();
}

/** Serialize an element's children as inline Markdown (no block breaks). */
function inlineChildren(el: Element, origin: URL): string {
  let out = '';
  for (const child of Array.from(el.childNodes)) {
    out += inlineMd(child, origin);
  }
  return out;
}

function inlineMd(node: ChildNode, origin: URL): string {
  if (node.nodeType === NODE_TEXT) return escapeMarkdownText(collapse(node.textContent ?? ''));
  if (node.nodeType !== NODE_ELEMENT) return '';

  const el = node as Element;
  if (isDecorative(el)) return '';
  const tag = el.tagName.toLowerCase();

  switch (tag) {
    case 'code': {
      const code = (el.textContent ?? '').replace(/`/g, '');
      return code ? `\`${code}\`` : '';
    }
    case 'strong':
    case 'b': {
      const text = inlineChildren(el, origin).trim();
      return text ? `**${text}**` : '';
    }
    case 'em':
    case 'i': {
      const text = inlineChildren(el, origin).trim();
      return text ? `*${text}*` : '';
    }
    case 'a': {
      const href = absoluteUrl(el.getAttribute('href') ?? '', origin);
      const text = inlineChildren(el, origin).trim() || href;
      return href ? `[${text}](${href})` : text;
    }
    case 'br':
      return HARD_BREAK;
    case 'img':
      return imageMd(el, origin);
    case 'button':
    case 'script':
    case 'style':
    case 'template':
      return '';
    default:
      return inlineChildren(el, origin);
  }
}

function listMd(el: Element, origin: URL, ordered: boolean): string {
  const items: string[] = [];
  let index = 1;
  for (const li of Array.from(el.children)) {
    if (li.tagName.toLowerCase() !== 'li') continue;
    const marker = ordered ? `${index}. ` : '- ';
    const pad = ' '.repeat(marker.length);
    const content = hasBlockChild(li as Element)
      ? childBlocks(li as Element, origin)
      : paragraphMd(inlineChildren(li as Element, origin));
    const lines = content.split('\n');
    const rendered = lines
      .map((line, i) => (i === 0 ? marker + line : pad + line))
      .join('\n');
    items.push(rendered);
    index++;
  }
  return items.join('\n');
}

function codeBlockMd(pre: Element): string {
  const code = pre.querySelector('code') ?? pre;
  const cls = `${code.getAttribute('class') ?? ''} ${pre.getAttribute('class') ?? ''}`;
  const langMatch = cls.match(/language-([\w-]+)/);
  const lang = langMatch ? langMatch[1] : '';
  const text = (code.textContent ?? '').replace(/\n+$/, '');
  return `\`\`\`${lang}\n${text}\n\`\`\``;
}

function quoteMd(inner: string): string {
  return inner
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

function figureMd(fig: Element, origin: URL): string {
  const img = fig.querySelector('img');
  const caption = fig.querySelector('figcaption');
  const parts: string[] = [];
  if (img) parts.push(imageMd(img, origin));
  if (caption) {
    const text = singleLineMd(inlineChildren(caption, origin));
    if (text) parts.push(`*${text}*`);
  }
  // The source of a diagram says in text what its drawing shows.
  if (img && fig.classList.contains('ns-diagram')) {
    const name = diagramName(img.getAttribute('src') ?? '');
    const source = Deno.readTextFileSync(new URL(`../_diagrams/${name}.mmd`, import.meta.url));
    parts.push(`\`\`\`mermaid\n${source.trim()}\n\`\`\``);
  }
  return parts.join('\n\n');
}

function imageMd(img: Element, origin: URL): string {
  const alt = collapse(img.getAttribute('alt') ?? '').trim();
  const src = absoluteUrl(img.getAttribute('src') ?? '', origin);
  return `![${alt}](${src})`;
}

function tableMd(table: Element, origin: URL): string {
  const caption = table.querySelector('caption');
  const rows = Array.from(table.querySelectorAll('tr'));
  let header: string[] | null = null;
  const body: string[][] = [];

  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll('th, td')).map((cell) =>
      singleLineMd(inlineChildren(cell as Element, origin)).replace(/\|/g, '\\|')
    );
    if (!cells.length) continue;
    if (header === null && row.querySelector('th')) header = cells;
    else body.push(cells);
  }

  if (!header) {
    if (!body.length) return '';
    header = body.shift() as string[];
  }

  const width = header.length;
  const lines: string[] = [];
  if (caption) {
    const text = singleLineMd(inlineChildren(caption, origin));
    if (text) lines.push(`**${text}**`, '');
  }
  lines.push(`| ${header.join(' | ')} |`);
  lines.push(`| ${header.map(() => '---').join(' | ')} |`);
  for (const row of body) {
    const padded = [...row];
    while (padded.length < width) padded.push('');
    lines.push(`| ${padded.slice(0, width).join(' | ')} |`);
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Summaries + titles                                                  */
/* ------------------------------------------------------------------ */

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function deriveTitle(article: Element): string | undefined {
  const h1 = article.querySelector('h1');
  return h1 ? collapse(h1.textContent ?? '').trim() || undefined : undefined;
}

function firstParagraph(article: Element): string {
  const p = article.querySelector('p');
  if (!p) return '';
  const text = collapse(p.textContent ?? '').trim();
  if (text.length <= 200) return text;
  const cut = text.slice(0, 200);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).replace(/[.,;:\s]+$/, '')}…`;
}

/* ------------------------------------------------------------------ */
/* llms.txt                                                            */
/* ------------------------------------------------------------------ */

function buildLlmsIndex(infos: PageInfo[], origin: URL, hasFull: boolean): string {
  const sorted = [...infos].sort((a, b) => a.url.localeCompare(b.url));
  const twinExample = new URL('reference/telemetry/index.md', origin).href;
  const fullNote = hasFull
    ? ` A single concatenated corpus of every page is available at ${
      new URL('llms-full.txt', origin).href
    }.`
    : '';

  const u = (path: string) => new URL(path.replace(/^\//, ''), origin).href;

  const out: string[] = [
    '# NetScript',
    '',
    '> Deno-native, polyglot backend framework: type-safe services and durable workflows in one workspace — observable by default and orchestrated with Aspire, from `netscript init` to a running, type-checked backend.',
    '',
    `**For AI agents:** NetScript is Deno-native and pre-1.0 (${releaseVersion}) — treat every API as unstable. Every documentation page has a clean Markdown twin: append \`index.md\` to any page URL (for example ${twinExample}) to read source-quality Markdown instead of rendered HTML. Prefer the \`.md\` twins when reasoning about the docs. All links below are absolute and canonical.${fullNote}`,
    '',
    '## Task router',
    '',
    `- **If you are building a service-backed UI:** 1. Read the Web layer guide ([Web layer](${
      u('/web-layer/')
    })), then Live Dashboard chapters 4–5 ([Chapter 4](${
      u('/tutorials/live-dashboard/04-definePage-QueryIsland/')
    }), [Chapter 5](${
      u('/tutorials/live-dashboard/05-live-stream/')
    })); 2. inspect the scaffold you generated — its service route and \`components/ui/mod.ts\` — for the shape before writing a component; 3. use \`deno-doc/fresh.txt\` and \`deno-doc/fresh-ui.txt\` last, for symbol lookup. Fresh UI's visual components are copied into your app; do not hand-write a \`Button\`, \`Card\`, \`Badge\`, \`Input\` or \`FormField\`.`,
    `- **If you are building a service + contract:** 1. Read the Services & SDK guide ([Services & SDK](${
      u('/services-sdk/')
    })), then Live Dashboard chapters 2–3 ([Chapter 2](${
      u('/tutorials/live-dashboard/02-contract-to-service/')
    }), [Chapter 3](${
      u('/tutorials/live-dashboard/03-sdk-cache-first-query/')
    })); 2. inspect the scaffold you generated — its contract definition and service handler — for the shape; 3. use \`deno-doc/service.txt\` and \`deno-doc/sdk.txt\` last, for symbol lookup.`,
    `- **If you are building a durable workflow / saga:** 1. Read the Durable workflows guide ([Durable workflows](${
      u('/durable-workflows/')
    })), then Storefront chapter 4 ([Checkout saga](${
      u('/tutorials/storefront/04-checkout-saga/')
    })); 2. inspect the scaffold you generated — its saga definition and step handlers — for the shape; 3. use \`deno-doc/plugin-sagas.txt\` last, for symbol lookup.`,
    `- **If you are building background jobs:** 1. Read the Background processing guide ([Background processing](${
      u('/background-processing/')
    })), then ERP Sync chapter 2 ([Import job](${
      u('/tutorials/erp-sync/02-import-job/')
    })); 2. inspect the scaffold you generated — its worker task definition and runner — for the shape; 3. use \`deno-doc/plugin-workers.txt\` last, for symbol lookup.`,
    `- **If you are building persistence:** 1. Read the Data & persistence guide ([Data & persistence](${
      u('/data-persistence/')
    })), then Workspace chapter 3 ([Workspace data](${
      u('/tutorials/workspace/03-workspace-data/')
    })); 2. inspect the scaffold you generated — its database schema and repository bindings — for the shape; 3. use \`deno-doc/database.txt\` and \`deno-doc/queue.txt\` last, for symbol lookup.`,
    `- **If you are building auth:** 1. Read the Identity & access guide ([Identity & access](${
      u('/identity-access/')
    })), then Workspace chapter 2 ([Auth](${
      u('/tutorials/workspace/02-auth/')
    })); 2. inspect the scaffold you generated — its auth plugin configuration and route guards — for the shape; 3. use \`deno-doc/plugin-auth.txt\` last, for symbol lookup.`,
    `- **If you are building streams:** 1. Read the Durable streams guide ([Durable streams](${
      u('/durable-workflows/streams/')
    })), then AI Chat chapter 2 ([Durable chat route](${
      u('/tutorials/chat/02-durable-chat-route/')
    })); 2. inspect the scaffold you generated — its stream producer and proxy route — for the shape; 3. use \`deno-doc/plugin-streams.txt\` last, for symbol lookup.`,
    `- **If you are building observability:** 1. Read the Observability guide ([Observability](${
      u('/observability/')
    })) and the Observability model essay ([Observability model](${
      u('/explanation/observability/')
    })); 2. inspect the scaffold you generated — its OpenTelemetry exporter and tracer setup — for the shape; 3. use \`deno-doc/telemetry.txt\` and \`deno-doc/logger.txt\` last, for symbol lookup.`,
    '',
  ];

  for (const section of SECTIONS) {
    const entries = sorted.filter((info) => sectionOf(info.url) === section.id);
    if (!entries.length) continue;
    out.push(`## ${section.heading}`, '');
    for (const info of entries) {
      const href = new URL(info.url.replace(/^\//, ''), origin).href;
      const summary = info.summary ? `: ${info.summary}` : '';
      out.push(`- [${info.title}](${href})${summary}`);
    }
    out.push('');
  }

  return `${out.join('\n').trimEnd()}\n`;
}
