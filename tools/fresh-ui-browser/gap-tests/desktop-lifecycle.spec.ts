import { expect, test } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

// Browser proof only: native OS dialogs, notifications and installers are host-owned and are
// never opened here.
const errors: string[] = [];
test.beforeEach(async ({ page }, info) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('dialog', (dialog) => {
    errors.push('unexpected native dialog: ' + dialog.type());
    void dialog.dismiss();
  });
  await page.goto('/desktop-lifecycle?scheme=' + info.project.use.colorScheme);
  await expect(page.getByRole('heading', { name: 'Desktop lifecycle examples' })).toBeVisible();
  // The hydrated island owns the outputs; wait for it before keypresses.
  await expect(page.locator('#desktop-lifecycle')).toHaveAttribute('data-hydrated', 'true');
});
test.afterEach(() => expect(errors).toEqual([]));

test('desktop-dialog/request-intents', async ({ page }) => {
  const buttons = page.locator('#dialog-requests [data-part="root"]').first().locator('button');
  await expect(buttons).toHaveText(['alert', 'confirm', 'prompt']);
  const emitted: string[] = [];
  await buttons.first().focus();
  for (const [index, kind] of ['alert', 'confirm', 'prompt'].entries()) {
    await expect(buttons.nth(index)).toBeFocused();
    await page.keyboard.press(index % 2 ? 'Space' : 'Enter');
    emitted.push(kind + ':Save changes before closing?:Draft');
    await expect(page.getByLabel('Dialog requests emitted')).toHaveText(emitted.join('|'));
    if (index < 2) await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Shift+Tab');
  await expect(buttons.nth(1)).toBeFocused();
  await expect(page.getByLabel('Dialog results emitted')).toHaveText('');
  const disabled = page.locator('#dialog-requests [data-state="disabled"] button');
  await expect(disabled).toHaveCount(3);
  for (const button of await disabled.all()) await expect(button).toBeDisabled();
});

test('desktop-dialog/surface-results', async ({ page }) => {
  const results = page.getByLabel('Dialog results emitted');
  const alert = page.getByRole('dialog', { name: 'Export finished' });
  await expect(alert).toHaveAttribute('open', '');
  await expect(alert).toHaveAccessibleDescription('The report was saved to Downloads.');
  await alert.getByRole('button', { name: 'OK' }).focus();
  await page.keyboard.press('Enter');
  await expect(results).toHaveText('alert');
  await page.keyboard.press('Escape');
  await expect(results).toHaveText('alert|alert');

  const confirm = page.getByRole('dialog', { name: 'Discard changes?' }).first();
  await confirm.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Enter');
  await expect(results).toHaveText('alert|alert|confirm:false');
  await page.keyboard.press('Tab');
  await expect(confirm.getByRole('button', { name: 'Discard' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(results).toHaveText('alert|alert|confirm:false|confirm:true');
  await page.keyboard.press('Shift+Tab');
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(results).toHaveText('alert|alert|confirm:false|confirm:true|confirm:false');

  const prompt = page.getByRole('dialog', { name: 'Rename project' });
  const input = prompt.getByRole('textbox', { name: 'Choose a name for the copy.' });
  await expect(input).toHaveValue('Northwind');
  await input.fill('Northwind copy');
  await input.press('Enter');
  await expect(results).toHaveText(/\|prompt:Northwind copy$/);
  await input.press('Escape');
  await expect(results).toHaveText(/\|prompt:Northwind copy\|prompt:null$/);
  await page.keyboard.press('Tab');
  await expect(prompt.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(prompt.getByRole('button', { name: 'Rename' })).toBeFocused();

  const disabled = page.locator('#surface-disabled');
  await expect(disabled.locator('[data-part="root"]')).toHaveAttribute('data-state', 'disabled');
  for (const button of await disabled.getByRole('button').all()) {
    await expect(button).toBeDisabled();
  }
  await expect(page.getByLabel('Dialog requests emitted')).toHaveText('');
});

test('desktop-notification/explicit-request', async ({ page }) => {
  const requested = page.getByLabel('Notifications requested');
  await expect(requested).toHaveText('');
  const action = page.locator('#notification-action').getByRole('button', { name: 'View' });
  await action.focus();
  await page.keyboard.press('Enter');
  await expect(requested).toHaveText('Build complete:build');
  await page.keyboard.press('Space');
  await expect(requested).toHaveText('Build complete:build|Build complete:build');
  await expect(page.locator('#notification-read-only').getByRole('button')).toHaveCount(0);
  await expect(page.locator('#notification-disabled').getByRole('button')).toBeDisabled();
  await page.keyboard.press('Tab');
  await expect(page.locator('#update-automatic').getByRole('button')).toBeFocused();
});

test('update-prompt/branch-actions', async ({ page }) => {
  const restart = page.locator('#update-automatic').getByRole('button', { name: 'Restart now' });
  await restart.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Restarts requested')).toHaveText('1');
  await expect(page.locator('#update-passive').getByRole('button')).toHaveCount(0);
  const installer = page.locator('#update-manual').getByRole('link', { name: 'Open installer' });
  await expect(installer).toHaveAttribute('href', 'https://example.com/northwind-setup.exe');
  await expect(installer).toHaveAttribute('rel', 'noreferrer noopener');
  await page.keyboard.press('Tab');
  await expect(installer).toBeFocused();
  for (const id of ['#update-automatic', '#update-passive', '#update-manual']) {
    await expect(page.locator(id).getByRole('status')).toBeVisible();
  }
});

test('desktop lifecycle has no serious accessibility violations and no page overflow', async ({ page }) => {
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual(
    [],
  );
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const kind of ['alert', 'confirm', 'prompt']) {
    const box = await page.locator('#surface-' + kind + ' dialog').boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(400);
  }
});
