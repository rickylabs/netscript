import { expect, type Page } from '@playwright/test';
import {
  app,
  button,
  choices,
  chooseTheme,
  expectCode,
  leaveFullSize,
  openBuilder,
  openFullSize,
  openGroup,
  openRow,
  openScreen,
  pick,
  root,
  test,
} from './builder-controls.ts';

const primary = (page: Page) => app(page).locator('main .ns-btn[data-variant=primary]').first();

test('Tactile keeps its raised buttons when the corners change and restores its pills on reset', async ({ page }) => {
  await openBuilder(page);
  await chooseTheme(page, 'Tactile');
  const key = primary(page);
  await expect(key).toHaveCSS('box-shadow', /6px 16px/);
  const radius = await key.evaluate((node) => getComputedStyle(node).borderRadius);
  expect(parseFloat(radius)).toBeGreaterThan(24);
  await pick(page, 'button-corners', 'sharp');
  await expectCode(page, 'ns2_tactile.button-corners-sharp');
  await expect(key).toHaveCSS('border-radius', '0px');
  await expect(key).toHaveCSS('box-shadow', /6px 16px/);
  await page.keyboard.press('Escape');
  await chooseTheme(page, 'Cloud');
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await expect(key).not.toHaveCSS('box-shadow', /6px 16px/);
  await expectCode(page, 'ns2_studio-cloud.button-corners-sharp');
  await chooseTheme(page, 'Tactile');
  await expectCode(page, 'ns2_tactile.button-corners-sharp');
  await expect(key).toHaveCSS('border-radius', '0px');
  await openGroup(page, 'color');
  await button(page, 'Reset 1 change').click();
  await expectCode(page, 'ns2_tactile');
  await expect(key).toHaveCSS('border-radius', radius);
});

test('the theme choice shows the Tactile face even beside a custom button form', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_tactile.buttons-lip');
  await openRow(page, 'buttons');
  const theme = choices(page).locator('.tb-grid input[name^=tb-][value=""]')
    .locator('xpath=..');
  await expect(primary(page)).not.toHaveCSS('box-shadow', /6px 16px/);
  await expect(theme.locator('.ns-btn').first()).toHaveCSS('box-shadow', /6px 16px/);
  await theme.click();
  await expect(primary(page)).toHaveCSS('box-shadow', /6px 16px/);
  await expectCode(page, 'ns2_tactile');
});

test('the preset samples show focus on the chosen button and center their controls', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_tactile.buttons-lip');
  const theme = choices(page).locator('.tb-grid input[value=""] + .tb-cell');
  await openRow(page, 'focus');
  const sample = theme.locator('.tb-focus .ns-btn');
  await expect(sample).toHaveCSS('outline-style', 'solid');
  await expect(sample).toHaveCSS('outline-width', '2px');
  const shadow = await primary(page).evaluate((button) => getComputedStyle(button).boxShadow);
  expect(shadow).not.toBe('none');
  await expect(sample).toHaveCSS('box-shadow', shadow);
  for (const [setting, selector] of [['tabs', '.ns-toggle-group'], ['paging', '.ns-pagination']]) {
    await page.keyboard.press('Escape');
    await openRow(page, setting);
    const control = theme.locator(selector);
    await expect(control).toBeVisible();
    await expect.poll(() =>
      control.evaluate((node) => {
        const part = node.getBoundingClientRect();
        const cell = node.parentElement!.getBoundingClientRect();
        return Math.abs(part.left + part.right - cell.left - cell.right);
      })
    ).toBeLessThan(2);
  }
  await expectCode(page, 'ns2_tactile.buttons-lip');
});

const orders = async (page: Page) => {
  await openBuilder(page, '?preset=ns2_tactile');
  await openScreen(page, 'Orders');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'orders');
};

test('Tactile shows 35 daily values in Orders and keeps only explicit chart choices in a link', async ({ page }) => {
  await orders(page);
  const daily = app(page).locator('.shop-daily [data-chart=axes]');
  await expect(daily).toHaveAttribute('data-form', 'area');
  const path = daily.locator('path[data-path]').first();
  await expect.poll(async () => (await path.getAttribute('d'))?.split('C').length).toBe(35);
  await expectCode(page, 'ns2_tactile');
  await pick(page, 'chart-time', 'line');
  await pick(page, 'chart-curve', 'straight');
  await expect(daily).toHaveAttribute('data-form', 'line');
  await expect(path).toHaveAttribute('d', /^M([^A-Z]+L){34}[^A-Z]+$/);
  const code = 'ns2_tactile.chart-curve-straight.chart-time-line';
  await expectCode(page, code);
  await page.reload();
  await expectCode(page, code);
  await expect(app(page).locator('main [data-chart=axes]').first())
    .toHaveAttribute('data-form', 'line');
  await pick(page, 'chart-time', '');
  await expect(app(page).locator('main [data-chart=axes]').first())
    .toHaveAttribute('data-form', 'bars');
});

