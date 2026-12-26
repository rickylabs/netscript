/**
 * What a reader sees of a Markdown, Vento or HTML file, at the original positions.
 *
 * Code, markup, addresses and template expressions are blank. The texts that a Vento component
 * shows (`{{ comp.cardsGrid({ title: "…" }) }}`) stay. `copy-policy.ts` applies the rules to the
 * result. This module is pure.
 */

/** The properties of a Vento component that a reader sees. `code`, `href` and `type` are not. */
export const VISIBLE_FIELDS: ReadonlySet<string> = new Set([
  'alt',
  'body',
  'caption',
  'columns',
  'comment',
  'desc',
  'description',
  'eyebrow',
  'label',
  'lead',
  'linkLabel',
  'rows',
  'subhead',
  'summary',
  'tagline',
  'text',
  'title',
]);

/** Fields and front matter values that name something, like a heading does. */
export const TITLE_FIELDS: ReadonlySet<string> = new Set(['title']);
/** Short lines that stand where a title stands, so a teaser in them reads like a heading. */
export const LEAD_FIELDS: ReadonlySet<string> = new Set([
  'caption',
  'eyebrow',
  'label',
  'lead',
  'subhead',
  'tagline',
]);
/** Fields that open a page or a section. */
const OPENING_FIELDS: ReadonlySet<string> = new Set(['lead', 'subhead', 'summary']);

/** Inline code and printed values: blank for a rule about words, one word for a rule about shape. */
const VALUE = '\uE000';
/** The edge of a component text or of a block element. Two texts never join across it. */
const EDGE = '\uE001';

/** Everything that is not a line break becomes a space, so that positions stay correct. */
const blank = (text: string) => text.replace(/[^\n]/g, ' ');
const value = (text: string) => text.replace(/[^\n]/g, VALUE);
const mask = (text: string, pattern: RegExp) => text.replace(pattern, blank);

/** One text with a name: a field of a component, or a value of the front matter. */
interface Field {
  readonly key: string;
  readonly from: number;
  readonly to: number;
}

/** The text with the two markers, and the named texts in it. */
interface Reading {
  readonly marked: string;
  readonly fields: readonly Field[];
  /** Where the front matter ends. */
  readonly body: number;
}

/** An opening fence, also inside a quotation or a list item. Backticks may not follow backticks. */
const FENCE = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*(\x60{3,}(?=[^\x60]*$)|~{3,})/;
const FENCE_END = /^[ \t>]*(\x60{3,}|~{3,})[ \t]*$/;

/** Blank the fenced code blocks. A fence without an end runs to the end of the file. */
function maskFences(text: string): string {
  let fence = '';
  return text.split('\n').map((line) => {
    if (!fence) {
      fence = FENCE.exec(line)?.[1] ?? '';
      return fence ? blank(line) : line;
    }
    if (FENCE_END.exec(line)?.[1].startsWith(fence)) fence = '';
    return blank(line);
  }).join('\n');
}

/** No component call is longer. A template that never closes stops the scan here. */
const TEMPLATE_LIMIT = 100_000;

/** The end of a string literal that starts at `from`, or -1. `holes` receives each `${…}`. */
function stringEnd(text: string, from: number, holes: [number, number][] = []): number {
  const quote = text[from];
  for (let i = from + 1; i < text.length && i - from < TEMPLATE_LIMIT; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i + 1;
    else if (quote !== '`') {
      if (text[i] === '\n') return -1;
    } else if (text[i] === '$' && text[i + 1] === '{') {
      const start = i;
      for (let depth = 0; i < text.length && i - from < TEMPLATE_LIMIT; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}' && --depth === 0) break;
        else if (/["'\x60]/.test(text[i])) {
          i = stringEnd(text, i) - 1;
          if (i < 0) return -1;
        }
      }
      if (i - from >= TEMPLATE_LIMIT) return -1;
      holes.push([start, i + 1]);
    }
  }
  return -1;
}

/**
 * Read one template expression that starts at `from` with `{{`: where it ends, and the string
 * literals that belong to a visible property. Returns `undefined` when it is not well formed.
 */
