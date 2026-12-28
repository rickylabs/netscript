import { expect, test } from '@playwright/test';

test.describe('Tactile Orders', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('assets/fresh-ui/preview/?component=orders&theme=tactile');
    await expect(page.locator('html')).toHaveAttribute(
      'data-preview-ready',
      'orders',
    );
    await expect(page.locator('html')).toHaveAttribute(
      'data-component-style',
      'style-tactile',
    );
    await page.evaluate(() => document.fonts.ready);
  });

  test('a single raised surface holds daily sales, two weekly trends and the refund limit', async ({ page }) => {
    const figures = page.locator('.shop-page > .ns-stats-grid');
    await expect(figures).toHaveCSS('box-shadow', /18px 18px 44px/);
    const trends = figures.locator(
      '[data-part=sparkline]:visible [data-chart=trend]',
    );
    await expect(trends).toHaveCount(2);
    await expect(trends.locator('[data-part=dot]')).toHaveCount(2);
    const daily = figures.locator('[data-chart=axes]');
    await expect(daily).toHaveAttribute('data-form', 'area');
    await expect(daily).toHaveCSS('box-shadow', /inset/);
    await expect(daily).toContainText('$13,096');
    await expect(figures.locator('[data-part=blockbars]:visible')).toHaveCount(
      0,
    );
    const refund = figures.locator('.ns-stats-grid__card').last();
    const ring = refund.locator(
      '[data-part=ticks][inert][aria-hidden=true] [data-form=ring]',
    );
    const meter = ring.locator('[role=meter]');
    await expect(meter).toHaveAttribute('aria-valuenow', '1.8');
    await expect(meter).toHaveAttribute('aria-valuemax', '2.5');
    await expect(meter).toHaveAttribute('aria-valuetext', /72%/);
    await expect(refund.locator('.shop-limit')).toHaveText('Limit 2.5%');
    const reach = meter.locator('[data-part=reach]');
    await expect(reach).toBeVisible();
    expect((await reach.boundingBox())!.height).toBeGreaterThan(72);
    await expect(reach).toHaveCSS(
      'mask-image',
      /repeating-conic-gradient\(.*15deg/,
    );
    await expect(meter).toHaveCSS('filter', /drop-shadow/);
    const value = refund.locator('[data-part=value]');
    await expect(value).toHaveText('1.8%');
    const label = (await value.boundingBox())!;
    const dial = (await meter.boundingBox())!;
    expect(Math.abs(label.x + label.width / 2 - dial.x - dial.width / 2))
      .toBeLessThan(2);
    expect(Math.abs(label.y + label.height / 2 - dial.y - dial.height / 2))
      .toBeLessThan(2);
  });

  test('the payment preview keeps the request, choices and receipt together', async ({ page }) => {
    const review = page.getByRole('button', { name: 'Review payments' });
    await review.press('Enter');
    const dialog = page.locator('dialog.shop-reminders');
    await expect(dialog).toHaveAccessibleName('Review payments');
    await expect(dialog.getByRole('status')).toContainText(
      'No email will be sent',
    );
    await expect(dialog.locator('[data-part=intent-id]')).toHaveText('RQ-0182');
    const total = dialog.locator(
      '[data-chart=share] [data-part=centre] strong',
    );
    await expect(total).toHaveText('$18,240.00');
    expect(
      await total.evaluate((el) =>
        el.clientWidth <= el.parentElement!.clientWidth &&
        el.clientHeight <=
          Math.ceil(parseFloat(getComputedStyle(el).lineHeight))
      ),
    ).toBe(true);
    await dialog.getByRole('button', { name: /Atelier Nord/ }).click();
    await expect(dialog.locator('[aria-live=polite]')).toContainText(
      'billing@nord.example',
    );
    await page.keyboard.press('Escape');
    await expect(review).toBeFocused();
    await review.click();
    await dialog.getByLabel('Copy to sender').press('Space');
    await dialog.getByLabel('Include payment link').press('Space');
    await dialog.getByRole('button', { name: 'Simulate 3 emails' }).click();
    await expect(dialog).toHaveAccessibleName('Reminder receipt');
    await expect(dialog.getByRole('heading', { name: 'Reminder receipt' }))
      .toBeFocused();
    await expect(dialog).toContainText('Receipt AC-0182');
    await expect(dialog).toContainText('Payment link omitted');
    await expect(dialog).toContainText('Copy to sender on');
    await expect(dialog.locator('p').filter({ hasText: /@.*\.example/ }))
      .toHaveCount(3);
    await dialog.getByRole('button', { name: 'Back to orders' }).click();
    const receipt = page.getByRole('button', { name: 'View receipt' });
    await expect(receipt).toBeFocused();
    await receipt.click();
    await expect(dialog).toHaveAccessibleName('Reminder receipt');
    await expect(dialog.getByRole('button', { name: 'Simulate 3 emails' }))
      .toHaveCount(0);
  });

  test('a pressed key changes depth without moving its hit target', async ({ page }) => {
    const key = page.getByRole('button', { name: 'New order', exact: true });
    const label = key.locator('[data-part=label]');
    await expect(key).toHaveCSS('height', '48px');
    // Read sRGB channels for both rgb() and color-mix() computed values.
    const fill = () =>
      key.evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((animation) => animation.finished));
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.fillStyle = getComputedStyle(el).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
      });
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      await page.emulateMedia({ reducedMotion });
      await key.hover();
      await expect(key).toHaveCSS('box-shadow', /6px 16px/);
      const hover = await fill();
      const box = await key.boundingBox();
      await page.mouse.down();
      try {
        await expect(key).toHaveCSS('box-shadow', /inset/);
        await expect(key).not.toHaveCSS('box-shadow', /6px 16px/);
        const pressed = await fill();
        expect(pressed[3]).toBe(255);
        for (const channel of [0, 1, 2]) expect(pressed[channel]).toBeLessThan(hover[channel]);
        expect(await key.boundingBox()).toEqual(box);
        await expect(label).toHaveCSS(
          'translate',
          reducedMotion === 'reduce' ? 'none' : '1px 1px',
        );
      } finally {
        await page.mouse.move(0, 0);
        await page.mouse.up();
      }
    }
  });

  test(
    'selection, validation and focus stay visible as the table stacks',
    async ({ page }, info) => {
      const filters = page.getByRole('toolbar', { name: 'Order status' });
      await expect(filters.getByRole('button')).toHaveCount(6);
      await expect(filters.locator('[aria-pressed=true]')).toHaveCSS(
        'box-shadow',
        /inset/,
      );
      await expect(filters.locator('[aria-pressed=false]').first()).not
        .toHaveCSS(
          'box-shadow',
          /inset/,
        );
      const checkbox = page.getByRole('checkbox', { name: 'Select SO-10480' });
      const cells = page.locator('tbody tr').filter({ has: checkbox }).locator(
        'td',
      );
      // A selection shadow on tr::before would add an anonymous cell and shift all six columns.
      const columns = () =>
        cells.evaluateAll((items) =>
          items.map((cell) => {
            const { x, width } = cell.getBoundingClientRect();
            return { x, width };
          })
        );
      const colors = () =>
        cells.evaluateAll((items) => items.map((cell) => getComputedStyle(cell).color));
      const rest = await colors();
      const before = await columns();
      expect(before).toHaveLength(6);
      await checkbox.press('Space');
      const row = page.locator('tbody tr[data-state=selected]');
      await expect(row).toBeVisible();
      expect(await columns()).toEqual(before);
      const selected = await colors();
      expect(selected[1]).not.toEqual(rest[1]);
      expect(selected.slice(2)).toEqual(rest.slice(2));
      const highlight = row.locator('.ns-responsive-table__cell-value').first();
      const field = page.locator('#tracking');
      await field.focus();
      await expect(field).toHaveCSS('height', '52px');
      await expect(field).toHaveCSS('box-shadow', /inset/);
      await expect(field).toHaveCSS('outline-offset', '2px');
      await expect(field).toHaveCSS('outline-width', '2px');
      const indicator = page.locator('.ns-field__control:has(> #discount)');
      const light = () => indicator.evaluate((el) => getComputedStyle(el, '::after').boxShadow);
      expect(await light()).toContain('10px');
      await page.screenshot({
        path: info.outputPath('tactile-orders.png'),
        fullPage: true,
      });
      const phone = info.project.use.viewport!.width === 390;
      if (!phone) {
        const buttons = filters.getByRole('button');
        const first = (await buttons.first().boundingBox())!;
        expect(first.width).toBeLessThan(144);
        expect((await buttons.last().boundingBox())!.y).toBe(first.y);
      }
      for (
        const width of phone ? [390, 320] : [1440, 1280, 1100, 1025, 1024, 800]
      ) {
        await page.setViewportSize({ width, height: 900 });
        expect(
          await highlight.evaluate((el) => getComputedStyle(el, '::before').boxShadow),
        )
          .toContain(
            'inset',
          );
        expect(
          await highlight.evaluate((el) => getComputedStyle(el, '::after').width),
        ).toBe('4px');
        if (phone) {
          const keys = page.locator('.ns-pagination__key:visible');
          const boxes = await keys.evaluateAll((links) =>
            links.map((key) => {
              const { width, height, y } = key.getBoundingClientRect();
              return { width, height, y };
            })
          );
          expect(boxes).toHaveLength(width === 320 ? 5 : 6);
          for (const box of boxes) {
            expect(box).toEqual({ width: 44, height: 44, y: boxes[0].y });
          }
        }
        if (width >= 800) {
          const mark = row.locator('.ns-checkbox__indicator');
          const edge = await highlight.evaluate((el) => {
            const style = getComputedStyle(el, '::after');
            return parseFloat(style.insetInlineStart) + parseFloat(style.width);
          });
          expect(
            (await mark.boundingBox())!.x - (await row.boundingBox())!.x - edge,
          )
            .toBeGreaterThanOrEqual(4);
        }
        expect(
          await filters.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true);
        expect(await page.locator('html').evaluate((el) => el.scrollWidth))
          .toBe(width);
      }
      await page.locator('#discount').fill('');
      expect(await light()).toBe('none');
    },
  );
});

