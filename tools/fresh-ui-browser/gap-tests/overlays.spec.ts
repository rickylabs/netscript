import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

test.beforeEach(async ({ page }, info) => {
  await page.goto(`/?scheme=${info.project.name.startsWith('dark') ? 'dark' : 'light'}`);
  await expect(page.getByRole('heading', { name: 'Overlay components' })).toBeVisible();
});

test('alert-dialog/native-confirmation', async ({ page }, info) => {
  const trigger = page.getByRole('button', { name: 'Review deletion', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog', { name: 'Delete project?', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true }),
    action = dialog.getByRole('button', { name: 'Delete project', exact: true });
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(action).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(action).toBeFocused();
  await page.locator('#after-context').evaluate((element) => element.focus());
  await expect(action).toBeFocused();
  await page.mouse.click(2, 2);
  await expect(dialog).toBeVisible();
  await action.hover();
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'))
    .toEqual([]);
  await dialog.screenshot({ path: info.outputPath('alert-dialog-local-linux.png') });
  await cancel.focus();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(page.getByLabel('Canceled changes')).toHaveText('1');
  await page.keyboard.press('Space');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(page.getByLabel('Confirmed changes')).toHaveText('1');
});

test('alert-dialog/native-browser-chrome-boundary', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'Review deletion', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog', { name: 'Delete project?', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true }),
    action = dialog.getByRole('button', { name: 'Delete project', exact: true });
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(action).toBeFocused();
  await page.keyboard.press('Tab');
  if (await page.evaluate(() => document.activeElement === document.body)) {
    await page.keyboard.press('Tab');
  }
  await expect(dialog.getByRole('button', { name: 'Peek owner', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  if (await page.evaluate(() => document.activeElement === document.body)) {
    await page.keyboard.press('Shift+Tab');
  }
  await expect(action).toBeFocused();
});
test('alert-dialog/controlled-pending-and-nested-preview', async ({ page }) => {
  await page.getByRole('button', { name: 'Review pending change', exact: true }).click();
  const pending = page.getByRole('alertdialog', { name: 'Pending change', exact: true });
  await expect(pending.getByRole('button', { name: 'Apply pending change', exact: true }))
    .toBeDisabled();
  await pending.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(pending).not.toBeVisible();
  await page.getByRole('button', { name: 'Review deletion', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete project?', exact: true });
  const preview = dialog.getByRole('button', { name: 'Peek owner', exact: true });
  await preview.focus();
  await expect(page.getByRole('region', { name: 'Project owner', exact: true })).toBeVisible();
  await expect(preview).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Project owner', exact: true })).not.toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(preview).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: 'Review fixed change', exact: true }).click();
  const fixed = page.getByRole('alertdialog', { name: 'Fixed change', exact: true });
  await page.keyboard.press('Escape');
  await expect(page.locator('[aria-label="Requested alert open"]')).toHaveText('false');
  expect(await fixed.evaluate((element) => element.matches(':modal'))).toBe(true);
  await fixed.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await fixed.evaluate((element) => element.matches(':modal'))).toBe(true);
});

test('hover-card/focus-preserving-preview', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'Preview NetScript', exact: true }),
    card = page.getByRole('region', { name: 'NetScript team', exact: true });
  await trigger.focus();
  await expect(card).toBeVisible();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('link', { name: 'View team' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Space');
  await expect(card).toBeVisible();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card).not.toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('#after-hover')).toBeFocused();
});

test('hover-card/pointer-transfer-and-visual', async ({ page }, info) => {
  const trigger = page.getByRole('button', { name: 'Preview NetScript', exact: true }),
    card = page.getByRole('region', { name: 'NetScript team', exact: true });
  await trigger.hover();
  await expect(card).toBeVisible();
  await card.hover();
  await card.screenshot({ path: info.outputPath('hover-card-local-linux.png') });
  await card.getByRole('link', { name: 'View team' }).click();
  await expect(page).toHaveURL(/#team$/);
  await expect(card).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('#after-hover')).toBeFocused();
  await expect(card).not.toBeVisible();
});

test('hover-card/touch-disclosure @touch', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'Preview NetScript', exact: true });
  const card = page.getByRole('region', { name: 'NetScript team', exact: true });
  await trigger.tap();
  await expect(card).toBeVisible();
  // Touch activation remains open beyond the pointer-transfer grace interval.
  await page.waitForTimeout(250);
  await expect(card).toBeVisible();
  await card.getByRole('link', { name: 'View team' }).tap();
  await expect(page).toHaveURL(/#team$/);
  await expect(card).toBeVisible();
  await trigger.tap();
  await expect(card).not.toBeVisible();
});