function readTemplate(
  text: string,
  from: number,
): { end: number; fields: (Field & { holes: [number, number][] })[] } | undefined {
  const fields: (Field & { holes: [number, number][] })[] = [];
  /** One entry per open bracket: is it an object, and which property holds it. */
  const open: { object: boolean; owner: string }[] = [];
  let key = '', atKey = false;
  const limit = Math.min(text.length, from + TEMPLATE_LIMIT);
  for (let i = from + 2; i < limit; i++) {
    const c = text[i];
    if (!open.length && c === '}' && text[i + 1] === '}') return { end: i + 2, fields };
    if (c === '"' || c === "'" || c === '`') {
      const holes: [number, number][] = [], end = stringEnd(text, i, holes);
      if (end < 0) return;
      const colon = /[ \t\n]*:/y;
      colon.lastIndex = end;
      if (atKey && colon.test(text)) {
        key = text.slice(i + 1, end - 1);
        i = colon.lastIndex - 1;
      } else {
        if (VISIBLE_FIELDS.has(key)) fields.push({ key, from: i + 1, to: end - 1, holes });
        i = end - 1;
      }
      atKey = false;
    } else if (/[\p{L}_$]/u.test(c)) {
      const word = /[\p{L}\p{N}_$]+/uy, colon = /[ \t\n]*:/y;
      word.lastIndex = i;
      const name = word.exec(text)?.[0] ?? c;
      colon.lastIndex = i + name.length;
      if (atKey && colon.test(text)) key = name;
      i += name.length - 1;
      atKey = false;
    } else if (c === '{' || c === '[' || c === '(') {
      // The texts of `columns: ["Kind", "Name"]` belong to `columns`, those of a call to no one.
      open.push({ object: c === '{', owner: c === '[' ? key : '' });
      if (c !== '[') key = '';
      atKey = c === '{';
    } else if (c === '}' || c === ']' || c === ')') {
      if (!open.pop()) return;
      key = '';
    } else if (c === ',') {
      const inside = open.at(-1);
      key = inside?.owner ?? '';
      atKey = inside?.object ?? false;
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1;
      if (!i) return;
    } else if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      i = nl < 0 ? limit : nl;
    }
  }
  return undefined;
}

/**
 * Blank inline code, comments, template expressions and the elements that hold code.
 *
 * One pass from left to right: the span that opens first wins, so `<pre>` in inline code does not
 * open an element. A regular expression per kind would get that wrong, and would read to the end of
 * the file again for every span that has no end.
 */
