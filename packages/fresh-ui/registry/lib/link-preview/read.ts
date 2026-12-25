/** What a preview shows, and how it is read from a page of the app. */

/** A piece of a sentence. `isCode` marks a name in it. */
export interface TextPiece {
  readonly text: string;
  readonly isCode?: boolean;
}

/** A piece of a line of code, with the class that gives it its colour. */
export type CodePiece = readonly [text: string, className?: string];

export interface Section {
  /** Where the section is, for example the name of its page. */
  readonly place?: string;
  readonly title: string;
  readonly text?: string | readonly TextPiece[];
  /** The lines that show it best. */
  readonly code?: readonly (readonly CodePiece[])[];
}

/** Reads the section that a link leads to. Without a section the link has no preview. */
export type ReadSection = (page: Document, link: HTMLAnchorElement) => Section | undefined;

const HEADING = 'h1, h2, h3, h4, h5, h6';
/** These parts are around the content, or on top of it. */
const AROUND = 'nav, aside, footer, form, dialog, details, [hidden], [aria-hidden=true]';
/** A list whose items have parts like these is a part of an app, and not a text. */
const RICH = 'div, button, input, select, img';
const TEXT_LENGTH = 210;
/** A sentence that is longer than this is cut. */
const SENTENCE_LENGTH = 420;
const CODE_LINES = 8;
/** The kinds of code that have a colour, and what highlight.js and the code block call them. */
const CODE_KINDS: readonly (readonly [kind: string, names: RegExp])[] = [
  ['comment', /comment|quote|meta/],
  ['string', /string|regexp|addition/],
  ['number', /number|literal|symbol|bullet/],
  ['type', /type|built_in|class_/],
  ['function', /function|title|section|attr|selector-(?:id|class)/],
  ['punctuation', /punctuation|operator/],
  ['keyword', /keyword|tag|name/],
];

/** The section behind the hash of a link, or the start of its page. */
export const readSection: ReadSection = (page, link) => {
  const top = page.querySelector('main h1') ?? page.querySelector('h1');
  const goal = link.hash ? page.getElementById(idOf(link.hash)) : top;
  const heading = goal?.matches(HEADING) ? goal : goal?.querySelector(HEADING);
  if (!heading) return undefined;
  const title = titleOf(heading);
  const content = contentOf(firstBlock(heading, page));
  // A title that the link says already is no preview.
  if (!title || !content && title === plain(link)) return undefined;
  const place = heading === top ? parentOf(page) : top ? titleOf(top) : page.title;
  return { place, title, ...content };
};

/** What the section that starts with this heading begins with. */
function firstBlock(heading: Element, page: Document): Element | undefined {
  const parts = [...page.querySelectorAll(`${HEADING}, p, ul, ol, pre`)];
  const next = parts.slice(parts.indexOf(heading) + 1).find((part) =>
    !part.closest(AROUND) && plain(part) !== '' &&
    !(part.matches('ul, ol') && part.querySelector(RICH))
  );
  return next?.matches(HEADING) ? undefined : next;
}

function contentOf(block: Element | undefined): Pick<Section, 'text' | 'code'> | undefined {
  if (!block) return undefined;
  if (block.matches('pre')) return { code: firstLines(block) };
  return { text: block.matches('p') ? firstSentences(piecesOf(block)) : firstItems(block) };
}

/** As many items of a list as the preview has room for, one after the other. */
function firstItems(list: Element): TextPiece[] {
  const shown: TextPiece[] = [];
  for (const item of list.children) {
    const pieces = piecesOf(item);
    if (shown.length === 0) {
      shown.push(...firstSentences(pieces) ?? []);
      continue;
    }
    const isSentence = /[.!?;,]$/.test(shown.at(-1)!.text);
    shown.push({ text: isSentence ? ' ' : ', ' });
    if (lengthOf(shown) + lengthOf(pieces) > TEXT_LENGTH) return [...shown, { text: '…' }];
    shown.push(...pieces);
  }
  return shown;
}

/** The first lines of a code sample, without the space that all of them start with. */
function firstLines(sample: Element): Section['code'] {
  // The code block of Fresh UI has an element for each line, and one for its number.
  const rows = [...sample.querySelectorAll('[data-part=line] > [data-part=code]')];
  const all = (rows.length > 0 ? rows : [sample]).flatMap((row) => linesOf(row, classOf));
  const start = all.findIndex(hasText);
  const lines = all.slice(start, Math.min(start + CODE_LINES, all.findLastIndex(hasText) + 1));
  const indent = Math.min(...lines.filter(hasText).map((line) => textOf(line).search(/\S/)));
  return lines.map((line) => {
    let rest = indent;
    return line.flatMap(([text, className]) => {
      const kept = text.slice(rest);
      rest = Math.max(0, rest - text.length);
      return kept ? [[kept, className] as const] : [];
    });
  });
}

