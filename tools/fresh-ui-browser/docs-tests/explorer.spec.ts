import { expect, test } from '@playwright/test';
import { expectSquareCorners, preview, setPreviewSize } from './documentation-checks.ts';
test.use({ baseURL: preview });
test.beforeEach(setPreviewSize);
test('each graph node selects one card with working documentation links', async ({ page }) => {
  await page.goto('explore/');
  await expect(page.locator('main button')).toHaveCount(0);
  await expectSquareCorners(page);
  await expect(page.locator('.network')).toHaveCSS('border-top-width', '1px');
  await expect(page.locator('.network')).toHaveCSS('border-top-style', 'solid');
  const graph = page.locator('.network a');
  const card = page.locator('main .preview');
  await expect(card).toHaveCount(1);
  await expect(graph).toHaveCount(54);
  await expect(page.locator('.network a[aria-label="database-drizzle"]')).toHaveAttribute(
    'href',
    new URL('reference/database-drizzle/', preview).pathname,
  );
  await expect(page.locator('.network a[aria-label="database-drizzle-postgres"]')).toHaveAttribute(
    'href',
    new URL('reference/database-drizzle-postgres/', preview).pathname,
  );
  for (const dialect of ['mysql', 'mssql', 'sqlite', 'turso']) {
    await expect(
      page.locator(`.network a[aria-label="database-drizzle-${dialect}"]`),
    ).toHaveAttribute(
      'href',
      new URL(`reference/database-drizzle-${dialect}/`, preview).pathname,
    );
  }
  const targets = new Set<string>();
  for (const node of await graph.all()) {
    await node.locator('.halo').click();
    await expect(card.locator('h2')).toHaveText(
      '@netscript/' + await node.getAttribute('aria-label'),
    );
    await expect(card.locator('p')).not.toBeEmpty();
    await expect(card.locator('a').first()).toHaveAttribute(
      'href',
      (await node.getAttribute('href'))!,
    );
    for (const link of await card.locator('a').all()) {
      targets.add((await link.getAttribute('href'))!);
    }
  }
  for (const path of targets) {
    const url = new URL(path, preview);
    expect(url.origin).toBe(new URL(preview).origin);
    expect(path.startsWith(new URL(preview).pathname)).toBe(true);
    const response = await page.request.get(path);
    expect(response.ok(), path).toBe(true);
    expect(response.url().startsWith(preview), response.url()).toBe(true);
    if (path.includes('#')) {
      expect(await response.text()).toContain(
        'id="' + decodeURIComponent(path.split('#')[1]) + '"',
      );
    }
  }
});