test('Tactile keeps the daily chart configurable without changing Overview', async ({ page }) => {
  const url = 'assets/fresh-ui/preview/?theme=tactile&component=';
  await page.goto(url + 'orders&chart-time=line');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
  await expect(page.locator('.shop-daily [data-chart=axes]')).toHaveAttribute('data-form', 'line');
  await page.goto(url + 'overview');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  await expect(page.locator('[data-chart=axes]').first()).toHaveAttribute('data-form', 'bars');
});

test('Tactile centers the installer link and preserves its raised surface and glow', async ({ page }) => {
  await page.goto('assets/fresh-ui/preview/?component=desktop-update-prompt&theme=tactile');
  const panel = page.locator('.ns-desktop-update-prompt[data-state=manual]');
  const action = panel.getByRole('link', { name: 'Open installer' });
  await expect(action).toHaveCSS('height', '44px');
  await page.evaluate(() => document.fonts.ready);
  const offset = await action.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const ink = text.getBoundingClientRect();
    const pill = el.getBoundingClientRect();
    return Math.abs(ink.y + ink.height / 2 - pill.y - pill.height / 2);
  });
  expect(offset).toBeLessThan(2);
  await expect(panel).toHaveCSS('border-inline-start-width', '1px');
  await expect(panel).toHaveCSS(
    'background-color',
    await page.locator('html').evaluate((el) => getComputedStyle(el).backgroundColor),
  );
  await expect(action).toHaveCSS('box-shadow', /0px 4px 10px/);
  await action.focus();
  await expect(action).toHaveCSS('outline-style', 'solid');
});