/** The lines of some code. Each piece has the class that `classOf` gives to an element around it. */
export function linesOf(
  code: Element,
  classOf: (owner: Element) => string | undefined,
): CodePiece[][] {
  const lines: CodePiece[][] = [[]];
  const walker = code.ownerDocument.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let owner = node.parentElement;
    let className: string | undefined;
    while (owner && owner !== code && !className) {
      className = classOf(owner);
      owner = owner.parentElement;
    }
    for (const [index, text] of (node.textContent ?? '').split('\n').entries()) {
      if (index > 0) lines.push([]);
      if (text) lines.at(-1)!.push(className ? [text, className] : [text]);
    }
  }
  return lines;
}

function classOf(owner: Element): string | undefined {
  const name = owner.getAttribute('data-syntax') ??
    /(?:^|\s)hljs-\S+(?: class_)?/.exec(owner.className)?.[0];
  const kind = name && CODE_KINDS.find(([, names]) => names.test(name))?.[0];
  return kind && `ns-link-preview__${kind}`;
}

export const textOf = (line: readonly (readonly [text: string, ...unknown[]])[]): string =>
  line.map(([text]) => text).join('');

const hasText = (line: readonly CodePiece[]) => textOf(line).trim() !== '';

/** The page above this one: from its breadcrumb, or the last part of its title. */
function parentOf(page: Document): string | undefined {
  const above = [...page.querySelectorAll('[aria-label=Breadcrumb] :is(a, [aria-current])')].at(-2);
  return above ? plain(above) : page.title.split(/\s[-–—·|]\s/).slice(1).at(-1);
}

/** The name of a heading without the link to itself. */
export function titleOf(heading: Element): string {
  const copy = heading.cloneNode(true) as Element;
  for (const extra of copy.querySelectorAll('a[href^="#"], button, svg')) extra.remove();
  return plain(copy);
}

/** The text of an element, and which of its words are names. */
export function piecesOf(sentences: Element | undefined): TextPiece[] {
  if (!sentences) return [];
  const pieces: TextPiece[] = [];
  const walker = sentences.ownerDocument.createTreeWalker(sentences, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ');
    if (text) pieces.push({ text, isCode: Boolean(node.parentElement?.closest('code')) });
  }
  return atTheEdge(pieces);
}

/** As many whole sentences as the preview has room for, and at least one. */
export function firstSentences(pieces: readonly TextPiece[]): TextPiece[] | undefined {
  const full = pieces.map(({ text }) => text).join('');
  if (!full.trim()) return undefined;
  const ends = [...full.matchAll(/(?<!\b(?:e\.g|i\.e|vs))[.!?:](?=\s|$)|[。！？]/gi)]
    .map(({ index }) => index + 1);
  const fits = ends.filter((end) => end <= TEXT_LENGTH);
  const end = fits.findLast((at) => full[at - 1] !== ':') ?? fits.at(-1) ?? ends[0] ?? full.length;
  if (end > SENTENCE_LENGTH) {
    // Not every language has spaces.
    const space = full.lastIndexOf(' ', SENTENCE_LENGTH);
    return [...upTo(space > 0 ? space : SENTENCE_LENGTH, pieces), { text: '…' }];
  }
  const kept = upTo(end, pieces);
  // A sentence that announced a list ends here.
  const last = kept.at(-1)!;
  return [...kept.slice(0, -1), { ...last, text: last.text.replace(/:$/, '.') }];
}

/** The pieces up to this character. */
function upTo(end: number, pieces: readonly TextPiece[]): TextPiece[] {
  let rest = end;
  return pieces.flatMap((piece) => {
    const text = piece.text.slice(0, Math.max(0, rest));
    rest -= piece.text.length;
    return text ? [{ ...piece, text }] : [];
  });
}

/** Without the space before the first word and behind the last one. */
function atTheEdge(pieces: readonly TextPiece[]): TextPiece[] {
  const words = pieces.filter(({ text }, index) =>
    text !== ' ' || index > 0 && index < pieces.length - 1
  );
  return words.map((piece, index) => {
    const text = index > 0 ? piece.text : piece.text.trimStart();
    return { ...piece, text: index < words.length - 1 ? text : text.trimEnd() };
  });
}

const lengthOf = (pieces: readonly TextPiece[]) =>
  pieces.reduce((length, { text }) => length + text.length, 0);

/** The id that a hash leads to. */
export function idOf(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return hash.slice(1);
  }
}

/** The text of an element on one line. */
export function plain({ textContent }: Element): string {
  return (textContent ?? '').replace(/\s+/g, ' ').trim();
}
