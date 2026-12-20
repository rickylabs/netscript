import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const sizes = {
  cupertino: {
    height: 1366,
    boxes: {
      '.ns-dashboard__sidebar': [16, 16, 248, 1334],
      '.nw-heading': [288, 34, 968, 62],
      '.nw-tools': [288, 114, 968, 32],
      '.nw-metrics': [288, 164, 968, 170],
      '.ns-stats-grid__sparkline': [305, 291, 199, 28],
      '.nw-table': [288, 352, 968, 362],
      '.nw-table tbody tr': [296, 395, 952, 52],
      '.nw-order': [288, 732, 582, 600],
      '.ns-alert': [884, 732, 372, 138],
    },
  },
  tonal: {
    height: 1876,
    boxes: {
      '.nw-heading': [104, 108, 1144, 74],
      '.ns-stats-grid__card': [104, 210, 380, 210],
      '.ns-stats-grid__sparkline': [128, 344, 332, 56],
      '.nw-tools': [104, 448, 1144, 48],
      '.nw-table tbody tr': [104, 552, 1144, 72],
      '.nw-order': [104, 1082, 728, 646],
      '.nw-details aside': [848, 1082, 400, 662],
      '.ns-action-bar': [542, 1780, 292, 64],
    },
  },
} as const;

async function open(page: Page, theme: keyof typeof sizes, scheme: string, width: number) {
  const desktop = width === 1280;
  await page.setViewportSize({ width, height: desktop ? sizes[theme].height : 844 });
  const url = new URL(
    '../test-results/northwind/' + theme + '-' + scheme + '.html',
    import.meta.url,
  );
  if (desktop && theme === 'cupertino') url.searchParams.set('window', 'macos');
  await page.goto(url.href);
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await expect(
    page.locator(
      '.ns-plot [data-part=series][data-kind=' + (theme === 'tonal' ? 'area' : 'line') + ']',
    ),
  ).toHaveCount(theme === 'tonal' ? 1 : 4);
}