test('Escape dismisses the reminder review before leaving the app and the receipt stays local', async ({ page }) => {
  await orders(page);
  await openFullSize(page);
  const view = app(page);
  const review = view.getByRole('button', { name: 'Review payments' });
  const dialog = view.getByRole('dialog');
  await review.press('Enter');
  await expect(dialog).toHaveAccessibleName('Review payments');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(review).toBeFocused();
  await expect(page.locator('.front')).toBeHidden();
  await review.press('Enter');
  await dialog.getByLabel('Copy to sender').press('Space');
  await dialog.getByLabel('Include payment link').press('Space');
  await dialog.getByRole('button', { name: 'Simulate 3 emails' }).press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Reminder receipt' }))
    .toBeFocused();
  await expect(dialog).toContainText('Receipt AC-0182');
  await expect(dialog).toContainText('Payment link omitted');
  await expect(dialog).toContainText('Copy to sender on');
  await dialog.getByRole('button', { name: 'Back to orders' }).press('Enter');
  await expect(view.getByRole('button', { name: 'View receipt' }))
    .toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.front')).toBeVisible();
  await expectCode(page, 'ns2_tactile');
});

test('back to the builder dismisses the app dialog so its controls are editable again', async ({ page }) => {
  await orders(page);
  await openFullSize(page);
  const review = app(page).getByRole('button', { name: 'Review payments' });
  await review.click();
  await expect(app(page).getByRole('dialog')).toBeVisible();
  await leaveFullSize(page);
  await expect(app(page).getByRole('dialog')).toBeHidden();
  await review.click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'buttons');
});

test('the Actions menu takes Escape before the full-size Tactile app', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_tactile');
  await openScreen(page, 'Components');
  await openFullSize(page);
  const view = app(page);
  const actions = view.locator('.shop-still-menu').getByRole('button', { name: 'Actions' });
  const menu = view.getByRole('menu', { name: 'Actions for SO-10479' });
  await actions.press('Enter');
  await expect(menu).toHaveCSS('box-shadow', /6px 6px 12px/);
  await expect(menu).toHaveCSS('border-radius', '24px');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: /Print packing slip/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  await expect(page.locator('.front')).toBeHidden();
  await actions.click();
  await expect(menu).toHaveAttribute('data-state', 'open');
  await expect(view.locator(':popover-open')).toHaveCount(1);
  await leaveFullSize(page);
  await expect(actions).toHaveAttribute('aria-expanded', 'false');
  await expect(view.locator(':popover-open')).toHaveCount(0);
});

test('a Tactile link restores the CLI choices for the app, including its form and charts', async ({ page }) => {
  const code =
    'ns2_tactile.primary-315fcf.sidebar-brand.topbar-brand.button-corners-sharp.chart-curve-straight.chart-time-line.badges-dot';
  await openBuilder(page, '?preset=' + code);
  await expectCode(page, code);
  const view = app(page);
  const key = primary(page);
  await expect(key).toHaveCSS('border-radius', '0px');
  await expect(key).toHaveCSS('box-shadow', /6px 16px/);
  await expect(view.locator('#preview')).toHaveAttribute('data-form-badges', 'dot');
  const dark = await root(page).getAttribute('data-scheme') === 'dark';
  const color = dark ? 'rgb(29, 52, 106)' : 'rgb(49, 95, 207)';
  for (const area of ['sidebar', 'topbar']) {
    await expect(view.locator('.ns-dashboard__' + area)).toHaveCSS('background-color', color);
  }
  await expect(view.locator('main [data-chart=axes]').first()).toHaveAttribute('data-form', 'line');
  await openScreen(page, 'Orders');
  const daily = view.locator('.shop-daily [data-chart=axes]');
  await expect(daily).toHaveAttribute('data-form', 'line');
  await expect(daily.locator('path[data-path]').first()).toHaveAttribute(
    'd',
    /^M([^A-Z]+L){34}[^A-Z]+$/,
  );
  await expectCode(page, code);
});
