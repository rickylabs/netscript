import type { Page } from '@playwright/test';

/** The texts in the frames of a page that lie on data, at some widths of the page. */
export function labelsOnData(page: Page, widths: readonly number[]): Promise<string[]> {
  return page.evaluate((widths) => {
    interface Box {
      readonly left: number;
      readonly right: number;
      readonly top: number;
      readonly bottom: number;
    }
    // The edge of a letter or of a bar can lie on a part of a pixel.
    const EDGE = 0.75;
    const overlap = (a: Box, b: Box) =>
      a.left < b.right - EDGE && a.right > b.left + EDGE && a.top < b.bottom - EDGE &&
      a.bottom > b.top + EDGE;
    const visible = (element: Element) =>
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

    /** The part of a box that the element and the elements around it do not cut off. */
    const cut = (own: Box, element: Element | null): Box => {
      let { left, right, top, bottom } = own;
      for (let outer = element; outer; outer = outer.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(outer);
        const edge = outer.getBoundingClientRect();
        if (overflowX !== 'visible') {
          [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)];
        }
        if (overflowY !== 'visible') {
          [top, bottom] = [Math.max(top, edge.top), Math.min(bottom, edge.bottom)];
        }
      }
      return { left, right, top, bottom };
    };
    /** Less than a pixel of a box is nothing that a reader sees. */
    const seen = ({ left, right, top, bottom }: Box) => right > left + EDGE && bottom > top + EDGE;

    /** The texts of a chart, without the readout of a pointer and the marks of the app. */
    const textsOf = (frame: Element) => {
      const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT);
      const texts: { text: string; box: Box }[] = [];
      while (walker.nextNode()) {
        const { currentNode: node } = walker;
        const parent = node.parentElement!;
        if (!node.textContent?.trim() || parent.closest('[data-own]') || !visible(parent)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = cut(range.getBoundingClientRect(), parent);
        if (seen(box)) texts.push({ text: node.textContent, box });
      }
      return texts;
    };

    const MARKS = ['bar', 'track', 'was', 'dot', 'units', 'wide', 'half', 'middle'];
    const marksOf = (frame: Element) =>
      [...frame.querySelectorAll(MARKS.map((name) => `[data-part=${name}]`).join())]
        .flatMap((mark) => mark.matches('[data-part=units]') ? [...mark.children] : [mark])
        .filter((mark) => !mark.closest('[data-part=area]'))
        .map((mark) => cut(mark.getBoundingClientRect(), mark.parentElement))
        .filter(({ left, right, top, bottom }) => right > left && bottom > top);

    /** Points along a path, in its own units. These do not change with the width. */
    const sampled = new Map<SVGPathElement, DOMPoint[]>();
    const sample = (path: SVGPathElement) => {
      const known = sampled.get(path);
      if (known) return known;
      const length = path.getTotalLength();
      const points = Array.from(
        { length: length ? 160 : 0 },
        (_, i) => path.getPointAtLength(length * i / 159),
      );
      sampled.set(path, points);
      return points;
    };

    /** The points of the lines. A filled shape covers everything from its line to its base. */
    const pointsOf = (frame: Element) => {
      const plot = frame.querySelector('[data-part=plot]')!.getBoundingClientRect();
      return [...frame.querySelectorAll<SVGPathElement>('[data-part=line] > path')]
        .flatMap((path) => {
          const matrix = path.getScreenCTM();
          const filled = path.closest('[data-kind=area]:not([data-mirror])');
          return (matrix ? sample(path) : []).map((point): Box => {
            const { x, y } = point.matrixTransform(matrix!);
            const bottom = filled ? plot.bottom : y + 1;
            return { left: x - 1, right: x + 1, top: y - 1, bottom };
          }).filter(({ left, right }) => right > plot.left && left < plot.right);
        });
    };

    const found: string[] = [];
    const main = document.querySelector('main')!;
    for (const width of widths) {
      main.style.width = `${width}px`;
      for (const frame of document.querySelectorAll('[data-part=frame]')) {
        const name = frame.closest('.ns-plot')?.querySelector('[data-part=title]')?.textContent;
        const marks = marksOf(frame);
        const points = pointsOf(frame);
        const outer = frame.getBoundingClientRect();
        const texts = textsOf(frame);
        texts.forEach(({ text, box }, i) => {
          const say = (what: string) => found.push(`${name} at ${width} px: "${text}" ${what}`);
          if (marks.some((mark) => overlap(box, mark))) say('lies on a mark');
          if (points.some((point) => overlap(box, point))) say('lies on a line or an area');
          if (box.left < outer.left - EDGE || box.right > outer.right + EDGE) {
            say('leaves the frame');
          }
          for (const other of texts.slice(i + 1)) {
            if (overlap(box, other.box)) say(`lies on "${other.text}"`);
          }
        });
      }
    }
    main.style.width = '';
    return found;
  }, widths);
}
