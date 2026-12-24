/** The usual look of a preview: the floating card of the theme, below the line with the link. */
import {
  type Frame,
  type LoadedSection,
  type Look,
  type PreviewOptions,
  type Previews,
  type Side,
  startPreviews,
  type View,
} from './preview.ts';

/** The space between the card and the edge of the window. */
const EDGE = 8;
/** This much of the text has to stay visible beside the card. With less the card covers it all. */
const LEAST_REST = 64;

/** Show the previews as cards. */
export function startCards(options?: PreviewOptions): Previews {
  return startPreviews((frame) => new Card(frame), options);
}

/** The root is the card. It is a popover, so it stands above everything else on the page. */
class Card implements Look {
  side: Side = 1;
  readonly #card: HTMLElement;
  readonly #box: HTMLElement;
  #view!: View;

  constructor({ root, box }: Frame) {
    this.#card = root;
    this.#box = box;
    root.popover = 'manual';
    Object.assign(root.dataset, { scope: 'link-preview', part: 'content', state: 'closed' });
  }

  /** Nothing is visible before the section is here. */
  wait(view: View): void {
    this.close();
    this.#view = view;
  }

  open({ content }: LoadedSection): void {
    this.#box.replaceChildren(...content);
    this.#card.dataset.state = 'open';
    this.#card.showPopover();
    this.#place(content.at(-1)!);
  }

  /** It starts where the next line starts, or ends above the link when there is more room. */
  #place(content: HTMLElement): void {
    const { link, text } = this.#view;
    const { clientWidth, clientHeight } = document.documentElement;
    const { offsetWidth: width, offsetHeight } = this.#card;
    // The styles give the space between the line and the card as its margin.
    const { marginTop, marginBottom } = getComputedStyle(this.#card);
    const height = parseFloat(marginTop) + offsetHeight + parseFloat(marginBottom);
    // A header that stays at the top covers this part of the window.
    const header = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;

    const lines = [...link.getClientRects()];
    const first = lines[0];
    const last = lines.at(-1)!;
    const lead = (parseFloat(getComputedStyle(link).lineHeight) - last.height) / 2 || 0;
    const below = last.bottom + lead;
    const above = first.top - lead - height;
    const lowest = clientHeight - EDGE - height;
    this.side = below > lowest && above - header - EDGE > lowest - below ? -1 : 1;
    const top = clamp(this.side > 0 ? below : above, header + EDGE, lowest);

    // The text of the card stands under the start of the link, and ends with the text around it.
    const [start, end] = insideOf(text);
    const pad = textLeft(content) - this.#card.getBoundingClientRect().left;
    let left = Math.min((this.side > 0 ? last : first).left - pad, end + pad - width);
    if (left - start < LEAST_REST) left = start - pad;
    left = clamp(left, EDGE, clientWidth - EDGE - width);

    this.#card.style.left = `${Math.round(left + scrollX)}px`;
    this.#card.style.top = `${Math.round(top + scrollY)}px`;
  }

  /** The styles of a theme can have a motion for this. */
  hide(): Promise<unknown> | void {
    this.#shut();
    const motions = this.#card.getAnimations().map(({ finished }) => finished);
    if (motions.length > 0) return Promise.allSettled(motions);
  }

  close(): void {
    this.#shut();
    for (const motion of this.#card.getAnimations()) motion.cancel();
  }

  #shut(): void {
    this.#card.hidePopover();
    this.#card.dataset.state = 'closed';
  }
}

/** Too little room keeps the start in the window. */
function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high));
}

/** Where the text of a block starts and ends. */
function insideOf(block: Element): [start: number, end: number] {
  const { left, right } = block.getBoundingClientRect();
  const { borderLeftWidth, borderRightWidth, paddingLeft, paddingRight } = getComputedStyle(block);
  return [
    left + parseFloat(borderLeftWidth) + parseFloat(paddingLeft),
    right - parseFloat(borderRightWidth) - parseFloat(paddingRight),
  ];
}

function textLeft(content: HTMLElement): number {
  const range = document.createRange();
  range.selectNodeContents(content.firstElementChild!);
  return range.getBoundingClientRect().left;
}
