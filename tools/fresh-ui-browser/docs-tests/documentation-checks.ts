import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** The contrast of two colours, as the browser paints them. */
export function contrast(page: Page, pairs: [ink: string, ground: string][]): Promise<number[]> {
  return page.evaluate((pairs) => {
    const context = document.createElement('canvas').getContext('2d', {
      willReadFrequently: true,
    })!;
    const luminance = (value: string) => {
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
        .map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0.05);
    };
    return pairs.map((pair) => {
      const [x, y] = pair.map(luminance);
      return Math.max(x / y, y / x);
    });
  }, pairs);
}

/** `adjust` leaves out what axe can't judge on this page. */
export async function expectAccessible(
  page: Page,
  adjust = (axe: AxeBuilder): AxeBuilder => axe,
): Promise<void> {
  const { violations } = await adjust(new AxeBuilder({ page })).analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })),
  ).toEqual([]);
}

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
export const preview = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/`;
/** An article with three code tabs. */
export const TABS_ARTICLE = 'data-persistence/how-to/use-a-second-database/';
export async function setPreviewSize({ page }: { page: Page }) {
  const mobile = page.viewportSize()!.width < 768;
  await page.setViewportSize({ width: mobile ? 390 : 1440, height: mobile ? 844 : 900 });
}