test('hover-card/mouse-click-after-hover-closes', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'Preview NetScript', exact: true });
  const card = page.getByRole('region', { name: 'NetScript team', exact: true });
  await trigger.hover();
  await expect(card).toBeVisible();
  await trigger.click();
  await expect(card).not.toBeVisible();
  await trigger.click();
  await expect(card).toBeVisible();
});

test('context-menu/native-context-region', async ({ page }, info) => {
  const region = page.getByRole('group', { name: 'Order context', exact: true }),
    menu = page.getByRole('menu', { name: 'Order context', exact: true });
  await region.click();
  await expect(menu).not.toBeVisible();
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: 'Open order', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Copy ID', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const bookmarks = menu.getByRole('menuitemcheckbox', { name: 'Show bookmarks', exact: true });
  await expect(bookmarks).toBeFocused();
  await page.keyboard.press('Space');
  await expect(bookmarks).not.toBeChecked();
  await page.keyboard.press('Home');
  await expect(menu.getByRole('menuitem', { name: 'Open order', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'More tools', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const sub = page.getByRole('menu', { name: 'More tools', exact: true });
  await expect(sub.getByRole('menuitem', { name: 'Inspect order', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sub).not.toBeVisible();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();
  await expect(region).toBeFocused();
  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Copy ID', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(menu).not.toBeVisible();
  await expect(region).toBeFocused();
  await expect(page.getByLabel('Context action')).toHaveText('copy');
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('#after-context')).toBeFocused();
  await expect(menu).not.toBeVisible();
  await region.click({ button: 'right', position: { x: 10, y: 10 } });
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'))
    .toEqual([]);
  await menu.screenshot({ path: info.outputPath('context-menu-local-linux.png') });
  await page.locator('#after-context').click();
  await expect(page.locator('#after-context')).toBeFocused();
  await expect(menu).not.toBeVisible();
});

test.describe('a context menu that waits for its app', () => {
  const errors: string[] = [];
  const parts = (page: Page) => ({
    region: page.getByRole('group', { name: 'Late context', exact: true }),
    menu: page.getByRole('menu', { name: 'Late context', exact: true }),
    first: page.getByRole('menuitem', { name: 'First', exact: true }),
    calls: page.getByLabel('Late calls'),
    // The app answers, or opens the menu by itself, without a press on the page.
    answer: () => page.locator('#late-answer').evaluate((button: HTMLElement) => button.click()),
    show: () => page.locator('#late-open').evaluate((button: HTMLElement) => button.click()),
    /** The menu takes what the last pressed pointer does. */
    holds: () =>
      page.locator('[aria-label="Late context"][role="menu"]').evaluate((node) =>
        node.hasPointerCapture(Number(document.body.dataset.pointer))
      ),
  });
  test.beforeEach(async ({ page }) => {
    errors.length = 0;
    page.on('pageerror', ({ message }) => errors.push(message));
    await page.evaluate(() => {
      addEventListener('pointerdown', (event) => {
        document.body.dataset.pointer = `${event.pointerId}`;
      }, true);
      addEventListener('pointerup', (event) => {
        document.body.dataset.up = (event.target as Element).id;
      }, true);
    });
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test('context-menu/an-app-that-answers-while-the-button-is-down', async ({ page }) => {
    const { region, menu, first, calls, answer, holds } = parts(page);
    await region.hover({ position: { x: 60, y: 20 } });
    await page.mouse.down({ button: 'right' });
    await expect(calls).toHaveText('true');
    await expect(menu).toBeHidden();
    // Chromium forgets a button that is down when the page changes, until the mouse moves.
    await region.hover({ position: { x: 61, y: 20 } });
    await answer();
    await expect(first).toBeFocused();
    expect(await holds()).toBe(true);
    await page.mouse.up({ button: 'right' });
    await expect(first).toBeFocused();
    await menu.getByRole('menuitem', { name: 'More', exact: true }).click();
    const inside = page.getByRole('menuitem', { name: 'Inside', exact: true });
    await expect(inside).toBeVisible();
    // The second click is beside the open menu. The app hears nothing, because the menu stays open.
    await region.scrollIntoViewIfNeeded();
    const area = (await region.boundingBox())!;
    const x = Math.ceil(area.x) + 10, y = Math.ceil(area.y) + 10;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'right' });
    expect(await holds()).toBe(true);
    await page.mouse.up({ button: 'right' });
    await expect(first).toBeFocused();
    await expect(inside).toBeHidden();
    await expect(menu).toHaveCSS('left', `${x}px`);
    await expect(menu).toHaveCSS('top', `${y}px`);
    await expect(calls).toHaveText('true');
    // A click beside the menu asks the app to close it.
    await region.click({ position: { x: 4, y: 4 } });
    await expect(calls).toHaveText('true false');
    await answer();
    await expect(menu).toBeHidden();
  });

  test('context-menu/an-app-that-answers-after-the-release', async ({ page }) => {
    const { region, menu, first, calls, answer, holds } = parts(page);
    await region.click({ button: 'right', position: { x: 10, y: 10 } });
    await expect(calls).toHaveText('true');
    await answer();
    await expect(first).toBeFocused();
    expect(await holds()).toBe(false);
    await page.keyboard.press('Escape');
    await answer();
    await expect(menu).toBeHidden();
  });

  test('context-menu/an-app-that-opens-it-again-in-the-same-press', async ({ page }) => {
    const { region, menu, first, calls, answer, show, holds } = parts(page);
    const move = (x: number) => region.hover({ position: { x, y: 20 } });
    await move(60);
    await page.mouse.down({ button: 'right' });
    await answer();
    await expect(first).toBeFocused();
    await page.keyboard.press('Escape');
    await answer();
    await expect(menu).toBeHidden();
    // The press has opened its menu. The next one belongs to the app.
    await move(61);
    await show();
    await expect(first).toBeFocused();
    expect(await holds()).toBe(false);
    await page.keyboard.press('Escape');
    await answer();
    await page.mouse.up({ button: 'right' });
    // The app refuses the press, and then the keyboard asks.
    await move(60);
    await page.mouse.down({ button: 'right' });
    await expect(calls).toHaveText('true false false true');
    await region.focus();
    await page.keyboard.press('Shift+F10');
    await expect(calls).toHaveText('true false false true true');
    await move(61);
    await answer();
    await expect(first).toBeFocused();
    expect(await holds()).toBe(false);
    await page.mouse.up({ button: 'right' });
  });

  for (const system of ['linux', 'windows']) {
    test(`context-menu/an-app-that-refuses-on-${system}`, async ({ page }) => {
      const { region, menu, first, calls, holds } = parts(page);
      // The app hears the next press before anything else on the page does, and opens the menu then.
      await page.evaluate(() =>
        addEventListener('pointerdown', ({ target }) => {
          if (target instanceof HTMLElement && target.id === 'late-open') target.click();
        }, true)
      );
      if (system === 'windows') {
        // Windows sends the event after the release.
        await region.evaluate((node) => {
          const stop = (event: Event) => event.stopPropagation();
          node.addEventListener('contextmenu', stop, { capture: true, once: true });
          addEventListener('mouseup', ({ clientX, clientY }) =>
            node.dispatchEvent(
              new PointerEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX,
                clientY,
                pointerId: Number(document.body.dataset.pointer),
                pointerType: 'mouse',
              }),
            ), { once: true });
        });
      }
      await region.hover({ position: { x: 10, y: 10 } });
      await page.mouse.down({ button: 'right' });
      if (system === 'linux') {
        // No menu opens, so the pointer still belongs to the page.
        await expect(calls).toHaveText('true');
        await page.locator('#late-open').hover();
        expect(await holds()).toBe(false);
      }
      await page.mouse.up({ button: 'right' });
      if (system === 'linux') {
        await expect(page.locator('body')).toHaveAttribute('data-up', 'late-open');
      }
      await expect(calls).toHaveText('true');
      await expect(menu).toBeHidden();
      // The next press keeps its click.
      await page.locator('#late-open').hover();
      await page.mouse.down();
      await expect(first).toBeFocused();
      expect(await holds()).toBe(false);
      await page.mouse.up();
      await expect(page.locator('body')).toHaveAttribute('data-up', 'late-open');
    });
  }
});

test('context-menu/destructive-text-role-and-activation', async ({ page }) => {
  const region = page.getByRole('group', { name: 'Order context', exact: true });
  await region.focus();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Order context', exact: true });
  const action = menu.getByRole('menuitem', { name: 'Delete order', exact: true });
  expect(
    await action.evaluate((element) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ns-destructive-text)';
      element.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(element).color === expected;
    }),
  ).toBe(true);
  const result = await new AxeBuilder({ page }).include(
    '[data-scope="context-menu"][data-part="content"]',
  ).analyze();
  expect(
    result.violations.filter((entry) => entry.impact === 'critical' || entry.impact === 'serious'),
  ).toEqual([]);
  await menu.screenshot({ path: test.info().outputPath('destructive-menu.png') });
  await action.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Context action')).toHaveText('delete');
  await expect(menu).not.toBeVisible();
  await expect(region).toBeFocused();
});