test('Tactile keeps disabled controls flat and raises the switch thumb', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/preview/?component=components&theme=tactile',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-preview-ready',
    'components',
  );
  const states = page.locator('.shop-states');
  const flat = states.locator(
    '[data-label=Disabled] :is(.ns-btn,.ns-input,.ns-checkbox__indicator,.ns-switch__track,.ns-switch__thumb)',
  );
  await expect(flat).toHaveCount(7);
  for (const control of await flat.all()) {
    await expect(control).toHaveCSS('box-shadow', 'none');
    await expect(control).toHaveCSS('opacity', '1');
    await expect(control).toHaveCSS('background-image', 'none');
  }
  const invalid = page.locator(
    '.ns-field__control:has(.ns-input-frame > #email)',
  );
  await expect(invalid).toHaveCount(1);
  expect(
    await invalid.evaluate((el) => getComputedStyle(el, '::after').boxShadow),
  ).toContain(
    '10px',
  );
  for (
    const field of await states.locator(
      '[data-label=Disabled] :is(.ns-btn,.ns-input)',
    ).all()
  ) {
    await expect(field).toHaveCSS('border-top-width', '1px');
    await expect(field).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  }
  const disabled = states.locator('[data-label=Disabled] .ns-switch__track');
  await expect(disabled.locator('.ns-switch__thumb')).not.toHaveCSS(
    'background-color',
    await disabled.evaluate((el) => getComputedStyle(el).backgroundColor),
  );
  const track = states.locator('[data-label=Normal] .ns-switch__track');
  await expect(track).toHaveCSS('width', '60px');
  await expect(track).toHaveCSS('height', '34px');
  await expect(track).toHaveCSS('box-shadow', /inset/);
  const thumb = track.locator('.ns-switch__thumb');
  await expect(thumb).toHaveCSS('width', '28px');
  await expect(thumb).toHaveCSS('box-shadow', /10px/);
  const on = (await thumb.boundingBox())!;
  await states.locator('[data-label=Normal] input.ns-switch').press('Space');
  await expect(thumb).not.toHaveCSS('box-shadow', /10px/);
  expect((await thumb.boundingBox())!.x).toBeLessThan(on.x);
});

