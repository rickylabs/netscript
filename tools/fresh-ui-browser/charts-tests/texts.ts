import type { Page } from '@playwright/test';

/**
 * Texts that touch each other, that something cuts off or that leave their chart, at some widths of
 * the page. Names that the stylesheet shortens on purpose are complete in the list or the table.
 */
export function crowdedTexts(page: Page, widths: readonly number[]): Promise<string[]> {
  return page.evaluate((widths) => {
    const EDGE = 1;
    const SHORTENED = '[data-form=map] [data-part=part], [data-part=bump] [data-part=name], ' +
      '[data-part=centre] > bdi, [data-part=points] > [data-part=name], [data-form=table]' +
      ', [data-part=slope] [data-part=name], [data-part=field] > div > [data-part=name], ' +
      '[data-part=node] bdi';
    // A region with more than its width scrolls, and the keyboard reaches it.
    const SCROLLS = '[data-part=scroll], [data-form=strip] [data-part=days]';
    const found: string[] = [];
    const main = document.querySelector('main')!;
    for (const width of widths) {
      main.style.width = `${width}px`;
      for (const root of document.querySelectorAll<HTMLElement>('figure.ns-plot')) {
        const title = root.querySelector('[data-part=title]')?.textContent;
        const outer = root.getBoundingClientRect();
        const say = (text: string) => found.push(`${title} at ${width} px: ${text}`);
        if (root.scrollWidth > root.clientWidth + EDGE) say('is wider than its place');
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const boxes: { text: string; box: DOMRect }[] = [];
        while (walker.nextNode()) {
          const { currentNode: node } = walker;
          const parent = node.parentElement!;
          const text = node.textContent ?? '';
          if (
            !text.trim() || parent.closest('.ns-plot-words, details > :not(summary)') ||
            !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          ) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          // Without data, the texts of the drawing are transparent.
          const unseen = getComputedStyle(parent).webkitTextFillColor === 'rgba(0, 0, 0, 0)';
          if (parent.closest(SHORTENED) || unseen) continue;
          for (const box of range.getClientRects()) {
            if (
              !parent.closest(SCROLLS) &&
              (box.left < outer.left - EDGE || box.right > outer.right + EDGE)
            ) {
              say(`"${text}" leaves the chart`);
            }
            boxes.push({ text, box });
          }
        }
        boxes.forEach(({ text, box }, i) => {
          for (const other of boxes.slice(i + 1)) {
            const across = Math.min(box.right, other.box.right) -
              Math.max(box.left, other.box.left);
            // The boxes of two lines with little space between them overlap, their letters do not.
            const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
            // The space above and below the letters of a large text is large too.
            const space = 3 + 0.12 * Math.max(box.height, other.box.height);
            if (across > EDGE && down > space) say(`"${text}" touches "${other.text}"`);
          }
        });
        // A name in a plot touches neither a point nor another name.
        const marks = [...root.querySelectorAll('[data-part=point]')]
          .map((point) => point.getBoundingClientRect());
        const names = [
          ...root.querySelectorAll('[data-part=points] > :is([data-part=name], small)'),
        ]
          .filter((name) => name.checkVisibility());
        names.forEach((name, i) => {
          const box = name.getBoundingClientRect();
          const field = name.closest('[data-part=field]')!.getBoundingClientRect();
          if (box.left < field.left - EDGE || box.right > field.right + EDGE) {
            say(`"${name.textContent}" leaves the plot`);
          }
          const others = names.slice(i + 1).map((other) => other.getBoundingClientRect());
          for (const other of [...marks, ...others]) {
            const across = Math.min(box.right, other.right) - Math.max(box.left, other.left);
            const down = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
            if (across > EDGE && down > 3) say(`"${name.textContent}" touches a point or a name`);
          }
        });
      }
    }
    main.style.width = '';
    return found;
  }, widths);
}
