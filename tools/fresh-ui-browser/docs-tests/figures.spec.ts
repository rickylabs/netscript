import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const site = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
const ids = ['jobs', 'workflow', 'stream'];
for (const mode of ['motion', 'reduce', 'static'] as const) {
  test.describe(mode, () => {
    test.use({
      javaScriptEnabled: mode !== 'static',
      reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference',
    });
    test('diagrams and drawings', async ({ page }, info) => {
      const width = page.viewportSize()!.width === 390 ? 390 : 1440;
      await page.setViewportSize({ width, height: 850 });
      const scripts: string[] = [];
      page.on('request', (req) => {
        if (/drawings\/(jobs|workflow|stream)\.js/.test(req.url())) {
          scripts.push(req.url());
        }
      });
      await page.goto(site + 'figures/');
      const folder = process.env.DOCS_FIGURE_SHOTS;
      const capture = async (name: string) => {
        if (folder) {
          await page.screenshot({
            path: `${folder}/${info.project.use.colorScheme}-${width}-${mode}-${name}.png`,
          });
        }
      };
      await expect(page.locator('svg.diagram')).toHaveCount(5);
      if (width === 1440) {
        // Desktop width shows all 5 Mermaid SVGs (none collapsed to phone fallback lists).
        await expect(page.locator('svg.diagram:visible')).toHaveCount(5);
      }
      await capture('diagram');
      await expect(page.locator('.diagram-list').first()).toContainText(
        'AuthSession',
      );
      if (mode === 'motion') {
        const labels = await page.locator('.diagram text').evaluateAll((
          nodes,
        ) => nodes.map((n) => parseFloat(getComputedStyle(n).fontSize)));
        expect(Math.min(...labels)).toBeGreaterThanOrEqual(12);
      }
      for (const id of ids) {
        const drawing = page.locator('#' + id);
        const box = await drawing.boundingBox();
        if (box && box.y > 1700) {
          expect(scripts.some((url) => url.endsWith(id + '.js'))).toBe(false);
        }
        await drawing.evaluate((e) => e.scrollIntoView({ block: 'start' }));
        if (width === 1440 && mode !== 'static') {
          // Desktop width renders the wide layout, not the <=599 px phone U-turn.
          const wideBox = await drawing.boundingBox();
          expect(wideBox!.width).toBeGreaterThanOrEqual(600);
        }
        if (mode === 'motion') {
          await expect(drawing).toHaveClass(/\bjs\b/);
          const action = drawing.locator('.hot').first();
          await action.focus();
          await page.keyboard.press('Enter');
          await expect(drawing.locator('dd').first()).toHaveText(
            id === 'stream' ? '4' : '1',
          );
          if (id !== 'stream') {
            const crash = drawing.locator(
              id === 'jobs' ? '[data-a=worker]' : '[data-a=process]',
            );
            await crash.press('Enter');
            await expect(crash).toContainText(/Start|Restart/);
            await crash.press('Enter');
            await expect(crash).toContainText(/Crash/);
          }
        } else {
          await expect(drawing.locator('.stage .shot:visible')).toHaveCount(1);
          await expect(drawing.locator('button:visible')).toHaveCount(0);
        }
        await drawing.locator('.stage').evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await capture(id);
      }
      expect(scripts.length).toBe(mode === 'motion' ? 3 : 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(
          width,
        );
      if (mode !== 'static') {
        const { violations } = await new AxeBuilder({ page }).include('.sim')
          .analyze();
        expect(
          violations.map(
            (
              v,
            ) => [
              v.id,
              v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
            ],
          ),
        ).toEqual([]);
      }
    });
  });
}

test(
  'forced colours expose the text of every diagram',
  async ({ page }, info) => {
    const width = page.viewportSize()!.width === 390 ? 390 : 1440;
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto(site + 'figures/');
    await expect(page.locator('.diagram:visible')).toHaveCount(0);
    await expect(page.locator('.diagram-list:visible')).toHaveCount(5);
    const folder = process.env.DOCS_FIGURE_SHOTS;
    if (folder) {
      await page.screenshot({
        path: `${folder}/${info.project.use.colorScheme}-${width}-forced.png`,
      });
    }
  },
);