test('Tactile keeps the snooze menu and time entry usable from the keyboard', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/preview/?component=notification-snooze-menu&theme=tactile',
  );
  const trigger = page.getByRole('button', { name: 'Snooze' });
  await trigger.press('Space');
  const menu = page.getByRole('menu', { name: 'Snooze until' });
  await expect(menu).toHaveCSS('box-shadow', /10px 12px 24px/);
  await menu.getByRole('menuitem', { name: 'Custom time…' }).press('Enter');
  const field = page.getByLabel('Time', { exact: true });
  await expect(field).toHaveCSS('box-shadow', /inset/);
  await field.press('Escape');
  await expect(trigger).toBeFocused();
});

test('Tactile insets the trace and keeps its step text clear of status icons', async ({ page }) => {
  await page.goto('assets/fresh-ui/preview/?component=trace&theme=tactile');
  const trace = page.locator('.ns-trace');
  await expect(trace).toHaveCSS('padding-inline-start', '18px');
  await expect(trace.locator('.ns-trace__header')).toContainText(
    '2 steps · 3.8 s',
  );
  for (const step of await trace.locator('[data-part=line]').all()) {
    const label = await step.locator('[data-part=title]').boundingBox();
    const icon = await step.locator('[data-part=icon]').boundingBox();
    expect(label!.x - icon!.x - icon!.width).toBeGreaterThanOrEqual(8);
  }
  await trace.locator('summary[data-part=collapsible-trigger]').press('Enter');
  await expect(trace.getByText('Order found in Basel.')).toBeVisible();
  await expect(trace.locator('[data-part=collapsible-content]')).toHaveCSS(
    'box-shadow',
    /inset/,
  );
});

test('Tactile styles the filter form, A2UI surface and host frame', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/preview/?component=filter-form&theme=tactile',
  );
  await expect(page.locator('.ns-filter-form__actions')).toHaveCSS(
    'flex-wrap',
    'wrap',
  );
  await expect(page.getByLabel('Filter orders')).toHaveCSS(
    'box-shadow',
    /inset/,
  );
  await page.goto(
    'assets/fresh-ui/preview/?component=a2ui-surface&theme=tactile',
  );
  const surface = page.locator('.ns-a2ui-surface[data-a2ui-state=ready]');
  await expect(surface).toContainText('All services operational');
  expect(
    await surface.evaluate((el) => {
      const css = getComputedStyle(el);
      return css.getPropertyValue('--ns-muted-fg') ===
        css.getPropertyValue('--ns-tactile-text-muted');
    }),
  ).toBe(true);
  await page.goto(
    'assets/fresh-ui/preview/?component=mcp-app-frame&theme=tactile',
  );
  await expect(
    page.locator('.ns-mcp-app-frame[data-mcp-app-state=waiting-resource]'),
  ).toHaveCSS('box-shadow', /10px 12px 24px/);
});