function maskSpans(text: string, fields: Field[] = [], offset = 0): string {
  const opener = /<(script|style|pre|code|svg)\b|<!--|\{\{|\x60+/gi, unclosed = new Set<string>();
  let out = '', at = 0, paragraphEnd = -1;
  for (let m = opener.exec(text); m; m = opener.exec(text)) {
    const from = m.index + m[0].length;
    let end = -1, shown: string | undefined;
    if (m[0][0] === '`') {
      // Inline code ends at a run of the same length, in the same paragraph.
      if (paragraphEnd < from) {
        const gap = /\n[ \t]*\n/g;
        gap.lastIndex = from;
        paragraphEnd = gap.exec(text)?.index ?? text.length;
      }
      const run = /\x60+/g;
      run.lastIndex = from;
      for (let c = run.exec(text); c && c.index < paragraphEnd; c = run.exec(text)) {
        if (c[0].length === m[0].length) {
          end = run.lastIndex;
          break;
        }
      }
      if (end > 0) shown = value(text.slice(m.index, end));
    } else {
      const close = m[1] ? `</${m[1]}>` : m[0] !== '{{' ? '-->' : text[from] === '#' ? '#}}' : '}}';
      const found = unclosed.has(close) ? -1 : text.indexOf(close, from);
      if (found < 0) unclosed.add(close);
      else end = found + close.length;
      if (end > 0 && close === '}}') {
        const template = readTemplate(text, m.index);
        end = template?.end ?? end;
        shown = maskTemplate(text.slice(m.index, end), m.index, template?.fields ?? []);
        for (const { key, from, to } of template?.fields ?? []) {
          fields.push({ key, from: from + offset, to: to + offset });
        }
      } else if (end > 0 && m[1]?.toLowerCase() === 'code') {
        shown = value(text.slice(m.index, end));
      }
    }
    if (end < 0) continue;
    out += text.slice(at, m.index) + (shown ?? blank(text.slice(m.index, end)));
    at = opener.lastIndex = end;
  }
  return out + text.slice(at);
}

/** Blank an expression, except its visible texts. `{{version}}` prints one word. */
function maskTemplate(
  source: string,
  at: number,
  fields: readonly (Field & { holes: [number, number][] })[],
): string {
  if (/^\{\{\s*[\w.]+\s*\}\}$/.test(source)) return value(source);
  let out = '', last = 0;
  for (const field of fields) {
    const from = field.from - at, to = field.to - at;
    let text = source.slice(from, to);
    for (const [a, b] of field.holes) {
      text = text.slice(0, a - field.from) + value(text.slice(a - field.from, b - field.from)) +
        text.slice(b - field.from);
    }
    // `\"` and `\n` are two characters in the file. A reader sees a quotation mark or a break.
    text = text.replace(/\\([^\n])/g, (_, c: string) => /["'\x60\\]/.test(c) ? ` ${c}` : '  ');
    // `comp.xref({ text })` prints a link in the middle of a sentence. The others stand alone.
    const edge = field.key === 'text' ? ' ' : EDGE;
    out += blank(source.slice(last, from - 1)) + edge + maskSpans(text) + edge;
    last = to + 1;
  }
  return out + blank(source.slice(last));
}

const BLOCK_TAG =
  /^<\/?(?:address|article|aside|blockquote|br|button|caption|d[dlt]|details|div|fieldset|fig(?:caption|ure)|footer|form|h[1-6]|header|hr|img|input|label|li|main|nav|ol|option|p|section|select|source|summary|t(?:able|body|d|foot|h|head|r)|title|ul|video)\b/i;

/** Blank a tag, except the attributes that a reader sees or hears. */
const maskTag = (tag: string) => {
  let out = '', at = 0;
  for (const m of tag.matchAll(/\s(?:alt|title|placeholder|aria-label)=(["'])([^"']*)\1/gi)) {
    const to = m.index + m[0].length - 1, from = to - m[2].length;
    out += blank(tag.slice(at, from - 1)) + EDGE + m[2] + EDGE;
    at = to + 1;
  }
  out += blank(tag.slice(at));
  return BLOCK_TAG.test(tag) ? EDGE + out.slice(1) : out;
};

/**
 * Blank the front matter, except the values that a reader sees: title, description, tagline,
 * summary, task, and when. Typed data fields such as `since` stay masked.
 */
function maskFrontMatter(text: string, fields: Field[] = []): string {
  let at = 0;
  return text.replace(
    /^---\n[\s\S]*?\n---(?=\n|$)/,
    (block) => {
      let keepIndented = false;
      return block.split('\n').map((line) => {
        const from = at;
        at += line.length + 1;
        const key = /^(title|description|tagline|summary|task|when):/.exec(line)?.[1];
        if (key) {
          keepIndented = true;
          // Without the quotation marks, and without the `>-` that opens a longer text.
          const [, open, text] = /^([ \t]*(?:[>|][+-]?|["']?))(.*?)["']?[ \t]*$/.exec(
            line.slice(key.length + 1),
          )!;
          const start = from + key.length + 1 + open.length;
          fields.push({ key, from: start, to: start + text.length });
          return line.replace(/^\w+:/, (name) => blank(name.slice(1)) + EDGE);
        }
        if (keepIndented && /^[ \t]+\S/.test(line)) {
          fields.push({ ...fields.pop()!, to: from + line.length });
          return line;
        }
        keepIndented = false;
        return blank(line);
      }).join('\n');
    },
  );
}

/** Read a source that has `\n` as its line break. */
export function read(source: string): Reading {
  const fields: Field[] = [];
  let text = maskFrontMatter(source, fields);
  text = maskSpans(maskFences(text), fields);
  text = mask(text, /^[ \t]*\[[^\]\n]+\]:[^\n]*$/gm);
  // The address of a heading: `## Queues {#queues}`.
  text = text.replace(
    /^(#{1,6}[ \t][^\n]*?)(\{#[\w-]+\}[ \t]*)$/gm,
    (_, title: string, id: string) => title + blank(id),
  );
  text = mask(text, /(?<=\])\([^()\n]*(?:\([^()\n]*\)[^()\n]*)?\)/g);
  text = text.replace(/<\/?[a-z][^<>\uE001]*>/gi, maskTag);
  text = mask(text, /\bhttps?:\/\/[^\s)>\]]+/g);
  return {
    marked: text,
    fields,
    body: /^---\n[\s\S]*?\n---(?=\n|$)/.exec(source)?.[0].length ?? 0,
  };
}

/** The words that a reader sees. The markers of `read` are blank. */
export const plain = (marked: string): string => marked.replace(/[\uE000\uE001]/g, ' ');

/** The same words, with an `x` for each character of code, so that a sentence keeps its shape. */
const shaped = (marked: string): string => marked.replaceAll(VALUE, 'x').replaceAll(EDGE, ' ');

/** The words that a reader sees, at their original positions. */
export function readableText(source: string): string {
  return plain(read(source.replace(/\r\n/g, '\n')).marked);
}

/**
 * The source with comments and template expressions blank. Code stays, because a reader copies it.
 * Of the front matter and of a component, only the values that a reader sees stay.
 */
export function copiedText(
  source: string,
  reading: Reading = read(source.replace(/\r\n/g, '\n')),
): string {
  const text = maskFrontMatter(source.replace(/\r\n/g, '\n')).replaceAll(EDGE, ' ');
  const masked = mask(mask(text, /<!--[\s\S]*?-->/g), /\{\{[\s\S]*?\}\}/g);
  let out = '', at = 0;
  for (const { from, to } of reading.fields) {
    if (from < reading.body) continue;
    out += masked.slice(at, from) + plain(reading.marked.slice(from, to));
    at = to;
  }
  return out + masked.slice(at);
}

/** One text that stands on its own, with its position. */
export interface Passage {
  readonly at: number;
  readonly text: string;
}

export interface Heading extends Passage {
  /** 1 to 6. The title of the front matter is 1, the title of a component has no level. */
  readonly level?: number;
}

/** The part of a slice without the space around it, or `undefined`. */
function passage(marked: string, from: number, to: number): Passage | undefined {
  const raw = shaped(marked.slice(from, to)), text = raw.trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return;
  return { at: from + raw.length - raw.trimStart().length, text };
}

/** Markdown headings, the text of `<h1>` to `<h6>`, and the titles of the page and components. */
export function headings(source: string, { marked, fields, body }: Reading): Heading[] {
  const found: Heading[] = [];
  const add = (from: number, to: number, level?: number) => {
    const one = passage(marked, from, to);
    if (one) found.push({ ...one, level });
  };
  for (const m of marked.matchAll(/^(#{1,6})[ \t]([^\n]*)$/gm)) {
    add(m.index + m[0].length - m[2].length, m.index + m[0].length, m[1].length);
  }
  for (const m of source.matchAll(/<h([1-6])\b[^<>]*>([\s\S]{0,2000}?)<\/h\1>/gi)) {
    add(m.index, m.index + m[0].length, Number(m[1]));
  }
  for (const { key, from, to } of fields) {
    if (TITLE_FIELDS.has(key)) add(from, to, from < body ? 1 : undefined);
  }
  return found;
}

/** The short texts that stand beside a title: tagline, caption, eyebrow, label and lead. */
export function leads({ marked, fields }: Reading): Passage[] {
  return fields.filter(({ key }) => LEAD_FIELDS.has(key))
    .flatMap(({ from, to }) => passage(marked, from, to) ?? []);
}

/** Paragraphs, list items, table cells and component texts, each on its own. */
export function paragraphs({ marked, body }: Reading): (Passage & { readonly prose: boolean })[] {
  const found: (Passage & { prose: boolean })[] = [];
  let from = -1, to = -1, prose = true;
  const flush = () => {
    const one = from < 0 ? undefined : passage(marked, from, to);
    if (one) found.push({ ...one, prose });
    from = -1;
    prose = true;
  };
  let at = 0;
  for (const line of marked.split('\n')) {
    const lead = /^[ \t>]*(?:(#{1,6}[ \t])|(\|)|((?:[-*+]|\d{1,9}[.)])[ \t]+))?/.exec(line)!;
    if (!line.trim() || lead[1] || lead[2] || lead[3]) flush();
    if (line.trim() && !lead[1]) {
      let part = lead[0].length;
      for (const m of line.matchAll(lead[2] ? /[\uE001|]/g : /\uE001/g)) {
        if (m.index < part) continue;
        if (part < m.index) {
          if (from < 0) from = at + part;
          to = at + m.index;
          prose &&= !lead[2] && !lead[3] && at >= body;
        }
        flush();
        part = m.index + 1;
      }
      if (from < 0) from = at + part;
      to = at + line.length;
      prose &&= !lead[2] && !lead[3] && at >= body;
      if (lead[2]) flush();
    }
    at += line.length + 1;
  }
  flush();
  return found;
}

/** The first paragraph of a page, and the lead of its hero. A line of badges is not a paragraph. */
export function openers(reading: Reading): Passage[] {
  const fields = reading.fields.filter(({ from }) => from >= reading.body);
  const inField = ({ at }: Passage) => fields.find(({ from, to }) => at >= from && at < to);
  const all = paragraphs(reading);
  const isText = ({ text }: Passage) =>
    /[.:?!]["”’)\]*_]*$/.test(text) && text.split(/\s+/).length > 9;
  const first = all.find((p) => p.prose && isText(p) && !inField(p));
  const leads = all.filter((p) => {
    const field = inField(p);
    return field && OPENING_FIELDS.has(field.key) && p.at < (first?.at ?? Infinity);
  });
  return [...leads, ...first ? [first] : []];
}
