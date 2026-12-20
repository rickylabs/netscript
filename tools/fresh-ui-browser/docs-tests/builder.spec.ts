import { expect, type Page, test } from '@playwright/test';
import { openCode, openRow, pick, pointInPreview } from './builder-controls.ts';

const code = (page: Page) => page.locator('[data-preset-code]');
const preview = (page: Page) => page.frameLocator('[data-component-preview]').locator('html');
const row = (page: Page, name: string) => page.locator(`[data-setting="${name}"]`);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  Object.assign(page, { errors });
});
test.afterEach(({ page }) => {
  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

test('undo, redo and reset go through every change', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
  for (const name of ['Undo', 'Redo', 'Reset']) {
    await expect(button(name)).toHaveAttribute('aria-disabled', 'true');
  }
  await pick(page, 'theme', 'studio-cloud');
  await openRow(page, 'primary');
  await page.locator('label').filter({ has: page.locator('input[value="#7c3aed"]') }).click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-7c3aed');
  await pick(page, 'icons', 'sharp');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-7c3aed.icons-sharp');
  await button('Undo').click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-7c3aed');
  await button('Undo').click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud');
  await expect(page.locator('[data-color-field="primary"]')).toHaveValue('');
  await button('Undo').click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  // The last step leaves the focus where it is, so the keyboard can go on.
  await expect(button('Undo')).toBeFocused();
  await expect(button('Undo')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  for (let step = 0; step < 3; step++) await button('Redo').click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-7c3aed.icons-sharp');
  await expect(preview(page)).toHaveAttribute('data-icons', 'sharp');
  await button('Reset').click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-utility');
  // Reset is a step too.
  await button('Undo').click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-7c3aed.icons-sharp');
});

test('a drag in the color picker is one step', async ({ page }) => {
  await openRow(page, 'primary');
  const picker = page.getByLabel('Brand: color picker');
  await picker.evaluate((input: HTMLInputElement) => {
    for (const value of ['#101010', '#20a020', '#3050f0']) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(code(page)).toHaveValue('ns2_studio-utility.primary-3050f0');
  const undo = page.getByRole('button', { name: 'Undo' }).first();
  await undo.click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await expect(undo).toHaveAttribute('aria-disabled', 'true');
});

test('a lock keeps its value through another theme and shuffle', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  const brand = page.getByRole('button', { name: 'Lock: Brand', exact: true });
  const own = await page.getByLabel('Brand: color picker').inputValue();
  // With a mouse, the lock shows with the pointer or the focus. On a touch screen it always shows.
  await row(page, 'primary').hover();
  await brand.click();
  await expect(brand).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await expect(brand).toHaveCSS('opacity', '1');
  // The color of Studio Cloud stays although the next theme has another one.
  await pick(page, 'theme', 'studio-signal');
  await expect(code(page)).toHaveValue(`ns2_studio-signal.primary-${own.slice(1)}`);
  const shuffle = page.getByRole('button', { name: 'Shuffle' }).filter({ visible: true });
  let before = await code(page).inputValue();
  for (let round = 0; round < 4; round++) {
    await shuffle.click();
    await expect(code(page)).not.toHaveValue(before);
    before = await code(page).inputValue();
    expect(before).toContain(`.primary-${own.slice(1)}`);
  }
  // With every part locked, shuffle says why nothing changes.
  for (const name of ['theme', 'primary-dark', 'icons']) {
    // The lock of the theme is in the header of its group, also while the group is closed.
    if (name !== 'theme') await openRow(page, name);
    await (name === 'theme' ? page.locator('.ns-group-frame') : row(page, name)).hover();
    await page.locator(`[data-lock="${name}"]`).click();
  }
  await shuffle.click();
  await expect(page.locator('[data-builder-status]')).toContainText('Every setting is locked');
  await expect(code(page)).toHaveValue(before);
});

test('a lock also holds against an own color, another theme id and an earlier code', async ({ page }) => {
  const dark = page.getByLabel('Brand in dark mode: color picker');
  const lock = async (name: string) => {
    await openRow(page, name);
    await page.locator(`[data-lock="${name}"]`).click();
  };
  // The color for dark mode follows from this brand color, until the lock writes it down.
  await openCode(page, 'ns2_studio-cloud.primary-b91c1c');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-b91c1c');
  const kept = await dark.inputValue();
  await lock('primary-dark');
  await openRow(page, 'primary');
  await page.locator('label').filter({ has: page.locator('input[value="#7c3aed"]') }).click();
  const expected = `.primary-7c3aed.primary-dark-${kept.slice(1)}`;
  await expect(code(page)).toHaveValue(`ns2_studio-cloud${expected}`);
  await pick(page, 'theme', 'studio-signal');
  await expect(code(page)).toHaveValue(`ns2_studio-signal${expected}`);
  // A theme id names no colors, so a locked one stays as it looks.
  await page.locator('[data-reset]').click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  const brand = await page.getByLabel('Brand: color picker').inputValue();
  await lock('primary');
  await pick(page, 'icons', 'sharp');
  await openCode(page, 'studio-cloud');
  await expect(code(page)).toHaveValue(
    `ns2_studio-cloud.primary-${brand.slice(1)}.icons-sharp`,
  );
  // An earlier code that names the first icon set selects it.
  const earlier = btoa(JSON.stringify({ version: 1, theme: 'bloom', iconLibrary: 'lucide' }))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  await openCode(page, `ns1_${earlier}`);
  await expect(code(page)).toHaveValue(`ns2_bloom.primary-${brand.slice(1)}`);
});

test('shortcuts work in the builder and not in a text field', async ({ page }) => {
  await page.locator('[data-builder] input[name="theme"]:checked').focus();
  await page.keyboard.press('r');
  await expect(code(page)).not.toHaveValue('ns2_studio-utility');
  const shuffled = await code(page).inputValue();
  await page.keyboard.press('Control+z');
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await page.keyboard.press('Control+Shift+z');
  await expect(code(page)).toHaveValue(shuffled);
  const scheme = await page.locator('[data-builder]').getAttribute('data-scheme');
  await page.keyboard.press('d');
  await expect(preview(page)).toHaveAttribute('data-scheme', scheme === 'dark' ? 'light' : 'dark');
  const find = page.getByRole('searchbox', { name: 'Find a setting' });
  await find.focus();
  await page.keyboard.type('rd');
  await expect(find).toHaveValue('rd');
  await expect(code(page)).toHaveValue(shuffled);
  // Outside the builder the keys belong to the page.
  await page.locator('h1').click();
  await page.keyboard.press('r');
  await expect(code(page)).toHaveValue(shuffled);
});

test('one group is open after the first click, and its header stays in place', async ({ page }) => {
  const group = (name: string) => page.locator(`[data-group="${name}"]`);
  await expect(group('theme')).toHaveAttribute('open', '');
  await expect(group('color')).toHaveAttribute('open', '');
  const header = group('details').locator('> summary');
  await header.scrollIntoViewIfNeeded();
  const top = (await header.boundingBox())!.y;
  await header.click();
  await expect(group('details')).toHaveAttribute('open', '');
  await expect(group('theme')).not.toHaveAttribute('open');
  await expect(group('color')).not.toHaveAttribute('open');
  const moved = Math.abs((await header.boundingBox())!.y - top);
  const room = await page.evaluate(() => scrollY > 0);
  // At the top of the page there is nothing left to scroll.
  if (room) expect(moved).toBeLessThan(2);
  // A closed group shows its value and what is changed.
  await pick(page, 'icons', 'geometric');
  await header.click();
  await expect(group('details')).not.toHaveAttribute('open');
  await expect(header).toContainText('Geometric');
  await expect(header).toContainText('1 changed');
});

test('search shows matching settings and puts the panel back', async ({ page }) => {
  const find = page.getByRole('searchbox', { name: 'Find a setting' });
  const result = page.locator('[data-find-result]');
  const theme = (id: string) => page.locator(`label:has(> input[name="theme"][value="${id}"])`);
  await find.fill('icon');
  await expect(result).toHaveText('1 setting found.');
  await expect(page.getByRole('radio', { name: /Sharp/ })).toBeVisible();
  await expect(page.locator('[data-group="color"]')).toBeHidden();
  // A theme from the closed list, found by its name.
  await find.fill('bloom');
  await expect(theme('bloom')).toBeVisible();
  await expect(theme('studio-utility')).toBeHidden();
  await theme('bloom').click();
  await expect(code(page)).toHaveValue('ns2_bloom');
  await find.fill('colour');
  await expect(row(page, 'primary')).toBeVisible();
  await find.fill('zebra');
  await expect(result).toHaveText('No setting matches "zebra".');
  await find.press('Escape');
  await expect(find).toHaveValue('');
  await expect(result).toBeEmpty();
  await expect(theme('studio-utility')).toBeVisible();
  await expect(theme('bloom')).toBeHidden();
  await expect(page.locator('[data-more-themes]')).toContainText('Bloom');
  await expect(page.locator('[data-group="details"]')).not.toHaveAttribute('open');
});

test('copy takes the command that is shown, the code and the link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await openCode(page, 'ns2_studio-ledger.icons-minimal');
  await expect(code(page)).toHaveValue('ns2_studio-ledger.icons-minimal');
  const command = page.getByRole('button', { name: /Copy command|Copied/ }).filter({
    visible: true,
  });
  await command.click();
  await expect(command).toHaveText('Copied');
  expect(await clipboard()).toMatch(
    /^deno run .* init my-app --from shop --yes --preset ns2_studio-ledger\.icons-minimal$/,
  );
  await expect(command).toHaveText('Copy command', { timeout: 5_000 });
  for (
    const [use, text] of [
      ['existing', /^deno run .* ui:apply --preset ns2_studio-ledger\.icons-minimal$/],
      ['agent', /^Create a NetScript app[^]*fresh-ui-theme-studio-ledger\/DESIGN\.md/],
    ] as const
  ) {
    await page.locator(`label:has(> input[name="use"][value="${use}"])`).click();
    await expect(page.locator('[data-command-for]').filter({ visible: true })).toHaveCount(
      1,
    );
    await command.click();
    await expect.poll(clipboard).toMatch(text);
  }
  await page.getByRole('button', { name: 'Copy code' }).click();
  await expect.poll(clipboard).toBe('ns2_studio-ledger.icons-minimal');
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect.poll(clipboard).toBe(page.url());
});

test('every pair of colors can be listed without an own color', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const list = page.locator('[data-pairs]');
  await expect(list).toContainText('All colors readable');
  await list.locator('> summary').click();
  const rows = list.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  expect(requests.some((url) => /\/brand-panel-[^/]+\.js$/.test(url))).toBe(true);
  // The roles with the same two colors open with the keyboard and on a touch screen too.
  const more = list.locator('tbody details').first();
  await more.locator('summary').press('Enter');
  await expect(more.locator('code').first()).toBeVisible();
  const ratios = await rows.evaluateAll((items) =>
    items.map((item) =>
      [...item.querySelectorAll('td')].slice(2).map((cell) => parseFloat(cell.textContent!))
    )
  );
  expect(ratios.length).toBeGreaterThan(10);
  for (const [ratio, minimum] of ratios) expect(ratio).toBeGreaterThanOrEqual(minimum);
  // The list follows the theme and the mode of the preview.
  const text = await list.locator('tbody').textContent();
  await pick(page, 'theme', 'studio-workshop');
  await page.locator('[data-group="color"] > summary').click();
  await expect(list.locator('tbody')).not.toHaveText(text!);
  const scheme = await page.locator('[data-builder]').getAttribute('data-scheme');
  const other = scheme === 'dark' ? 'light' : 'dark';
  await page.locator(`label:has(> input[name="scheme"][value="${other}"])`).click();
  await expect(list).toContainText(`The list shows ${other} mode.`);
});

test('the preview shows the desktop layout, and the command stays free', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('1280'), 'A phone shows the layout of a phone.');
  const inside = () => preview(page).evaluate((html) => html.clientWidth);
  const frame = page.locator('[data-builder-frame]');
  const view = page.locator('.ns-builder__window');
  expect(await inside()).toBeGreaterThanOrEqual(1040);
  const [drawn, box] = [(await frame.boundingBox())!, (await view.boundingBox())!];
  expect(Math.abs(drawn.width - box.width)).toBeLessThanOrEqual(3);
  expect(Math.abs(drawn.height - box.height)).toBeLessThanOrEqual(3);
  // A click lands on the right place although the page inside is drawn smaller.
  const inner = page.frameLocator('[data-component-preview]');
  await pointInPreview(page, inner.getByRole('link', { name: 'Components' }).first());
  await expect(preview(page)).toHaveAttribute('data-preview-ready', 'components');
  await page.locator('label:has(> input[name="width"][value="phone"])').click();
  await expect.poll(inside).toBeLessThanOrEqual(390);
  await expect(frame).toHaveCSS('scale', '1');
  // While a long panel scrolls, the preview stays in view and ends above the command.
  await page.locator('[data-more-themes]').click();
  await openRow(page, 'primary');
  for (const y of [300, 700, 1100, 4000]) {
    await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y);
    const stage = (await page.locator('.ns-builder__stage').boundingBox())!;
    const command = (await page.locator('#ns-command').boundingBox())!;
    expect(stage.y + stage.height, `at ${y}`).toBeLessThanOrEqual(command.y);
  }
});

