import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const baseURL = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
test.use({ baseURL });

for (const javaScriptEnabled of [true, false]) {
  test.describe(
    javaScriptEnabled ? 'Benchmark charts' : 'Benchmark charts without JavaScript',
    () => {
      test.use({ javaScriptEnabled, hasTouch: true });
      test(
        'every chart has a keyboard, pointer and touch accessible table',
        async ({ page }, info) => {
          const width = page.viewportSize()!.width < 768 ? 390 : 1440;
          await page.setViewportSize({ width, height: 960 });
          await page.goto('benchmarks/');
          await page.evaluate(() => document.fonts.ready);
          const charts = page.locator('.docs-figure');
          await expect(charts.locator('figure[data-status="ready"]'))
            .toHaveCount(26);
          await expect(page.locator('table[data-columns="11"] tbody tr'))
            .toHaveCount(11);
          expect(
            await page.locator('[data-part="reach"]').first().evaluate((e) =>
              e.getBoundingClientRect().width
            ),
          ).toBeGreaterThan(0);
          const capture = async (name: string) => {
            const folder = process.env.DOCS_BENCHMARK_SCREENSHOTS;
            if (folder) {
              await page.screenshot({
                path: `${folder}/${info.project.use.colorScheme}-${width}-${
                  javaScriptEnabled ? name : 'static-' + name
                }.png`,
                fullPage: true,
              });
            }
          };
          await capture('page');
          for (const chart of await charts.all()) {
            const summary = chart.locator('summary');
            const table = chart.locator('table');
            await summary.press('Enter');
            await expect(table).toBeVisible();
            await summary.press('Space');
            await expect(table).toBeHidden();
            if (width === 390) await summary.tap();
            else await summary.click();
            await expect(table).toBeVisible();
            await summary.press('Enter');
          }
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBe(width);
          if (javaScriptEnabled) {
            // Both Scatter charts hydrate as interactive islands with keyboard and pointer/touch readouts.
            const scatterFields = page.locator(
              'figure[data-chart="scatter"] [data-part="field"]',
            );
            await expect(scatterFields).toHaveCount(2);
            const slider = scatterFields.first().locator(
              'input[data-part="keys"]',
            );
            await expect(slider).toBeAttached();
            await slider.focus();
            await page.keyboard.press('ArrowRight');
            await expect(scatterFields.first().locator('[data-part="readout"]'))
              .toBeVisible();
            await page.keyboard.press('Escape');
            await expect(scatterFields.first().locator('[data-part="readout"]'))
              .toHaveCount(0);
            const secondDot = scatterFields.nth(1).locator('[data-part="point"]').first();
            await secondDot.scrollIntoViewIfNeeded();
            const box = await secondDot.boundingBox();
            expect(box).not.toBeNull();
            if (width === 390) {
              await page.touchscreen.tap(
                box!.x + box!.width / 2,
                box!.y + box!.height / 2,
              );
            } else {
              await page.mouse.move(
                box!.x + box!.width / 2,
                box!.y + box!.height / 2,
              );
            }
            await expect(scatterFields.nth(1).locator('[data-part="readout"]'))
              .toBeVisible();
            await page.evaluate(() => globalThis.scrollTo(0, 0));
            const { violations } = await new AxeBuilder({ page }).analyze();
            expect(violations.map((v) => [v.id, v.nodes[0].failureSummary]))
              .toEqual([]);
            await page.emulateMedia({
              forcedColors: 'active',
              reducedMotion: 'reduce',
            });
            await capture('forced');
            expect(
              await charts.evaluateAll((items) =>
                items.flatMap((item) => item.getAnimations({ subtree: true }))
                  .length
              ),
            ).toBe(0);
            await charts.first().locator('summary').press('Enter');
            await expect(charts.first().locator('table')).toBeVisible();
          }
          await page.setViewportSize({ width: 320, height: 800 });
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBe(320);
        },
      );
    },
  );
}
