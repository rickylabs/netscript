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
const TEXT_LENGTH = 210;

/** The section behind the hash of a link, or the start of its page. */
export const readSection: ReadSection = (page, link) => {
  const top = page.querySelector('main h1') ?? page.querySelector('h1');
  const goal = link.hash ? page.getElementById(idOf(link.hash)) : top;
  const heading = goal?.matches(HEADING) ? goal : goal?.querySelector(HEADING);
  if (!heading) return undefined;
  const title = titleOf(heading);
  const text = firstSentences(piecesOf(firstParagraph(heading, page)));
  // A title that the link says already is no preview.
  if (!title || !text && title === plain(link)) return undefined;
  const place = heading === top ? parentOf(page) : top ? titleOf(top) : page.title;
  return { place, title, text };
};

/** The first paragraph of the section that starts with this heading. */
function firstParagraph(heading: Element, page: Document): Element | undefined {
  const parts = [...page.querySelectorAll(`${HEADING}, p`)];
  const next = parts.slice(parts.indexOf(heading) + 1)
    .find((part) => part.matches(HEADING) || !part.closest(AROUND) && plain(part) !== '');
  return next?.matches('p') ? next : undefined;
}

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
  return pieces;
}

/** As many whole sentences as the preview has room for, and at least one. */
export function firstSentences(pieces: readonly TextPiece[]): TextPiece[] | undefined {
  const full = pieces.map(({ text }) => text).join('');
  if (!full.trim()) return undefined;
  const ends = [...full.matchAll(/(?<!\b(?:e\.g|i\.e|vs))[.!?:](?=\s|$)/gi)].map(({ index }) =>
    index + 1
  );
  const fits = ends.filter((end) => end <= TEXT_LENGTH);
  const end = fits.findLast((at) => full[at - 1] !== ':') ?? fits.at(-1) ?? ends[0] ?? full.length;
  let rest = end;
  const kept = pieces.flatMap((piece) => {
    const text = piece.text.slice(0, Math.max(0, rest));
    rest -= piece.text.length;
    return text ? [{ ...piece, text }] : [];
  });
  // A sentence that announced a list ends here.
  const last = kept.at(-1)!;
  return [...kept.slice(0, -1), { ...last, text: last.text.replace(/:$/, '.') }];
}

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
