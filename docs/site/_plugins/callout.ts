import {
  CALLOUT_ICONS,
  CALLOUT_TYPES,
  calloutType,
} from '../../../tools/docs-site/callout-types.ts';
import { escapeHtml } from './escape-html.ts';

/**
 * The docs site's callout markup, shared by `comp.callout` (through the `calloutHtml` filter)
 * and by Markdown alerts, so both always render the same bytes for the same inputs.
 *
 * This module imports only relative paths, so root test discovery can load it.
 */

/** Attribute holding the authored Markdown alert marker, such as `NOTE` or `DANGER`. */
export const ALERT_ATTRIBUTE = 'data-alert';

const ICON_ATTRIBUTES = 'width="18" height="18" viewBox="0 0 24 24" fill="none" ' +
  'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ' +
  'aria-hidden="true"';

/** Turn backtick spans into inline code; other author HTML passes through, as before. */
export function inlineCode(value: string): string {
  return value.replace(
    /<code\b[^>]*>[\s\S]*?<\/code>|`([^`]+)`/g,
    (original, text?: string) =>
      text === undefined ? original : '<code>' + escapeHtml(text) + '</code>',
  );
}

/**
 * Formatting tags an author may write in a component string. Names match case-sensitively, so a
 * type parameter such as `<S>` or `<B>` is never read as a tag. Each needs its closing tag.
 */
const PAIRED_TAGS = new Set([
  'a',
  'abbr',
  'code',
  'em',
  'kbd',
  'mark',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
]);

/** The one void tag: `<br>`, `<br/>` or `<br />`, always without attributes. */
const VOID_TAG = 'br';

/**
 * One start or end tag at the current position. Attribute values may be quoted, and a quoted
 * value may contain `<` or `>`.
 */
const TAG =
  /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[^\s"'<>/=`]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*(\/?)>/y;

/** A rendered fragment, or a paired tag whose partner has not been found yet. */
type InlinePiece =
  | { readonly kind: 'html'; readonly html: string }
  | {
    readonly kind: 'open' | 'close';
    readonly name: string;
    readonly source: string;
    matched: boolean;
  };

/** Literal text: show `<` and `>` as written, keeping entities the author wrote. */
function textHtml(text: string): string {
  return text.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Split an author string into text, backtick code spans, raw `<code>` spans and tags. */
function scanInline(value: string, insideCode: boolean): InlinePiece[] {
  const pieces: InlinePiece[] = [];
  let text = '';
  const flushText = () => {
    if (text) pieces.push({ kind: 'html', html: textHtml(text) });
    text = '';
  };
  let index = 0;
  while (index < value.length) {
    if (value[index] === '`' && !insideCode) {
      const end = value.indexOf('`', index + 1);
      if (end > index + 1) {
        flushText();
        pieces.push({
          kind: 'html',
          html: `<code>${escapeHtml(value.slice(index + 1, end))}</code>`,
        });
        index = end + 1;
        continue;
      }
    }
    TAG.lastIndex = index;
    const tag = value[index] === '<' ? TAG.exec(value) : null;
    if (!tag) {
      text += value[index++];
      continue;
    }
    const [source, slash, name, attributes, selfClosing] = tag;
    const end = index + source.length;
    if (name === 'code' && !insideCode && !slash && !selfClosing) {
      // Raw code keeps its backticks literal; its own tags pair inside the span.
      const close = value.indexOf('</code>', end);
      if (close >= 0) {
        flushText();
        const inner = renderInline(scanInline(value.slice(end, close), true));
        pieces.push({ kind: 'html', html: `${source}${inner}</code>` });
        index = close + '</code>'.length;
        continue;
      }
    } else if (name === VOID_TAG && !slash && !attributes) {
      flushText();
      pieces.push({ kind: 'html', html: source });
      index = end;
      continue;
    } else if (PAIRED_TAGS.has(name) && name !== 'code' && !selfClosing) {
      flushText();
      pieces.push({ kind: slash ? 'close' : 'open', name, source, matched: false });
      index = end;
      continue;
    }
    // Anything else that looks like a tag is literal text, attributes included.
    text += source;
    index = end;
  }
  flushText();
  return pieces;
}

/** Pair nested start and end tags; any tag left without its partner renders as text. */
function renderInline(pieces: InlinePiece[]): string {
  const open: InlinePiece[] = [];
  for (const piece of pieces) {
    if (piece.kind === 'open') open.push(piece);
    if (piece.kind !== 'close') continue;
    const last = open.at(-1);
    if (last?.kind === 'open' && last.name === piece.name) {
      last.matched = piece.matched = true;
      open.pop();
    }
  }
  return pieces.map((piece) =>
    piece.kind === 'html' ? piece.html : piece.matched ? piece.source : escapeHtml(piece.source)
  ).join('');
}

/**
 * Render an author string from a component argument (the `ic` filter, callout titles).
 *
 * - Backtick spans become inline code.
 * - A formatting tag (`a`, `code`, `strong`, `em`, …) is markup only when its closing tag follows
 *   in the same string, properly nested. Raw `<code>…</code>` keeps backticks inside literal.
 * - `<br>`, `<br/>` and `<br />` are always line breaks; with attributes they are text.
 * - Everything else renders as written: a type parameter (`defineFreshApp<State>`), a placeholder
 *   (`--ns-<intent>-subtle`), an unpaired tag such as `Array<code>`, or a tag name outside the
 *   list. Entities the author wrote (`&lt;`) still decode.
 */
export function inlineText(value: string): string {
  return renderInline(scanInline(value, false));
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/**
 * Opening markup, up to and including the body's opening tag.
 *
 * `labelHtml` replaces the type's visible label. `alert` records the authored Markdown alert
 * marker so the page's Markdown twin can write the alert back as authored. Unknown types throw.
 */
export function calloutOpenHtml(type: unknown, labelHtml?: string, alert?: string): string {
  const kind = calloutType(type);
  const definition = CALLOUT_TYPES[kind];
  const marker = alert ? ` ${ALERT_ATTRIBUTE}="${escapeAttribute(alert)}"` : '';
  return `<aside class="ns-callout" data-variant="${kind}" data-tone="${definition.tone}" ` +
    `role="note" aria-label="${definition.label}"${marker}>\n` +
    '  <div class="ns-callout__head"><span class="ns-callout__icon" aria-hidden="true">' +
    `<svg data-icon="${definition.icon}" ${ICON_ATTRIBUTES}>${CALLOUT_ICONS[definition.icon]}` +
    '</svg></span>' +
    `<span class="ns-callout__label">${labelHtml || definition.label}</span></div>\n` +
    '  <div class="ns-callout__body">';
}

/** Closing markup after the body. */
export const CALLOUT_CLOSE_HTML = '</div>\n</aside>';

/**
 * The whole callout: the `calloutHtml` filter behind `comp.callout`.
 * A `title` replaces the label and renders like other component strings (see `inlineText`).
 * The body is already-rendered HTML, so only its backtick spans change.
 */
export function renderCallout(
  content: unknown,
  type?: unknown,
  title?: unknown,
  alert?: unknown,
): string {
  const label = title ? inlineText(String(title)) : undefined;
  return calloutOpenHtml(type, label, alert ? String(alert) : undefined) +
    inlineCode(String(content ?? '')) + CALLOUT_CLOSE_HTML;
}
