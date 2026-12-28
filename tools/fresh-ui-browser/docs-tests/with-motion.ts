/** Tests of pages that move. */
import type { Page } from '@playwright/test';

/**
 * The other tests ask for less motion. Two faults of Chromium 158 and 159 crash the tab, so a page
 * that comes near them is an error: a view transition that ends while the clip path of its picture
 * still moves, and one that starts in a frame while something in that frame moves.
 */
export async function withMotion(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const start = Document.prototype.startViewTransition;
    Document.prototype.startViewTransition = function (this: Document, update) {
      const pages = [
        top!.document,
        ...[...top!.document.querySelectorAll('iframe')]
          .flatMap(({ contentDocument }) => contentDocument ?? []),
      ];
      const moving = (page: Document, isPicture: boolean) =>
        page.getAnimations().some(({ effect, playState }) =>
          playState === 'running' && isPicture ===
            Boolean((effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition'))
        );
      if (pages.some((page) => moving(page, true))) {
        console.error('A view transition starts while the picture of another one moves.');
      }
      if (this !== top!.document && moving(this, false)) {
        console.error('A frame starts a view transition while something in it moves.');
      }
      return start.call(this, update);
    };
  });
}

/** Wait until the circle of a change grows: on the page, or in the frame that `selector` finds. */
export async function waitForCircle(page: Page, selector = ''): Promise<void> {
  await page.waitForFunction((selector) => {
    const changed = selector
      ? document.querySelector<HTMLIFrameElement>(selector)!.contentDocument!
      : document;
    return changed.getAnimations().some(({ effect, playState }) =>
      playState === 'running' &&
      (effect as KeyframeEffect).pseudoElement === '::view-transition-new(root)'
    );
  }, selector);
}
