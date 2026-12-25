/** The frames around parts of the app. They are plain elements, so they need no component. */
import { partAt } from './parts.ts';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

const root = document.documentElement;

/** A part with some room around it, in the document. At the edge of the app the whole frame stays in sight. */
export function boxAround(element: Element, room = 5): Box {
  const { left, top, right, bottom, height } = element.getBoundingClientRect();
  const corner = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
  const radius = Math.min(corner, height / 2, 28);
  const x = Math.max(2, left - room);
  const y = Math.max(2 - scrollY, top - room);
  return {
    x: x + scrollX,
    y: y + scrollY,
    width: Math.min(root.clientWidth - 2, right + room) - x,
    height: bottom + room - y,
    radius: radius ? radius + room : 3,
  };
}

export function putAround({ style }: HTMLElement, { x, y, width, height, radius }: Box): void {
  style.transform = `translate(${x}px, ${y}px)`;
  style.width = `${width}px`;
  style.height = `${height}px`;
  style.borderRadius = `${radius}px`;
}

/** The part that shows a new visitor what to do. The words above it must cover nothing. */
function invitation(): HTMLElement | null {
  // On a phone two numbers share a line, so the title has the room.
  if (innerWidth >= 600) {
    return document.querySelector<HTMLElement>('main .ns-stats-grid > .ns-card') ??
      document.querySelector<HTMLElement>('main .ns-card');
  }
  const title = document.querySelector<HTMLElement>('main h1');
  return title && title.getBoundingClientRect().top > 84 ? title : null;
}

export interface Marked {
  /** The part below the pointer. */
  readonly hover?: HTMLElement;
  /** The parts that a setting of the list changes. */
  readonly spots: readonly HTMLElement[];
  /** Say what to do, as long as nobody has done it. */
  readonly hint: boolean;
}

export class Marks {
  readonly #layer: HTMLElement;
  #mark?: HTMLElement;
  #spots: HTMLElement[] = [];

  constructor(layer: HTMLElement) {
    this.#layer = layer;
  }

  draw({ hover, spots, hint }: Marked): void {
    this.#drawSpots(spots);
    const invited = hint && !hover ? invitation() : null;
    const part = hover ?? invited;
    // Another kind of mark does not travel to its place.
    if (!part || this.#mark?.hasAttribute('data-near') !== !!invited) {
      this.#mark?.remove();
      this.#mark = undefined;
    }
    if (!part) return;
    const name = invited ? 'Press a part to change it' : partAt(part)?.part.title ?? '';
    this.#drawMark(boxAround(part), name, !!invited);
  }

  #drawMark(box: Box, name: string, isNear: boolean): void {
    if (!this.#mark) {
      this.#mark = document.createElement('div');
      this.#mark.className = 'tb-mark';
      this.#mark.toggleAttribute('data-near', isNear);
      this.#mark.append(document.createElement('span'));
      this.#layer.prepend(this.#mark);
    }
    putAround(this.#mark, box);
    const word = this.#mark.firstElementChild as HTMLElement;
    word.textContent = name;
    // The name stands above the part, or below one at the top. In a part as high as the app it is inside.
    const top = box.y - scrollY;
    const isAbove = top > 34;
    const isInside = !isAbove && top + box.height > innerHeight - 40;
    const isRight = isInside || box.x + 190 > root.clientWidth;
    word.toggleAttribute('data-under', !isAbove && !isInside);
    word.toggleAttribute('data-in', isInside);
    word.toggleAttribute('data-right', isRight);
    word.toggleAttribute('data-wide', word.offsetWidth + 10 > box.width);
  }

  #drawSpots(parts: readonly HTMLElement[]): void {
    while (this.#spots.length > parts.length) this.#spots.pop()!.remove();
    parts.forEach((part, index) => {
      if (!this.#spots[index]) {
        this.#spots[index] = document.createElement('i');
        this.#spots[index].className = 'tb-spot';
        this.#layer.prepend(this.#spots[index]);
      }
      putAround(this.#spots[index], boxAround(part, 4));
    });
  }
}
