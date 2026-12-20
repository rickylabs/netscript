import { expect, test } from '@playwright/test';
import { family, open, state } from './page.ts';

const FAMILIES = [
  'button',
  'input',
  'select',
  'checkbox',
  'radio',
  'switch',
  'tabs',
  'menu',
  'dialog',
  'sheet',
  'tooltip',
  'card',
] as const;

/** The families with a left and a bottom side. */
const RAISED = ['button', 'select', 'card'] as const;

for (const id of FAMILIES) {
  test(`${id}: every state`, async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    await expect(family(page, id)).toHaveScreenshot(`${id}.png`);
  });
}

test('select: open', async ({ page, colorScheme }) => {
  await open(page, colorScheme);
  await state(page, 'select', 'open').locator('select').click();
  await expect(state(page, 'select', 'open')).toHaveScreenshot('select-open.png');
});

test('choices and buttons in high contrast', async ({ page, colorScheme, viewport }) => {
  await open(page, colorScheme);
  // Chromium loses the colors of high contrast when a picture is higher than the window.
  await page.setViewportSize({ width: viewport!.width, height: 4000 });
  await page.emulateMedia({ forcedColors: 'active', colorScheme });
  for (const id of ['button', 'input', 'checkbox', 'switch', 'card']) {
    await expect(family(page, id)).toHaveScreenshot(`${id}-forced.png`);
  }
});

for (const id of RAISED) {
  test(`${id}: every state @zoom`, async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    await expect(family(page, id)).toHaveScreenshot(`${id}.png`);
  });
}
