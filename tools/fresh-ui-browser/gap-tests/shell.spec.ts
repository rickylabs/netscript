import process from 'node:process';
import { expect, type Page, test } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const mobile = (width: number | undefined) => (width ?? 1280) <= 1024;

async function hydratedShell(page: Page, query = '') {
  await page.goto('/shell' + query);
  await expect(page.getByLabel('Shell host controls')).toHaveAttribute('data-hydrated', 'true');
  return page.locator('#shell-example');
}

test(
  'server shell no-js: one native navigation tree and nested groups',
  async ({ browser }, info) => {
    const context = await browser.newContext({
      extraHTTPHeaders: info.project.use.extraHTTPHeaders,
      javaScriptEnabled: false,
      viewport: info.project.use.viewport,
    });
    const page = await context.newPage();
    await page.goto(
      `${
        info.project.use.baseURL ??
          'http://127.0.0.1:' + String(process.env.FRESH_UI_GAP_PORT ?? '4187')
      }/shell-static`,
    );
    const shell = page.locator('#static-shell');
    await expect(shell.locator('nav')).toHaveCount(1);
    await expect(shell.locator('aside[data-sidebar]')).toHaveCount(1);
    await expect(shell.locator('details')).toHaveCount(1);
    await expect(shell.locator('a[aria-disabled="true"]')).not.toHaveAttribute('href');
    const overview = shell.getByRole('link', { name: 'Overview' });
    if (mobile(info.project.use.viewport?.width)) {
      // The closed drawer is hidden from first paint, before any island hydrates.
      await expect(overview).toBeHidden();
      await expect(shell.locator('[data-scope="sidebar-toggle"]')).toBeVisible();
    } else {
      await expect(overview).toBeVisible();
      await expect(overview).toHaveAttribute('aria-current', 'page');
      const section = shell.locator('summary.ns-dashboard__nav-group-label');
      await section.press('Enter');
      await expect(shell.getByRole('link', { name: 'Quick start' })).toBeVisible();
      await section.press('Space');
      await expect(shell.getByRole('link', { name: 'Quick start' })).toBeHidden();
    }
    await context.close();
  },
);

test(
  'isolated toggle opens the drawer, moves focus in and Escape returns it',
  async ({ page }, info) => {
    await page.goto('/shell-static');
    const shell = page.locator('#static-shell');
    const toggle = shell.locator('[data-scope="sidebar-toggle"]');
    const sidebar = shell.locator('aside[data-sidebar]');
    await expect(sidebar).toHaveAttribute('data-state', 'rest');
    if (!mobile(info.project.use.viewport?.width)) {
      await expect(toggle).toBeHidden();
      await expect(sidebar).not.toHaveAttribute('inert');
      await expect(shell.getByRole('link', { name: 'Overview' })).toBeVisible();
      return;
    }
    await expect(sidebar).toHaveAttribute('inert', '');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(sidebar).toHaveAttribute('data-state', 'open');
    await expect(sidebar).not.toHaveAttribute('inert');
    await expect(shell.getByRole('link', { name: 'Overview' })).toBeVisible();
    expect(await sidebar.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
    const axe = await new AxeBuilder({ page }).include('#static-shell').analyze();
    expect(axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual(
      [],
    );
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveAttribute('inert', '');
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
    await toggle.click();
    await expect(sidebar).toHaveAttribute('data-state', 'open');
    await shell.locator('[data-sidebar-backdrop]').click({ position: { x: 370, y: 450 } });
    await expect(sidebar).toHaveAttribute('data-state', 'rest');
  },
);

test(
  'following a drawer link closes it and widening releases the drawer',
  async ({ page }, info) => {
    test.skip(!mobile(info.project.use.viewport?.width), 'the drawer exists below 1025px');
    const shell = await hydratedShell(page);
    const toggle = shell.locator('[data-scope="sidebar-toggle"]');
    const sidebar = shell.locator('aside[data-sidebar]');
    await toggle.click();
    await expect(sidebar).toHaveAttribute('data-state', 'open');
    await shell.getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(sidebar).toHaveAttribute('data-state', 'rest');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await expect(sidebar).toHaveAttribute('data-state', 'open');
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(sidebar).toHaveAttribute('data-state', 'rest');
    await expect(sidebar).not.toHaveAttribute('inert');
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
    await expect(shell.getByRole('link', { name: 'Overview' })).toBeVisible();
  },
);

test('floating and inset use actual desktop and mobile geometry', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const shell = await hydratedShell(
    page,
    `?scheme=${info.project.name.startsWith('dark') ? 'dark' : 'light'}`,
  );
  await page.getByRole('button', { name: 'Floating sidebar' }).click();
  const sidebar = shell.locator('aside[data-sidebar]');
  await expect(sidebar).toHaveAttribute('data-variant', 'floating');
  const frame = await shell.boundingBox(), floating = await sidebar.boundingBox();
  expect(floating!.x - frame!.x).toBe(8);
  expect(floating!.y - frame!.y).toBe(8);
  expect(await sidebar.evaluate((node) => getComputedStyle(node).borderRadius)).toBe(
    await sidebar.evaluate((node) =>
      getComputedStyle(node).getPropertyValue('--ns-radius-card').trim()
    ),
  );
  await shell.screenshot({ path: info.outputPath('shell-floating.png') });
  await page.getByRole('button', { name: 'Inset sidebar' }).click();
  await expect(sidebar).toHaveAttribute('data-variant', 'inset');
  expect(
    await shell.locator('.ns-dashboard__main').evaluate((node) => getComputedStyle(node).margin),
  ).toBe('8px');
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole('button', { name: 'Floating sidebar' }).click();
  await shell.locator('[data-scope="sidebar-toggle"]').click();
  await expect(sidebar).toHaveAttribute('data-state', 'open');
  // On mobile the floating panel becomes a full-height edge drawer.
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
  const drawer = await sidebar.boundingBox();
  expect(drawer!.y).toBe(0);
  expect(drawer!.height).toBe(900);
  await page.screenshot({ path: info.outputPath('shell-mobile-floating.png') });
});