test('on a phone the preview comes first and stays above the settings', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('390'), 'A desktop shows both side by side.');
  // The order of the page is the order on the screen, also for the keyboard and screen readers.
  const order = await page.locator('[data-builder]').evaluate((root) =>
    ['#ns-preview', '#ns-settings', '#ns-command', '.ns-builder__bar'].map((selector) => {
      const node = root.querySelector(selector)!;
      return [...root.querySelectorAll('*')].indexOf(node);
    })
  );
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  const summary = page.locator('[data-pick="primary"] > summary');
  await summary.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await summary.click();
  const field = page.getByLabel('Brand: color value');
  await field.focus();
  const [stage, input, bar] = await Promise.all(
    [page.locator('.ns-builder__window'), field, page.locator('.ns-builder__bar')]
      .map((part) => part.boundingBox()),
  );
  const header = (await page.locator('.docs-topbar').boundingBox())!;
  const shown = stage!.y + stage!.height - header.height;
  expect(shown).toBeGreaterThan(150);
  // The preview and the bar leave at least half of the screen to the settings.
  expect(bar!.y - stage!.y - stage!.height).toBeGreaterThan(page.viewportSize()!.height / 2);
  expect(input!.y).toBeGreaterThanOrEqual(stage!.y + stage!.height);
  expect(input!.y + input!.height).toBeLessThanOrEqual(bar!.y);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
});

test(
  'controls have names, and targets have the size for a finger on a phone',
  async ({ page }, info) => {
    await openRow(page, 'primary');
    const controls = await page.locator('[data-builder]').evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>(
        'button, summary, a[href], label:has(> input[type="radio"])',
      )]
        .filter((node) => node.checkVisibility() && !node.closest('.ns-jump, .ns-heading-anchor'))
        .map((node) => {
          const { width, height } = node.getBoundingClientRect();
          const name = node.getAttribute('aria-label') ?? node.textContent!.trim();
          return { name, width: Math.round(width), height: Math.round(height) };
        })
    );
    expect(controls.filter(({ name }) => !name)).toEqual([]);
    const least = info.project.name.endsWith('390') ? 40 : 24;
    expect(controls.filter(({ width, height }) => width < least || height < least)).toEqual([]);
  },
);
