import { expect, type Locator, type Page } from '@playwright/test';

/** The settings of the pages in `packages/charts/tests/browser/settings.ts`. */
export const SETTINGS = ['plain', 'ticks', 'squares', 'hatch', 'soft', 'outline'];

interface Address {
  readonly page?: string;
  readonly settings?: string;
  readonly theme?: 'light' | 'dark';
  readonly dir?: 'ltr' | 'rtl';
  /** Let the package warn, as it does while a developer works on an app. */
  readonly development?: '';
}

/** Open a page and wait until every chart runs. Any error in the page fails the test. */
export async function openCharts(page: Page, address: Address, script = true): Promise<void> {
  page.on('pageerror', (error) => {
    throw error;
  });
  // The browser reports a resource that the security policy of the page refuses as an error.
  page.on('console', (message) => {
    if (message.type() === 'error') throw new Error(message.text());
  });
  await page.goto(`/?${new URLSearchParams({ ...address })}`);
  if (script) await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
}

/**
 * A text with the name of a day. The language data of WebKit has a comma after the day of the week,
 * and the one of Chromium and Firefox has none.
 */
export function dated(text: string): RegExp {
  return new RegExp(text.replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat) /g, '$1,? '));
}

/**
 * A chart by its title. Firefox 159 with Playwright 1.65 crashes on any page with a figure that a
 * test looks for by its role, so one test checks the role and the name, and the others use this.
 */
export function chart(page: Page, title: string): Locator {
  const heading = page.locator('[data-part=title]', { hasText: new RegExp(`^${title}$`) });
  return page.locator('figure.ns-plot', { has: heading });
}

/** The box of the plot of a chart, on the screen. */
export async function plotBox(
  figure: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const plot = figure.locator('[data-part=plot]');
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  if (!box) throw new Error('The chart has no plot on the screen.');
  return box;
}

/** Move the pointer over a chart. `part` is the share of its width from the left. */
export async function pointAt(page: Page, figure: Locator, part: number): Promise<void> {
  const box = await plotBox(figure);
  await page.mouse.move(box.x + box.width * part, box.y + box.height / 4);
}

/** Labels of one axis that touch each other, and everything that is wider than its chart. */
export function crowded(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const axis of document.querySelectorAll<HTMLElement>('[data-part=axis-x]')) {
      const root = axis.closest<HTMLElement>('.ns-plot');
      if (!root) continue;
      const outer = root.getBoundingClientRect();
      const labels = [...axis.children].filter((label) => {
        const style = getComputedStyle(label);
        return style.display !== 'none' && Number(style.opacity) > 0.5;
      }).map((label) => ({ text: label.textContent, box: label.getBoundingClientRect() }))
        .sort((first, second) => first.box.left - second.box.left);
      const name = `${root.querySelector('[data-part=title]')?.textContent} at ${innerWidth} px`;
      if (axis.children.length && !labels.length) found.push(`${name}: no label`);
      labels.forEach(({ text, box }, i) => {
        if (i && box.left - labels[i - 1].box.right < 3) {
          found.push(`${name}: "${labels[i - 1].text}" touches "${text}"`);
        }
        if (box.left < outer.left - 1.5 || box.right > outer.right + 1.5) {
          found.push(`${name}: "${text}" is outside the chart`);
        }
      });
    }
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 0) found.push(`The page is ${wide} px wider than ${innerWidth} px`);
    return found;
  });
}
