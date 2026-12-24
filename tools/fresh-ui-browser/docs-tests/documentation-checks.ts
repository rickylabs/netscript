import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

// Chart points and rings encode data. Create illustrates the radius of other themes. Code, figures
// and file trees have the round shapes of the landing page.
export async function expectSquareCorners(page: Page): Promise<void> {
  const rounded = await page.locator('body *').evaluateAll((elements) =>
    elements.flatMap((element) => {
      if (
        element.matches(
          '[data-chart] i:is([data-part=dot],[data-part=point],[data-part=was]), ' +
            '[data-form=ring] span[data-part=part], .ns-thumb i, span.ns-corner, ' +
            ':is(.ns-code-block, .ns-tabbed, .ns-diagram, .ns-file-tree--root, .docs-type), ' +
            ':is(.ns-code-block, .ns-tabbed, .ns-diagram, .ns-file-tree--root, .docs-type) *',
        )
      ) return [];
      const style = getComputedStyle(element);
      const corners = [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomLeftRadius,
        style.borderBottomRightRadius,
      ];
      return corners.some((corner) => corner.split(' ').some((r) => parseFloat(r) > 0))
        ? [{ element: element.outerHTML.slice(0, 150), corners }]
        : [];
    })
  );
  expect(rounded, page.url() + ' at ' + page.viewportSize()?.width + 'px').toEqual([]);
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