for (const theme of ['cupertino', 'tonal'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1280, 390]) {
      test([theme, scheme, width].join(' '), async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (err) => errors.push(err.message));
        await open(page, theme, scheme, width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        if (width === 1280) {
          for (const [selector, box] of Object.entries(sizes[theme].boxes)) {
            const measured = await page.locator(selector).first().boundingBox();
            expect(measured, selector).not.toBeNull();
            const actual = [measured!.x, measured!.y, measured!.width, measured!.height];
            expect(actual.map(Math.round), selector).toEqual(box);
          }
        } else {
          await expect(page.locator('.nw-table thead')).toBeHidden();
          const track = page.getByRole('toolbar', { name: 'Fulfilment' });
          await expect(track.getByRole('button', { name: /Refunded/ })).toBeInViewport({
            ratio: 1,
          });
          expect(await track.evaluate((node) => node.scrollWidth - node.clientWidth))
            .toBeLessThanOrEqual(1);
          const search = page.getByRole('searchbox', { name: 'Search orders', exact: true });
          const icon = search.locator('..').locator('[data-part=icon-start]');
          await expect(icon).toBeVisible();
          // An opaque input can cover a visible icon. Check the actual paint order.
          expect(
            await icon.evaluate((node) => {
              const { x, y, width, height } = node.getBoundingClientRect();
              node.style.pointerEvents = 'auto';
              try {
                return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
              } finally {
                node.style.removeProperty('pointer-events');
              }
            }),
          ).toBe(true);
          const rows = page.locator('.nw-table tbody tr');
          for (const row of await rows.all()) {
            expect((await row.boundingBox())!.height).toBeLessThanOrEqual(128);
            await expect(row.locator('td:visible')).toHaveCount(8);
            const targets = row.locator('.nw-pick, .nw-link, button.ns-btn');
            await expect(targets).toHaveCount(3);
            expect(
              await targets.evaluateAll((nodes) =>
                nodes.every((node) => {
                  const { width, height } = node.getBoundingClientRect();
                  return width >= 44 && height >= 44;
                })
              ),
            ).toBe(true);
          }
        }
        // The Tonal desktop frame has the tracking field focused.
        if (theme === 'tonal' && width === 1280) {
          await page.getByLabel('Tracking number').evaluate((input) =>
            (input as HTMLInputElement).focus({ preventScroll: true })
          );
        }
        const name = [theme, scheme, width].join('-') + '.png';
        await page.screenshot({
          path: fileURLToPath(new URL('../test-results/northwind/' + name, import.meta.url)),
          fullPage: true,
          animations: 'disabled',
          caret: 'hide',
        });
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual(
          [],
        );
        if (width === 390) {
          const editor = page.locator('.nw-order');
          await expect(editor).toBeHidden();
          const summary = page.getByRole('button', { name: /Edit SO-10480 ·/ });
          await summary.click();
          await expect(editor).toBeVisible();
          await page.mouse.move(0, 0);
          await page.screenshot({
            animations: 'disabled',
            caret: 'hide',
            path: fileURLToPath(
              new URL(
                '../test-results/northwind/' + theme + '-' + scheme + '-editor.png',
                import.meta.url,
              ),
            ),
            fullPage: true,
          });
          await page.getByRole('button', { name: /Hide SO-10480/ }).click();
          await expect(editor).toBeHidden();
          await page.getByRole('button', { name: 'Load more' }).click();
          await expect(page.locator('.nw-table tbody tr')).toHaveCount(6);
          await page.getByRole('button', { name: 'SO-10477', exact: true }).click();
          await expect(editor.getByRole('heading')).toHaveText('Order SO-10477');
          await page.getByRole('button', { name: 'Show order updates' }).click();
          await expect(page.getByRole('complementary', { name: 'Order updates' })).toBeVisible();
          await expect(editor).toBeHidden();
        }
        expect(errors).toEqual([]);
      });
    }
  }

  test(theme + ' trend fits the registry card without the Orders stylesheet', async ({ page }) => {
    await open(page, theme, 'light', 1280);
    await page.locator('#example-layout').evaluate((style) => style.remove());
    const card = page.locator('.ns-stats-grid__card').first();
    const slot = card.locator('[data-part=sparkline]');
    const plot = slot.locator('.ns-plot');
    await card.evaluate((node) => node.style.setProperty('--ns-deco-sparkline', '0'));
    await expect(slot).toBeHidden();
    await card.evaluate((node) => node.style.setProperty('--ns-deco-sparkline', '1'));
    await expect(slot).toBeVisible();
    await expect(slot).toHaveAttribute('inert', '');
    await expect(slot).toHaveAttribute('aria-hidden', 'true');
    await expect(plot).toHaveCSS('height', theme === 'tonal' ? '56px' : '28px');
    await expect(plot.locator('[data-part=series]')).toBeVisible();
    await expect(plot.locator('[data-part=header]')).toBeHidden();
    await expect(plot.locator('[data-part=axis-x]')).toBeHidden();
    await expect(plot.locator('[data-part=data]')).toBeHidden();
    const ink = await plot.evaluate((node) => {
      const style = getComputedStyle(node);
      return ['--ns-chart-1', '--ns-tone-text'].map((key) => style.getPropertyValue(key).trim());
    });
    expect(ink[0]).toBeTruthy();
    expect(ink[0]).toEqual(ink[1]);
  });

  test(
    theme + ' edits the right order after a filter, a sort and a selection',
    async ({ page }) => {
      await open(page, theme, 'light', 1280);
      const rows = page.locator('.nw-table tbody tr');
      const search = page.getByRole('searchbox', { name: /^Search orders/ });
      await search.fill('Jonas');
      await expect(rows).toHaveCount(2);
      await search.fill('');
      await page.getByRole('button', { name: 'Sort oldest first' }).click();
      await expect(rows.first()).toContainText('SO-10477');
      await page.getByRole('checkbox', { name: 'Select SO-10479' }).focus();
      await page.keyboard.press('Space');
      await expect(page.locator('.nw-order h2')).toHaveText('Order SO-10479');
      await page.locator('.nw-table .nw-link').filter({ hasText: 'SO-10480' }).click();
      const form = page.locator('.nw-order');
      await form.getByRole('button', { name: /save changes/i }).click();
      await expect(form.getByLabel('Discount code')).toBeFocused();
      await form.getByLabel('Discount code').fill('');
      await form.getByLabel('Internal note').fill('Leave with concierge');
      await form.getByRole('switch', { name: /Mark as priority/ }).click();
      await form.getByRole('button', { name: /save changes/i }).click();
      await expect(form.getByRole('status')).toHaveText('Changes saved.');
      await form.getByLabel('Internal note').fill('Discard me');
      await form.getByRole('button', { name: 'Cancel' }).click();
      await expect(form.getByLabel('Internal note')).toHaveValue('Leave with concierge');
      await expect(form.getByRole('switch', { name: /Mark as priority/ })).toBeChecked();
      await page.getByRole('button', { name: /Review orders/i }).click();
      await expect(rows).toHaveCount(3);
      await expect(page.locator('.nw-table .ns-badge').first()).toHaveText('Awaiting payment');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export', exact: true }).click(),
      ]);
      const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
      expect(exported.map((o: { state: string }) => o.state)).toEqual([
        'waiting',
        'waiting',
        'waiting',
      ]);
    },
  );

  test(theme + ' creates an order on a phone', async ({ page }) => {
    await open(page, theme, 'dark', 390);
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(page.locator('.ns-dashboard__sidebar')).toBeInViewport();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^New order$/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Customer').fill('Jane Doe');
    await dialog.getByLabel('Email').fill('jane@example.org');
    await dialog.getByRole('button', { name: 'Create order' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.nw-order h2')).toHaveText('Order SO-10483');
    await expect(page.locator('.nw-table tbody tr').first()).toContainText('Jane Doe');
  });
}
