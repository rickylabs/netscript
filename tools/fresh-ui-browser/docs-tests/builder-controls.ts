/** The controls of the theme builder, used the way a person does. */
import { expect, type Locator, type Page } from '@playwright/test';

/** Choose a builder option the way a person does: open its picker, then click its label. */
export async function pick(page: Page, name: string, value: string): Promise<void> {
  const input = page.locator(`[data-builder] input[name="${name}"][value="${value}"]`);
  const choice = page.locator(
    `[data-builder] label:has(> input[name="${name}"][value="${value}"])`,
  );
  // The quick controls and the phone's screen picker mirror the radio groups.
  const list = page.locator(`[data-builder] select[data-choices="${name}"]`)
    .filter({ visible: true }).first();
  if (!(await choice.isVisible()) && await list.count()) {
    // selectOption can act offscreen, leaving the sticky settings over the preview.
    await list.scrollIntoViewIfNeeded();
    await list.selectOption(value);
    return await expect(input).toBeChecked();
  }
  // Open the group, the list and the row around the choice, from the outside in.
  for (const part of await input.locator('xpath=ancestor::details').all()) {
    if (!(await part.evaluate((node) => (node as HTMLDetailsElement).open))) {
      await part.locator('> summary').click();
    }
  }
  if (!(await choice.isVisible())) await page.locator('[data-more-themes]').click();
  await choice.click();
  await expect(input).toBeChecked();
}
/** The field for a code, a link or a theme ID. */
export const codeInput = (page: Page): Locator =>
  page.getByLabel('Theme code, shared link, theme ID or JSON');
/** Paste a code, a link or a theme ID in the field above the settings. */
export async function openCode(page: Page, code: string): Promise<void> {
  if (!(await codeInput(page).isVisible())) {
    await page.getByRole('button', { name: 'Import', exact: true }).click();
  }
  await codeInput(page).fill(code);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
}
/** Show the row of a setting, which opens its group too. */
export async function openRow(page: Page, name: string): Promise<void> {
  const setting = page.locator(`[data-setting="${name}"]`);
  const group = page.locator('[data-group]').filter({ has: setting });
  // A setting that is alone in its group has no row of its own.
  for (const part of [group, ...await setting.locator('> .ns-row').all()]) {
    if (!(await part.evaluate((node) => (node as HTMLDetailsElement).open))) {
      await part.locator('> summary').click();
    }
  }
}
/** The selected theme. */
export const checkedTheme = (page: Page): Locator =>
  page.locator('[data-builder] input[name="theme"]:checked');
/**
 * Move the pointer to a place inside the preview, and click there if asked. On a wide screen the
 * preview is drawn smaller. Playwright leaves that scale out, so this uses the place on the screen.
 */
export async function pointInPreview(page: Page, target: Locator, click = true): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const inside = await target.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2, width: innerWidth };
  });
  const frame = (await page.locator('[data-builder-frame]').boundingBox())!;
  const scale = frame.width / inside.width;
  const [x, y] = [frame.x + inside.x * scale, frame.y + inside.y * scale];
  if (click) await page.mouse.click(x, y);
  else await page.mouse.move(x, y);
}
