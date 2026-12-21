import { AA_TEXT_CONTRAST, contrastRatio } from '../../docs-site/contrast.ts';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { codeInput, openCode, openRow, pick, pointInPreview } from './builder-controls.ts';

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
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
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
  const picker = page.getByLabel('Brand color: picker');
  await picker.evaluate((input: HTMLInputElement) => {
    for (const value of ['#101010', '#20a020', '#3050f0']) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(code(page)).toHaveValue('ns2_studio-utility.primary-3050f0');
  const undo = page.getByRole('button', { name: 'Undo' }).filter({ visible: true }).first();
  await undo.click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await expect(undo).toHaveAttribute('aria-disabled', 'true');
});

test('a lock keeps its value through another theme and shuffle', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  const brand = page.getByRole('button', { name: 'Lock: Brand color', exact: true });
  const own = await page.getByLabel('Brand color: picker').inputValue();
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
  const others = ['primary-dark', 'errors', 'gray', 'tint', 'ground', 'sidebar', 'topbar'];
  const fonts = ['body', 'heading', 'label-font', 'number-font'];
  const charts = await page.locator('[data-group=charts] [data-setting]').evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('data-setting')!)
  );
  const parts = ['card-corners', 'button-corners', 'field-corners'];
  const shape = ['corners', ...parts, 'density', 'shadows', 'borders', 'lines'];
  for (const name of ['theme', ...others, ...fonts, ...shape, 'icons', ...charts]) {
    await openRow(page, name);
    await row(page, name).hover();
    await page.locator(`[data-lock="${name}"]`).click();
  }
  // Component forms participate in shuffle too. Lock each group without opening its preview.
  const components = page.locator('[data-group="components"]');
  await components.locator('> summary').click();
  const formLocks = components.locator('[data-lock]');
  await expect(formLocks).toHaveCount(17);
  for (const lock of await formLocks.all()) {
    await lock.hover();
    await lock.click();
  }
  await expect(components.locator('[data-lock][aria-pressed="true"]')).toHaveCount(17);
  await shuffle.click();
  await expect(page.locator('[data-builder-status]')).toHaveText(
    'Shuffle found nothing to change with these locks.',
  );
  await expect(code(page)).toHaveValue(before);
  // A closed group says what is locked in it.
  await expect(page.locator('[data-group-count="theme"]')).toHaveText('1 locked');
  await expect(page.locator('[data-group-count="color"]')).toHaveText(
    /^\d changed, 8 locked$/,
  );
});

test('a lock also holds against an own color, another theme id and an earlier code', async ({ page }) => {
  const dark = page.getByLabel('Dark mode color: picker');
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
  const brand = await page.getByLabel('Brand color: picker').inputValue();
  await lock('primary');
  await pick(page, 'icons', 'sharp');
  await openCode(page, 'studio-cloud');
  await expect(code(page)).toHaveValue(
    `ns2_studio-cloud.primary-${brand.slice(1)}.icons-sharp`,
  );
  // An earlier code names an icon set. A locked one stays, an open one changes, also to the first.
  const earlier = btoa(JSON.stringify({ version: 1, theme: 'bloom', iconLibrary: 'lucide' }))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  await lock('icons');
  await openCode(page, `ns1_${earlier}`);
  await expect(code(page)).toHaveValue(`ns2_bloom.primary-${brand.slice(1)}.icons-sharp`);
  await page.locator('[data-lock="icons"]').click();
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
  // In a list, letters choose an option.
  await page.getByLabel('Use the theme in').and(page.locator('select')).filter({ visible: true })
    .focus();
  await page.keyboard.type('rd');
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
  const header = group('icons').locator('> summary');
  await header.scrollIntoViewIfNeeded();
  const top = (await header.boundingBox())!.y;
  await header.click();
  await expect(group('icons')).toHaveAttribute('open', '');
  await expect(group('theme')).not.toHaveAttribute('open');
  await expect(group('color')).not.toHaveAttribute('open');
  const moved = Math.abs((await header.boundingBox())!.y - top);
  const room = await page.evaluate(() => scrollY > 0);
  // At the top of the page there is nothing left to scroll.
  if (room) expect(moved).toBeLessThan(2);
  // A closed group shows its value. With more settings it also counts the changed ones.
  await pick(page, 'icons', 'geometric');
  await header.click();
  await expect(group('icons')).not.toHaveAttribute('open');
  await expect(header).toContainText('Geometric');
  await expect(header).not.toContainText('changed');
  await openCode(page, 'ns2_studio-utility.primary-dark-7c3aed');
  await expect(group('color').locator('> summary')).toContainText('Dark mode #7c3aed');
  await expect(group('color').locator('> summary')).toContainText('1 changed');
});

test('the theme stays editable when settings search cannot load', async ({ page }) => {
  await page.route(/\/builder-search-[^/]+\.js$/, (route) => route.abort());
  const find = page.getByRole('searchbox', { name: 'Find a setting' });
  const result = page.locator('[data-find-result]');
  await find.fill('icon');
  await expect(result).toContainText('Search could not load');
  await find.press('Escape');
  await expect(result).toBeEmpty();
  await pick(page, 'theme', 'studio-cloud');
  await expect(code(page)).toHaveValue('ns2_studio-cloud');
});

test('search shows matching settings and puts the panel back', async ({ page }) => {
  const find = page.getByRole('searchbox', { name: 'Find a setting' });
  const result = page.locator('[data-find-result]');
  const theme = (id: string) => page.locator(`label:has(> input[name="theme"][value="${id}"])`);
  const more = page.locator('[data-more-themes]');
  if (page.viewportSize()!.width > 1100) {
    await expect(page.locator('.ns-theme-card:visible input[name="theme"]')).toHaveCount(24);
    await more.click();
  }
  await find.fill('icon');
  await expect(result).toHaveText('2 settings found.');
  await expect(row(page, 'badges').getByRole('radio', { name: 'Icon', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Sharp/ })).toBeVisible();
  await expect(page.locator('[data-group="color"]')).toBeHidden();
  // A theme from the closed list, found by its name.
  await find.fill('bloom');
  await expect(theme('bloom')).toBeVisible();
  await expect(theme('studio-utility')).toBeHidden();
  await expect(page.getByText('Studio themes')).toBeHidden();
  await theme('bloom').click();
  await expect(code(page)).toHaveValue('ns2_bloom');
  // The search shows both themes with this name, so the first one has its whole name here too.
  // Its first word is hidden otherwise: one pixel wide, for screen readers.
  const word = (id: string) =>
    theme(id).locator('.ns-twin').evaluate((node) => node.getBoundingClientRect().width);
  for (const name of ['ledger', 'signal']) {
    await find.fill(name);
    await expect(theme(name)).toBeVisible();
    expect(await word(`studio-${name}`)).toBeGreaterThan(20);
  }
  await find.fill('colour');
  await expect(row(page, 'primary')).toBeVisible();
  // A font is found by its name, in every row that can have it.
  await find.fill('newsreader');
  const newsreader = (name: string) =>
    page.locator(`label:has(> input[name="${name}"][value="newsreader"])`);
  for (const name of ['body', 'heading']) await expect(newsreader(name)).toBeVisible();
  await expect(page.locator('label:has(> input[name="body"][value="inter"])')).toBeHidden();
  await expect(page.locator('[data-group="color"]')).toBeHidden();
  await find.fill('zebra');
  await expect(result).toHaveText('No setting matches "zebra".');
  await find.press('Escape');
  await expect(find).toHaveValue('');
  await expect(result).toBeEmpty();
  await expect(theme('studio-utility')).toBeVisible();
  await expect(theme('bloom')).toBeHidden();
  // The button of the list names the chosen theme that only the list shows.
  await expect(more).toHaveAccessibleName('Bloom. All themes');
  await expect(more).toContainText('Bloom');
  await more.click();
  await expect(more).toContainText('Fewer themes');
  // Two groups have a theme with this name, so the first one shows its whole name.
  expect(await word('studio-ledger')).toBeGreaterThan(20);
  await more.click();
  await expect(theme('bloom')).toBeHidden();
  expect(await word('studio-ledger')).toBe(1);
  await expect(page.locator('[data-group="icons"]')).not.toHaveAttribute('open');
});

test('copy takes the command that is shown, the code and the link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await openCode(page, 'ns2_studio-ledger.icons-minimal');
  await expect(code(page)).toHaveValue('ns2_studio-ledger.icons-minimal');
  // The list beside the main button says what it copies, and follows the choice below.
  const command = page.locator('[data-copy="command"]').filter({ visible: true });
  const use = page.getByLabel('Use the theme in').and(page.locator('select'))
    .filter({ visible: true });
  await expect(command).toHaveAccessibleName('Copy command');
  await expect(use).toHaveValue('new');
  const { width } = (await command.boundingBox())!;
  await command.click();
  await expect(command).toHaveText('Copied', { useInnerText: true });
  expect((await command.boundingBox())!.width).toBeGreaterThanOrEqual(width - 1);
  expect(await clipboard()).toMatch(
    /^deno run .* init my-app --from shop --yes --preset ns2_studio-ledger\.icons-minimal$/,
  );
  await expect(command).toHaveAccessibleName('Copy command', { timeout: 5_000 });
  await expect(command).not.toHaveAttribute('style', /min-width/);
  await command.click();
  await expect(page.locator('[data-builder-status]')).toHaveText('Copied.');
  for (
    const [kind, text] of [
      ['existing', /^deno run .* ui:apply --preset ns2_studio-ledger\.icons-minimal$/],
      ['agent', /^Create a NetScript app[^]*fresh-ui-theme-studio-ledger\/DESIGN\.md/],
    ] as const
  ) {
    if (kind === 'existing') await use.selectOption(kind);
    else await page.locator(`label:has(> input[name="use"][value="${kind}"])`).click();
    await expect(use).toHaveValue(kind);
    await expect(page.locator('[data-command-for]').filter({ visible: true })).toHaveAttribute(
      'data-command-for',
      kind,
    );
    await command.click();
    await expect.poll(clipboard).toMatch(text);
  }
  expect(await clipboard()).toContain('ns2_studio-ledger.icons-minimal');
  await expect(command).toHaveAccessibleName('Copy prompt', { timeout: 5_000 });
  await page.getByRole('button', { name: 'Copy code' }).click();
  await expect.poll(clipboard).toBe('ns2_studio-ledger.icons-minimal');
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect.poll(clipboard).toBe(page.url());
  // Without access to the clipboard the field shows the link, until the focus leaves it.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('refused'));
  });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(code(page)).toBeFocused();
  await expect(code(page)).toHaveValue(page.url());
  await page.locator('#ns-command-title').focus();
  await expect(code(page)).toHaveValue('ns2_studio-ledger.icons-minimal');
});

test('no option of a command breaks over two lines', async ({ page }) => {
  for (const use of ['new', 'existing', 'agent']) {
    await page.locator(`label:has(> input[name="use"][value="${use}"])`).click();
    const broken = await page.locator(`[data-command-for="${use}"] > .ns-terminal .ns-flag`)
      .evaluateAll((flags) =>
        flags.filter((flag) => {
          const lines = flag.getBoundingClientRect().height /
            parseFloat(getComputedStyle(flag).lineHeight);
          return lines > 1.5;
        }).map((flag) => flag.textContent)
      );
    expect(broken, use).toEqual([]);
  }
});

test('theme cards show focus, hover and press before committing a choice', async ({ page }) => {
  const current = page.locator('.ns-theme-card:has(input:checked)');
  const next = page.locator('.ns-theme-card:has(input[value="studio-cloud"])');
  await page.keyboard.press('Tab');
  await current.locator('input').focus();
  await expect(current).toHaveCSS('outline-style', 'solid');
  await next.hover();
  await expect(next.locator('.ns-theme-card__name')).toHaveCSS('text-decoration-line', 'underline');
  await page.mouse.down();
  await expect(next.locator('.ns-thumb')).toHaveCSS('outline-style', 'solid');
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await page.mouse.up();
  await expect(code(page)).toHaveValue('ns2_studio-cloud');
  await expect(next.locator('.ns-thumb')).toHaveCSS('outline-style', 'none');
  await expect(next.locator('input')).toBeChecked();
});

test('every pair of colors can be listed without an own color', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const list = page.locator('[data-pairs]');
  // The static result must agree with the live report, without loading Color.js on entry.
  const quick = page.locator('[data-quick-contrast]');
  const count = Number(
    await page.locator('input[name="theme"]:checked').getAttribute('data-checked-pairs'),
  );
  expect(count).toBeGreaterThan(0);
  const summary = `${count} of ${count} contrast pairs pass`;
  await expect(quick).toHaveText(summary);
  await expect(list.locator('> summary > .ns-glyph')).toBeVisible();
  expect(
    await page.evaluate(() =>
      performance.getEntriesByType('resource')
        .some(({ name }) => /\/brand-panel-[^/]+\.js$/.test(name))
    ),
  ).toBe(false);
  await list.locator('> summary').click();
  const rows = list.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  await expect(quick).toHaveText(summary);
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
  await expect(list.locator('[data-pairs-title]')).toHaveText(
    /^All \d+ checked color pairs have enough contrast$/,
  );
  await expect(list.locator('> summary > .ns-glyph')).toBeVisible();
  for (const [ratio, minimum] of ratios) expect(ratio).toBeGreaterThanOrEqual(minimum);
  // The list follows the theme and the mode of the preview.
  const text = await list.locator('tbody').textContent();
  await pick(page, 'theme', 'studio-workshop');
  await page.locator('[data-group="color"] > summary').click();
  await expect(list.locator('tbody')).not.toHaveText(text!);
  const scheme = await page.locator('[data-builder]').getAttribute('data-scheme');
  const other = scheme === 'dark' ? 'light' : 'dark';
  await page.locator(`label:has(> input[name="mode"][value="${other}"])`).click();
  await expect(list).toContainText(new RegExp(`The list shows the \\d+ pairs of ${other} mode\\.`));
});

test('the preview shows the desktop layout, and the command stays free', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('390'), 'A phone shows the layout of a phone.');
  const inside = () => preview(page).evaluate((html) => html.clientWidth);
  const frame = page.locator('[data-builder-frame]');
  const view = page.locator('.ns-builder__window');
  expect(await inside()).toBeGreaterThanOrEqual(1280);
  const metrics = preview(page).locator('.ns-stats-grid__card');
  await expect(metrics).toHaveCount(4);
  expect(
    await metrics.evaluateAll((cards) =>
      new Set(cards.map((card) => card.getBoundingClientRect().top)).size
    ),
  ).toBe(1);
  await pick(page, 'theme', 'studio-atelier');
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-atelier');
  await expect.poll(() =>
    metrics.evaluateAll((cards) =>
      new Set(cards.map((card) => card.getBoundingClientRect().top)).size
    )
  ).toBe(1);
  // The metrics fit at a narrower width than the two panels underneath them.
  const panels = preview(page).locator('.shop-grid > *');
  await expect.poll(() =>
    panels.evaluateAll((items) => {
      const [chart, attention] = items.map((item) => item.getBoundingClientRect());
      return !!attention && chart.top === attention.top && chart.right <= attention.left;
    })
  ).toBe(true);
  // The tallest preset still leaves room for the quick controls on a laptop.
  const quick = page.locator('[data-choices="corners"]');
  const picker = (await quick.boundingBox())!;
  expect(picker.y + picker.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  const [drawn, box] = [(await frame.boundingBox())!, (await view.boundingBox())!];
  expect(Math.abs(drawn.width - box.width)).toBeLessThanOrEqual(3);
  expect(Math.abs(drawn.height - box.height)).toBeLessThanOrEqual(3);
  // Actual size is a view option. It has no effect on the theme code or edit history.
  const preset = await code(page).inputValue();
  await page.locator('label:has(> input[name="width"][value="actual"])').click();
  await expect(frame).toHaveCSS('scale', '1');
  expect(Math.abs(await inside() - box.width)).toBeLessThanOrEqual(3);
  const sidebar = preview(page).locator('.ns-dashboard__sidebar').first();
  await expect(sidebar).toHaveCSS('transition-duration', '0s');
  if (await inside() <= 1024) await expect(sidebar).toBeHidden();
  await expect(code(page)).toHaveValue(preset);
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-atelier');
  await page.locator('label:has(> input[name="width"][value="desktop"])').click();
  await expect.poll(inside).toBeGreaterThanOrEqual(1280);
  // A click lands on the right place although the page inside is drawn smaller.
  const inner = page.frameLocator('[data-component-preview]');
  await pointInPreview(page, inner.getByRole('link', { name: 'Components' }).first());
  await expect(preview(page)).toHaveAttribute('data-preview-ready', 'components');
  await page.locator('label:has(> input[name="width"][value="phone"])').click();
  await expect.poll(inside).toBeLessThanOrEqual(390);
  await expect(frame).toHaveCSS('scale', '1');
  // While a long panel scrolls, the preview stays in view and ends above the command.
  await expect(page.locator('[data-more-themes]')).toHaveAttribute('aria-expanded', 'true');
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
  const field = page.getByLabel('Brand color: value');
  await field.focus();
  const shown = page.locator('.ns-builder__window');
  const [stage, input, bar] = await Promise.all(
    [shown, field, page.locator('.ns-builder__bar')]
      .map((part) => part.boundingBox()),
  );
  const header = (await page.locator('.docs-topbar').boundingBox())!;
  // The settings cover the preview, apart from its title and a button in the color.
  const end = stage!.y + stage!.height -
    await shown.evaluate((node) => parseFloat(getComputedStyle(node, '::after').insetBlockEnd));
  const inside = page.frameLocator('[data-component-preview]');
  const title = (await inside.getByRole('heading', { level: 1 }).boundingBox())!;
  expect(stage!.y).toBeLessThan(header.height);
  expect(Math.abs(title.y - header.height - 12)).toBeLessThanOrEqual(2);
  expect(end - header.height).toBeGreaterThan(150);
  const button = (await inside.getByRole('button', { name: 'New order' }).boundingBox())!;
  expect(button.y + button.height).toBeLessThanOrEqual(end);
  // The preview and the bar leave more than half of the screen to the settings.
  expect(bar!.y - end).toBeGreaterThan(page.viewportSize()!.height * 0.55);
  expect(input!.y).toBeGreaterThanOrEqual(end);
  expect(input!.y + input!.height).toBeLessThanOrEqual(bar!.y);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  // The preview goes away before the command arrives. The bar leads back to the settings.
  await page.locator('#ns-command').evaluate((node) =>
    node.scrollIntoView({ behavior: 'instant' })
  );
  await expect.poll(async () => {
    const { y, height } = (await shown.boundingBox())!;
    return y + height;
  }).toBeLessThanOrEqual((await page.locator('#ns-command').boundingBox())!.y);
  await page.locator('.ns-builder__bar').getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('searchbox', { name: 'Find a setting' })).toBeInViewport();
  await expect(page.locator('[data-group="theme"] > summary')).toBeInViewport();
});

test('the choices over the preview open their settings', async ({ page }, info) => {
  const link = page.locator('[data-choose="theme"]');
  // On a wide screen the themes are beside the preview.
  if (!info.project.name.endsWith('390')) return await expect(link).toBeHidden();
  await expect(link).toBeInViewport();
  await expect(link).toHaveAccessibleName('Theme Studio Utility');
  const group = page.locator('[data-group="theme"]');
  await group.locator('> summary').click();
  await expect(group).not.toHaveAttribute('open');
  await link.click();
  await expect(group).toHaveAttribute('open', '');
  await expect(page.locator('label:has(> input[value="studio-cloud"])')).toBeInViewport();
  await pick(page, 'theme', 'studio-cloud');
  await expect(link).toHaveAccessibleName('Theme Studio Cloud');
  // Its small picture is the one of the chosen theme, and the name stays on one line.
  const picture = (root: ReturnType<typeof page.locator>) =>
    root.locator('.ns-thumb').evaluate((node) => node.outerHTML);
  expect(await picture(link)).toBe(
    await picture(page.locator('label:has(> input[value="studio-cloud"])')),
  );
  expect((await link.boundingBox())!.height).toBeLessThan(56);
  for (
    const [name, start, end] of [
      ['color', 'Color: Theme default', 'Color: #7c3aed'],
      ['fonts', 'Fonts: Theme default', 'Fonts: Inter'],
      ['icons', 'Icons: Lucide', 'Icons: Sharp'],
    ]
  ) {
    const choice = page.locator(`[data-choose="${name}"]`);
    await expect(choice).toHaveAccessibleName(start);
    await choice.click();
    await expect(group).not.toHaveAttribute('open');
    // The preview and the header of the site do not cover the start of the group.
    const summary = page.locator(`[data-group="${name}"] > summary`);
    await expect.poll(() =>
      summary.evaluate((node) => {
        const { left, top } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(left + 8, top + 4));
      })
    ).toBe(true);
    if (name === 'color') await pick(page, 'primary', '#7c3aed');
    else if (name === 'fonts') await pick(page, 'pair', '0');
    else await pick(page, 'icons', 'sharp');
    await expect(choice).toHaveAccessibleName(end);
  }
});

test('the part of the preview that stays ends below the page header', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('390'), 'A wide screen shows the whole preview.');
  for (const theme of ['studio-utility', 'studio-cloud', 'bloom']) {
    await pick(page, 'theme', theme);
    await expect(preview(page)).toHaveAttribute('data-preset', theme);
    await page.locator('#ns-group-icons').scrollIntoViewIfNeeded();
    const frame = page.frameLocator('[data-builder-frame]');
    const bottom = async (selector: string) => {
      const { y, height } = (await frame.locator(selector).first().boundingBox())!;
      return y + height;
    };
    const edge = () =>
      page.locator('.ns-builder__window').evaluate((shown) => {
        const { bottom } = shown.getBoundingClientRect();
        return bottom - parseFloat(getComputedStyle(shown, '::after').bottom);
      });
    // The edge lies in the room between the header of the screen and its first card.
    await expect.poll(async () => await edge() - await bottom('.ns-page-header'))
      .toBeGreaterThan(8);
    expect((await frame.locator('.ns-stats-grid__card').first().boundingBox())!.y)
      .toBeGreaterThanOrEqual(await edge() - 1);
  }
});

test('a choice whose code does not load leaves the preview and the command as they were', async ({ page }) => {
  await page.route(/\/preset-[^/]+\.js$/, (route) => route.abort());
  await pick(page, 'theme', 'studio-cloud');
  await expect(code(page)).toHaveValue('ns2_studio-cloud');
  await openRow(page, 'icons');
  await page.locator('label:has(> input[name="icons"][value="sharp"])').click();
  await expect(page.locator('[data-builder-status]')).toContainText('did not load');
  await expect(page.locator('input[name="icons"][value="lucide"]')).toBeChecked();
  await expect(preview(page)).toHaveAttribute('data-icons', 'lucide');
  await expect(code(page)).toHaveValue('ns2_studio-cloud');
  await expect(page.locator('[data-preset-command="new"]')).toContainText('ns2_studio-cloud');
  // A theme without an own setting still works.
  await pick(page, 'theme', 'studio-signal');
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-signal');
  await expect(code(page)).toHaveValue('ns2_studio-signal');
});

test('a code of spaces asks for a value', async ({ page }) => {
  await openCode(page, '   ');
  const field = codeInput(page);
  await expect(field).toHaveValue('');
  expect(await field.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
  await expect(field).toBeFocused();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
});

test('chart settings and component forms share one preview and link', async ({ page }) => {
  const frame = preview(page);
  await openCode(page, 'ns2_studio-utility.chart-time-bars.buttons-lip');
  await expect(frame).toHaveAttribute('data-form-buttons', 'lip');
  await expect(frame.locator('[data-chart=axes]')).toHaveAttribute('data-form', 'bars');
  await pick(page, 'chart-time', '');
  await expect(code(page)).toHaveValue('ns2_studio-utility.buttons-lip');
  await expect(frame.locator('[data-chart=axes]')).toHaveAttribute('data-form', 'area');
  await expect(frame).toHaveAttribute('data-form-buttons', 'lip');
  await pick(page, 'chart-time', 'line');
  await pick(page, 'buttons', 'keys');
  await expect(code(page)).toHaveValue('ns2_studio-utility.chart-time-line.buttons-keys');
  await expect(frame).toHaveAttribute('data-form-buttons', 'keys');
  await pick(page, 'screen', 'overview');
  await expect(frame.locator('[data-chart=axes]')).toHaveAttribute('data-form', 'line');
  const full = await page.locator('[data-full-page]').getAttribute('href');
  await page.goto(full!);
  await expect(page.locator('html')).toHaveAttribute('data-form-buttons', 'keys');
  await expect(page.locator('[data-chart=axes]')).toHaveAttribute('data-form', 'line');
});

test('chart settings reach the shared screen, its link and its theme code', async ({ page }) => {
  const frame = preview(page);
  await pick(page, 'chart-time', 'bars');
  await pick(page, 'chart-marks', 'hatch');
  await pick(page, 'chart-grid', 'dots');
  await pick(page, 'chart-axis', 'inside');
  await pick(page, 'chart-readout', 'dark');
  await pick(page, 'chart-ranking', 'numbers');
  const value =
    'ns2_studio-utility.chart-marks-hatch.chart-axis-inside.chart-grid-dots.chart-readout-dark.chart-time-bars.chart-ranking-numbers';
  await expect(code(page)).toHaveValue(value);
  await expect(frame.locator('[data-chart=axes]')).toHaveAttribute('data-form', 'bars');
  await expect(frame.locator('[data-chart=ranking]')).toHaveAttribute('data-form', 'numbers');
  await page.reload();
  await expect(code(page)).toHaveValue(value);
  await expect(
    frame.locator(
      '[data-chart-marks=hatch][data-chart-axis=inside][data-chart-grid=dots][data-chart-readout=dark]',
    ),
  ).toHaveCount(1);
  await pick(page, 'chart-time', '');
  await expect(frame.locator('[data-chart=axes]')).toHaveAttribute('data-form', 'area');
  await expect(code(page)).not.toHaveValue(/chart-time/);
  const full = await page.locator('[data-full-page]').getAttribute('href');
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(full!);
  await expect(page.locator('[data-chart=ranking]')).toHaveAttribute('data-form', 'numbers');
  expect(requests.filter((url) => url.endsWith('.source.txt'))).toEqual([]);
});

test('a color in words for each mode is read, also one right after the other', async ({ page }) => {
  // The module that reads other ways to write a color loads with the first one.
  await page.evaluate(() => {
    for (const [name, color] of [['primary', 'rebeccapurple'], ['primary-dark', 'plum']]) {
      const field = document.querySelector<HTMLInputElement>(`[data-color-field="${name}"]`)!;
      field.value = color;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await expect(code(page)).toHaveValue(
    'ns2_studio-utility.primary-663399.primary-dark-dda0dd',
  );
});

test('a message does not move the preview', async ({ page }) => {
  const top = async () => (await page.locator('.ns-builder__window').boundingBox())!.y;
  const before = await top();
  await page.locator('[data-lock="theme"]').evaluate((button: HTMLElement) => button.click());
  const status = page.locator('[data-builder-status]');
  await expect(status).toHaveText('Theme locked. Shuffle keeps it.');
  await expect(status).toBeInViewport();
  expect(await top()).toBe(before);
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

/** The color of the page that the preview shows, or a page that is open on its own. */
const ground = (root: ReturnType<typeof preview>) =>
  root.evaluate((html) => getComputedStyle(html).getPropertyValue('--ns-bg').trim());
const header = (page: Page) => page.locator('[data-group-values="color"]').first();

test('gray, tint and page change the preview, the code and the page of its own', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-cloud');
  const before = await ground(preview(page));
  await pick(page, 'gray', 'sand');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.gray-sand');
  await expect(row(page, 'gray').locator('[data-current="gray"]')).toHaveText('Sand');
  await expect.poll(() => ground(preview(page))).not.toBe(before);
  await pick(page, 'tint', 'high');
  await pick(page, 'ground', 'deep');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.gray-sand.tint-high.ground-deep');
  await expect(header(page)).toHaveText('Sand gray, High tint, Deep page');
  await expect(row(page, 'ground')).toContainText(
    /The darkest page, with (slightly )?lighter cards\./,
  );
  await expect(page.locator('[data-pairs-title]')).toContainText('have enough contrast');
  const after = await ground(preview(page));

  // The shared link opens the same look, and so does the page without the builder.
  const full = await page.locator('[data-full-page]').getAttribute('href');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(page.locator('input[name="gray"]:checked')).toHaveValue('sand');
  await expect(header(page)).toHaveText('Sand gray, High tint, Deep page');
  await expect.poll(() => ground(preview(page))).toBe(after);
  await page.goto(full!);
  await expect.poll(() => ground(page.locator('html'))).toBe(after);
});

// Composite translucent CSS fills over their ancestors before comparing the visible colors.
async function painted(control: Locator, ring = false) {
  const [ink, ground] = await control.evaluate((element, outline) => {
    const style = getComputedStyle(element);
    if (
      outline &&
      (style.outlineStyle === 'none' || !parseFloat(style.outlineWidth))
    ) {
      throw new Error('The focused control has no outline');
    }
    const canvas = document.createElement('canvas').getContext('2d')!;
    const colors: string[] = [];
    for (
      let node = outline ? element.parentElement : element;
      node;
      node = node.parentElement
    ) {
      colors.unshift(getComputedStyle(node).backgroundColor);
    }
    const paint = (color: string) => {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
    };
    const rgb = () => {
      const [red, green, blue, alpha] = canvas.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) {
        throw new Error('The background did not resolve to an opaque color');
      }
      return `rgb(${red}, ${green}, ${blue})`;
    };
    colors.forEach(paint);
    const ground = rgb();
    paint(outline ? style.outlineColor : style.color);
    return [rgb(), ground];
  }, ring);
  return { ink, ground, ratio: contrastRatio(ink, ground) };
}

test(
  'the sidebar, the top bar and the errors take their own colors',
  async ({ page }, info) => {
    const background = (part: string) =>
      preview(page).locator(part).first().evaluate((node) =>
        getComputedStyle(node).backgroundColor
      );
    const [sidebar, topbar] = [
      '.ns-dashboard__sidebar',
      '.ns-dashboard__topbar',
    ];
    await pick(page, 'theme', 'studio-ledger');
    await expect(preview(page)).toHaveAttribute('data-preset', 'studio-ledger');
    const before = await background(topbar);
    await pick(page, 'topbar', 'brand');
    await expect(code(page)).toHaveValue('ns2_studio-ledger.topbar-brand');
    await expect.poll(() => background(topbar)).not.toBe(before);
    const sample = (name: string) =>
      page.locator(`[data-area-chip][data-area="${name}"] i`).evaluate((node) =>
        getComputedStyle(node).backgroundColor
      );
    await expect.poll(() => background(topbar)).toBe(await sample('topbar'));
    await pick(page, 'sidebar', 'dark');
    await expect.poll(() => background(sidebar)).toBe(await sample('sidebar'));
    await pick(page, 'errors', 'magenta');
    const all = 'ns2_studio-ledger.sidebar-dark.topbar-brand.errors-magenta';
    await expect(code(page)).toHaveValue(all);
    await expect(header(page)).toHaveText(
      'Dark sidebar, Brand top bar, Magenta errors',
    );
    await expect(page.locator('[data-pairs-title]')).toContainText(
      'have enough contrast',
    );
    // The shared link opens the same look.
    const after = await background(topbar);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute(
      'data-builder-ready',
      'true',
    );
    await expect(code(page)).toHaveValue(all);
    await expect.poll(() => background(topbar)).toBe(after);
    const drawer = await sample('sidebar');
    const error = await page.locator('[data-error-chip]').evaluate((node) =>
      getComputedStyle(node).backgroundColor
    );
    await page.goto(
      (await page.locator('[data-full-page]').getAttribute('href'))!,
    );
    await expect(page.locator('html')).toHaveAttribute(
      'data-preview-ready',
      'overview',
    );
    const navigation = page.locator(sidebar).first();
    if (info.project.name.endsWith('390')) {
      // The same navigation normally sits in the top bar at desktop width.
      await page.locator('.ns-dashboard').first().evaluate((node) =>
        node.setAttribute('data-sidebar-presentation', 'top')
      );
      await page.getByRole('button', { name: 'Open navigation' }).click();
      await expect(navigation).toHaveAttribute('data-state', 'open');
    }
    await expect(navigation).toBeVisible();
    await expect(navigation).toHaveCSS('background-color', drawer);
    const item = navigation.locator('.ns-dashboard__nav-item').first();
    await page.keyboard.press('Tab');
    await item.focus();
    await expect(item).toBeFocused();
    expect((await painted(item)).ratio).toBeGreaterThanOrEqual(
      AA_TEXT_CONTRAST,
    );
    expect((await painted(item, true)).ratio).toBeGreaterThanOrEqual(3);

    if (info.project.name.endsWith('390')) {
      await page.keyboard.press('Escape');
      await expect(navigation).toHaveAttribute('inert', '');
      await expect(navigation).toHaveCSS('background-color', drawer);
    }

    const url = new URL(page.url());
    url.searchParams.set('component', 'components');
    await page.goto(url.href);
    await expect(page.locator('html')).toHaveAttribute(
      'data-preview-ready',
      'components',
    );
    const remove = page.locator('.shop-states').getByRole('button', {
      name: 'Delete',
    }).first();
    await expect.poll(async () => (await painted(remove)).ground).toBe(error);
    expect((await painted(remove)).ratio).toBeGreaterThanOrEqual(
      AA_TEXT_CONTRAST,
    );
    await remove.hover();
    await expect.poll(async () => (await painted(remove)).ground).not.toBe(error);
    expect((await painted(remove)).ratio).toBeGreaterThanOrEqual(
      AA_TEXT_CONTRAST,
    );
  },
);

test('a screen opens at its top while edits keep the place in the current screen', async ({ page }) => {
  const root = preview(page);
  await pick(page, 'screen', 'components');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await root.evaluate((html) =>
    html.ownerDocument.defaultView!.scrollTo({ top: 1200, behavior: 'instant' })
  );
  await expect.poll(() => root.evaluate((html) => html.scrollTop)).toBeGreaterThan(800);
  await page.locator('[data-choices="corners"]').selectOption('round');
  await expect(code(page)).toHaveValue('ns2_studio-utility.corners-round');
  await expect.poll(() => root.evaluate((html) => html.scrollTop)).toBeGreaterThan(800);
  await pick(page, 'screen', 'command');
  await expect(root).toHaveAttribute('data-preview-ready', 'command');
  await expect.poll(() => root.evaluate((html) => html.scrollTop)).toBe(0);
  await expect(root.locator('.shop-command-layer input').first()).toBeInViewport();
});

test('quick settings follow edits, import, individual corner overrides and undo', async ({ page }) => {
  const color = page.locator('#ns-quick-color');
  const corners = page.locator('[data-choices="corners"]');
  const icons = page.locator('[data-choices="icons"]');
  await expect(color).toBeVisible();
  await expect(color).toHaveAttribute('placeholder', /^#[0-9a-f]{6}$/);
  await color.fill('bad color');
  await color.press('Enter');
  await expect(color).toHaveAttribute('aria-invalid', 'true');
  await expect(color).toBeFocused();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await color.fill('#0f7a5a');
  await color.press('Enter');
  await expect(page.locator('[data-color-field="primary"]')).toHaveValue('#0f7a5a');
  await expect(page.locator('[data-quick-contrast]')).toContainText('pairs pass');
  await expect(color).toBeFocused();
  await corners.selectOption('sharp');
  await icons.selectOption('sharp');
  await expect(code(page)).toHaveValue(
    'ns2_studio-utility.primary-0f7a5a.corners-sharp.icons-sharp',
  );
  await pick(page, 'button-corners', 'round');
  const overrides = page.locator('[data-quick-parts]');
  await expect(overrides).toHaveText('1 corner override');
  await corners.selectOption('');
  await expect(code(page)).toHaveValue(
    'ns2_studio-utility.primary-0f7a5a.button-corners-round.icons-sharp',
  );
  await expect(overrides).toBeVisible();
  await overrides.click();
  await expect(page.locator('[data-group="shape"]')).toHaveAttribute('open', '');
  await expect(page.locator('[data-group][open]')).toHaveCount(1);
  await page.locator('[data-undo]:visible').first().click();
  await expect(corners).toHaveValue('sharp');
  await openCode(
    page,
    JSON.stringify({
      version: 2,
      theme: 'bloom',
      settings: { corners: 'small', icons: 'geometric' },
    }),
  );
  await expect(color).toHaveValue('');
  await expect(icons).toHaveValue('geometric');
  await expect(corners).toHaveValue('small');
  await expect(overrides).toBeHidden();
  const search = page.locator('[data-find]');
  await search.fill('density');
  await expect(page.locator('[data-group="color"]')).toBeHidden();
  await page.locator('[data-quick-contrast]').click();
  await expect(search).toHaveValue('');
  await expect(page.locator('[data-group][open]')).toHaveCount(1);
  await expect(page.locator('[data-pairs]')).toHaveAttribute('open', '');
  await expect(page.locator('[data-pairs] > summary')).toBeInViewport();
});

test('shape choices illustrate rounded corners inside square controls', async ({ page }) => {
  for (const name of ['corners', 'card-corners', 'button-corners', 'field-corners']) {
    await openRow(page, name);
    const choices = row(page, name).locator('label[data-option]');
    const round = choices.filter({ has: page.locator('input[value="round"]') });
    const sharp = choices.filter({ has: page.locator('input[value="sharp"]') });
    await expect(round).toHaveCSS('border-radius', '0px');
    await expect(round.locator('.ns-corner')).toBeVisible();
    await expect(round.locator('.ns-corner')).not.toHaveCSS('border-top-left-radius', '0px');
    await expect(sharp.locator('.ns-corner')).toHaveCSS('border-top-left-radius', '0px');
  }
  for (const name of ['shadows', 'lines']) {
    await openRow(page, name);
    const sample = row(page, name).locator('label .ns-shape').first();
    const card = sample.locator('i').first();
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS('border-radius', '0px');
    const ground = await sample.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(ground).not.toBe('rgba(0, 0, 0, 0)');
    await expect(card).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(card).not.toHaveCSS('background-color', ground);
  }
});

test('corners, density, shadows, borders and lines change the parts of the preview', async ({ page }) => {
  const styleOf = (selector: string, property: string) =>
    preview(page).locator(selector).first()
      .evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
  const shape = page.locator('[data-group-values="shape"]').first();
  const button = '.ns-btn[data-variant="primary"], .ns-btn';
  await pick(page, 'theme', 'studio-cloud');
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await pick(page, 'corners', 'sharp');
  await expect(row(page, 'card-corners').locator('[data-current="card-corners"]'))
    .toHaveText('Same as Corners');
  await expect.poll(() => styleOf(button, 'border-top-left-radius')).toBe('0px');
  await pick(page, 'button-corners', 'round');
  await expect.poll(() => styleOf(button, 'border-top-left-radius')).not.toBe('0px');
  const height = await styleOf(button, 'block-size');
  await pick(page, 'density', 'dense');
  await expect(preview(page)).toHaveAttribute('data-density', 'dense');
  await expect.poll(() => styleOf(button, 'block-size')).not.toBe(height);
  await pick(page, 'shadows', 'none');
  const card = '.ns-card:not(.ns-stats-grid__card)';
  await expect.poll(() => styleOf(card, 'border-top-width')).toBe('0px');
  await pick(page, 'lines', 'ink');
  await expect.poll(() => styleOf(card, 'border-top-width')).toBe('1px');
  await expect.poll(() => styleOf(card, 'border-top-color')).not.toBe('rgba(0, 0, 0, 0)');
  const all =
    'ns2_studio-cloud.corners-sharp.button-corners-round.density-dense.shadows-none.lines-ink';
  await expect(code(page)).toHaveValue(all);
  await expect(shape).toHaveText(
    'Sharp corners, Round buttons, Dense spacing, No shadows, Ink lines',
  );
  await expect(page.locator('[data-pairs-title]')).toContainText('have enough contrast');
  // The shared link opens the same look.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(code(page)).toHaveValue(all);
  await expect(preview(page)).toHaveAttribute('data-density', 'dense');
  await expect.poll(() => styleOf(button, 'border-top-left-radius')).not.toBe('0px');
  await expect(shape).toHaveText(
    'Sharp corners, Round buttons, Dense spacing, No shadows, Ink lines',
  );
});

test('Bloom and Liquid show clear lines around both figures and panels', async ({ page }) => {
  const root = preview(page);
  const figure = root.locator('.ns-stats-grid__card').first();
  const panel = root.locator('.ns-card:not(.ns-stats-grid__card)').first();
  for (const theme of ['bloom', 'liquid']) {
    await openCode(page, `ns2_${theme}`);
    await expect(root).toHaveAttribute('data-preset', theme);
    for (const card of [figure, panel]) await expect(card).toHaveCSS('border-top-width', '0px');
    await pick(page, 'lines', 'clear');
    for (const card of [figure, panel]) {
      await expect(card).toHaveCSS('border-top-width', '1px');
      await expect(card).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    }
  }
});

test('locked card corners stay sharp when the quick setting rounds the other parts', async ({ page }) => {
  await openRow(page, 'card-corners');
  await row(page, 'card-corners').hover();
  await page.locator('[data-lock="card-corners"]').click();
  await page.locator('[data-choices="corners"]').selectOption('round');
  await expect(code(page)).toHaveValue('ns2_studio-utility.corners-round.card-corners-sharp');
  await expect(row(page, 'card-corners').locator('[data-current="card-corners"]'))
    .toHaveText('Sharp');
});

test('a locked shape goes along to another theme', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  for (const name of ['shadows', 'density']) {
    await openRow(page, name);
    await row(page, name).hover();
    await page.locator(`[data-lock="${name}"]`).click();
  }
  await pick(page, 'theme', 'studio-utility');
  await expect(code(page)).toHaveValue('ns2_studio-utility.density-comfortable.shadows-float');
});

test('brand areas replace translucent backgrounds with the selected colors', async ({ page }) => {
  for (const theme of ['bloom', 'cupertino', 'liquid', 'fluent']) {
    const preset = `ns2_${theme}.sidebar-brand.topbar-brand`;
    await openCode(page, preset);
    await expect(code(page)).toHaveValue(preset);
    await expect(preview(page)).toHaveAttribute('data-preset', theme);
    for (const area of ['sidebar', 'topbar']) {
      const surface = preview(page).locator(`.ns-dashboard__${area}`).first();
      const swatch = page.locator(`[data-area-chip][data-area="${area}"] i`);
      await expect.poll(async () => {
        const color = (node: Element) => getComputedStyle(node).backgroundColor;
        return await surface.evaluate(color) === await swatch.evaluate(color);
      }, { message: `${theme} ${area} should match its swatch` }).toBe(true);
    }
  }
});

test('Tactile top bar buttons use the brand colors on hover and press', async ({ page }) => {
  await openCode(page, 'ns2_tactile.topbar-brand');
  await expect(code(page)).toHaveValue('ns2_tactile.topbar-brand');
  await page.goto((await page.locator('[data-full-page]').getAttribute('href'))!);
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  const button = page.locator('.ns-dashboard__topbar').getByRole('button', {
    name: 'Notifications',
  });
  const fill = (state: string) =>
    button.evaluate((node, state) => {
      const sample = document.createElement('span');
      sample.style.backgroundColor = getComputedStyle(node).getPropertyValue(
        `--ns-button-quiet-${state}`,
      );
      return sample.style.backgroundColor;
    }, state);
  await expect(button).toHaveCSS('background-image', /linear-gradient/);
  await button.hover();
  await expect(button).toHaveCSS('background-image', 'none');
  await expect(button).toHaveCSS('background-color', await fill('hover'));
  await page.mouse.down();
  try {
    await expect(button).toHaveCSS('background-image', 'none');
    await expect(button).toHaveCSS('background-color', await fill('active'));
  } finally {
    await page.mouse.up();
  }
});

test('the area picker keeps the top bar and its matching swatch in view', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  await openRow(page, 'topbar');
  const row = page.locator('[data-pick="topbar"]');
  await row.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const top = (await page.locator('.docs-topbar').boundingBox())!.height;
  const bar = preview(page).locator('.ns-dashboard__topbar').first();
  await expect.poll(async () => (await bar.boundingBox())!.y).toBeGreaterThanOrEqual(top - 1);
  // In one mode the fill can match a fixed choice. Only Page follows both modes.
  const modeCue = (value: string) =>
    row.locator(`.ns-area[data-value="${value}"]`).evaluate((node) =>
      getComputedStyle(node, '::after').backgroundImage
    );
  expect(await modeCue('page')).toContain('linear-gradient');
  expect(await modeCue('light')).toBe('none');
  expect(await modeCue('dark')).toBe('none');
  const sample = row.locator('.ns-area[data-value="brand"] i');
  const before = (await painted(sample)).ground;
  await pick(page, 'topbar', 'brand');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.topbar-brand');
  await expect.poll(async () => (await painted(bar)).ground).toBe(before);
  await openRow(page, 'errors');
  const error = page.locator('[data-pick="errors"] input[value="magenta"] + .ns-sample-color');
  const magenta = (await painted(error)).ground;
  await pick(page, 'errors', 'magenta');
  await expect(code(page)).toHaveValue(/errors-magenta/);
  expect((await painted(error)).ground).toBe(magenta);
});

test('the start mode turns the preview until the reader chooses a mode', async ({ page }) => {
  const other = await page.evaluate(() =>
    matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark'
  );
  await pick(page, 'theme', 'studio-cloud');
  await pick(page, 'scheme', other);
  await expect(code(page)).toHaveValue(`ns2_studio-cloud.scheme-${other}`);
  await expect(preview(page)).toHaveAttribute('data-scheme', other);
  await expect(header(page)).toHaveText(`Start mode: ${other === 'dark' ? 'Dark' : 'Light'}`);
  const own = other === 'dark' ? 'light' : 'dark';
  await page.locator(`input[name="mode"][value="${own}"]`).check({ force: true });
  await expect(preview(page)).toHaveAttribute('data-scheme', own);
  await expect(code(page)).toHaveValue(`ns2_studio-cloud.scheme-${other}`);
});

test('a brand color that looks like an error gets another error color with one press', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  await openRow(page, 'primary');
  const field = page.locator('[data-color-field="primary"]');
  const note = page.locator('[data-errors-close="primary"]');
  await field.fill('#0369a1');
  await field.press('Enter');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.primary-0369a1');
  await expect(page.locator('[data-pairs-title]')).toContainText('have enough contrast');
  await expect(note).toBeHidden();
  await field.fill('#dc2626');
  await field.press('Enter');
  await expect(note).toBeVisible();
  await note.getByRole('button').click();
  await expect(code(page)).toHaveValue(
    /^ns2_studio-cloud\.primary-dc2626\.errors-(orange|crimson|magenta)$/,
  );
  await expect(note).toBeHidden();
  await expect(field).toBeFocused();
});

test('a dark-only warning describes the right field and returns focus there', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  await openRow(page, 'primary-dark');
  const field = page.locator('[data-color-field="primary-dark"]');
  await field.fill('#dc2626');
  await field.press('Enter');
  const warning = page.locator('[data-errors-close="primary-dark"]');
  await expect(warning).toBeVisible();
  await expect(field).toHaveAccessibleDescription(/may look alike in dark mode/);
  await expect(page.locator('[data-builder-result]')).toContainText('may look alike in dark mode');
  const action = warning.getByRole('button');
  const target = (await action.boundingBox())!;
  expect(target.x).toBeCloseTo((await warning.boundingBox())!.x, 0);
  expect(target.height).toBeGreaterThanOrEqual(44);
  await action.click();
  await expect(field).toBeFocused();
  await expect(warning.getByRole('button')).toBeHidden();
});

test('every move of one press on the hue slider is one step', async ({ page }) => {
  await openRow(page, 'gray');
  const slider = page.getByRole('slider', { name: 'Gray: own hue in degrees' });
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const at = (share: number) => [box.x + box.width * share, box.y + box.height / 2] as const;
  await page.mouse.move(...at(0.2));
  await page.mouse.down();
  await page.mouse.move(...at(0.3));
  await expect(code(page)).toHaveValue(/gray-hue-\d+$/);
  const first = await code(page).inputValue();
  await page.mouse.move(...at(0.6));
  await page.mouse.up();
  await expect(code(page)).not.toHaveValue(first);
  const degrees = await slider.inputValue();
  expect(Math.abs(Number(degrees) - 0.6 * 359)).toBeLessThan(8);
  await expect(code(page)).toHaveValue(`ns2_studio-utility.gray-hue-${degrees}`);
  await expect(row(page, 'gray').locator('[data-current="gray"]')).toHaveText(`Hue ${degrees}`);
  await expect(row(page, 'gray').locator('[data-hue-value]')).toHaveText(`${degrees}°`);
  await expect(page.locator('input[name="gray"]:checked')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).filter({ visible: true }).first().click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  await expect(header(page)).toHaveText('Theme default');
});

test('another action right after a move of the hue slider keeps both in their order', async ({ page }) => {
  await openRow(page, 'gray');
  const slider = page.locator('[data-gray-hue]');
  const undo = page.getByRole('button', { name: 'Undo' }).filter({ visible: true }).first();
  /** Move the slider and do something else before the look follows. */
  const moveThen = (value: string, selector: string) =>
    slider.evaluate((input: HTMLInputElement, [value, selector]) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector<HTMLElement>(selector)!.click();
    }, [value, selector]);
  await moveThen('15', 'input[name="gray"][value="sand"]');
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-sand');
  // Longer than the slider waits.
  await page.waitForTimeout(300);
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-sand');
  await moveThen('30', 'input[name="ground"][value="deep"]');
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-hue-30.ground-deep');
  await undo.click();
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-hue-30');
  await moveThen('60', '[data-undo]');
  await page.waitForTimeout(300);
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-hue-30');
});

test('every press of an arrow key on the hue slider is one step', async ({ page }) => {
  await pick(page, 'gray', 'mist');
  const slider = page.locator('[data-gray-hue]');
  // The slider follows the named gray before the first press.
  await expect(slider).toHaveValue('200');
  await slider.focus();
  for (const hue of [201, 202, 203]) {
    await slider.press('ArrowRight');
    await expect(code(page)).toHaveValue(`ns2_studio-utility.gray-hue-${hue}`);
  }
  await slider.press('Control+z');
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-hue-202');
  await slider.press('Control+z');
  await expect(code(page)).toHaveValue('ns2_studio-utility.gray-hue-201');
});

test('a tint and a page change the preview in the direction that their names say', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  const color = async (): Promise<{ sum: number; spread: number }> => {
    const hex = await ground(preview(page));
    const parts = await page.evaluate((value) => {
      const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
      canvas.fillStyle = value;
      canvas.fillRect(0, 0, 1, 1);
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, hex);
    return {
      sum: parts.reduce((total, part) => total + part, 0),
      spread: Math.max(...parts) - Math.min(...parts),
    };
  };
  const after = async (name: string, value: string) => {
    const before = await ground(preview(page));
    await pick(page, name, value);
    await expect.poll(() => ground(preview(page))).not.toBe(before);
    return await color();
  };
  const sand = await after('gray', 'sand');
  const high = await after('tint', 'high');
  const low = await after('tint', 'low');
  expect(high.spread).toBeGreaterThan(sand.spread);
  expect(low.spread).toBeLessThan(sand.spread);
  const deep = await after('ground', 'deep');
  const white = await after('ground', 'white');
  expect(deep.sum).toBeLessThan(white.sum);
  const dark = await page.locator('html').getAttribute('data-scheme') === 'dark';
  if (dark) expect(white.sum).toBeLessThan(3 * 40);
  else expect(white.sum).toBeGreaterThan(3 * 250);
});

test('the words about a page fit the mode, and an older link keeps its dark color', async ({ page }) => {
  const scheme = await page.locator('html').getAttribute('data-scheme');
  await pick(page, 'ground', 'paper');
  await expect(row(page, 'ground')).toContainText(
    scheme === 'dark'
      ? 'In dark mode the same as White.'
      : 'Page and cards in the same light gray.',
  );
  const url = new URL((await page.locator('[data-full-page]').getAttribute('href'))!, page.url());
  url.search = '?theme=studio-cloud&scheme=dark&primary=%232563eb&primaryDark=%23ff0000';
  await page.goto(url.href);
  await expect.poll(() =>
    page.locator('html').evaluate((html) =>
      getComputedStyle(html).getPropertyValue('--ns-primary').trim()
    )
  ).toMatch(/#ff0000|oklch\(62\.7/);
});

test('the slider follows the gray that shows, and a tint needs a gray with a color', async ({ page }) => {
  const hint = page.locator('[data-no-tint]');
  const slider = page.locator('[data-gray-hue]');
  await pick(page, 'gray', 'mist');
  await expect(slider).toHaveValue('200');
  await pick(page, 'tint', 'high');
  await expect(hint).toBeHidden();
  await pick(page, 'gray', 'neutral');
  await expect(slider).toHaveValue('200');
  await openRow(page, 'tint');
  await expect(hint).toBeVisible();
});

test('a locked gray goes along into another theme', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  await openRow(page, 'gray');
  await row(page, 'gray').hover();
  await page.getByRole('button', { name: 'Lock: Gray', exact: true }).click();
  await pick(page, 'theme', 'studio-signal');
  await expect(code(page)).toHaveValue('ns2_studio-signal.gray-slate.tint-high');
  await expect(header(page)).toHaveText('Slate gray, High tint');
});

test('a locked tint keeps the strength that its row shows', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  for (const [name, title] of [['gray', 'Gray'], ['tint', 'Tint of the gray']]) {
    await openRow(page, name);
    await row(page, name).hover();
    await page.getByRole('button', { name: `Lock: ${title}`, exact: true }).click();
  }
  await expect(row(page, 'tint').locator('[data-current="tint"]')).toHaveText('Medium');
  await pick(page, 'theme', 'studio-signal');
  await expect(code(page)).toHaveValue('ns2_studio-signal.gray-slate');
  await expect(row(page, 'tint').locator('[data-current="tint"]')).toHaveText('Medium');
});

/** The family of an element in the preview, and whether a loaded file has its weight. */
const font = (root: ReturnType<typeof preview>, selector: string) =>
  root.locator(selector).filter({ visible: true }).first().evaluate(async (node) => {
    await document.fonts.ready;
    const { fontFamily, fontWeight } = getComputedStyle(node);
    const family = fontFamily.split(',')[0].replaceAll('"', '');
    const loaded = [...document.fonts].some((face) => {
      const [least, most = least] = face.weight.split(' ').map(Number);
      return face.family.replaceAll('"', '') === family && face.status === 'loaded' &&
        least <= Number(fontWeight) && Number(fontWeight) <= most;
    });
    return `${family} ${loaded ? 'loaded' : 'missing'}`;
  });

test('a font pair changes the preview, the code and the page of its own', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await pick(page, 'theme', 'studio-cloud');
  await expect(preview(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await expect(preview(page)).toHaveCSS('font-synthesis-weight', 'auto');
  // The samples of the names load with the list, not with the page.
  expect(requests.filter((url) => url.endsWith('/catalog/names.css'))).toEqual([]);
  await openRow(page, 'pair');
  await expect.poll(() => requests.filter((url) => url.endsWith('/catalog/names.css')).length)
    .toBe(1);
  await pick(page, 'pair', '2');
  const fonts = 'ns2_studio-cloud.body-hanken-grotesk.heading-newsreader';
  await expect(code(page)).toHaveValue(fonts);
  await expect(row(page, 'pair').locator('[data-current="pair"]')).toHaveText(
    'Newsreader, Hanken Grotesk',
  );
  await expect(page.locator('[data-group-values="fonts"]').first()).toHaveText(
    'Newsreader, Hanken Grotesk',
  );
  await expect.poll(() => font(preview(page), 'h1')).toBe('Newsreader loaded');
  await expect.poll(() => font(preview(page), 'p')).toBe('Hanken Grotesk loaded');

  await expect(preview(page)).toHaveCSS('font-synthesis-weight', 'none');

  // One other font is the own choice of the reader, and the row can go back to the theme.
  await pick(page, 'body', 'inter');
  await expect(row(page, 'pair').locator('[data-current="pair"]')).toHaveText(
    'Custom combination',
  );
  await expect.poll(() => font(preview(page), 'p')).toBe('Inter loaded');
  await expect(row(page, 'body')).toContainText('Theme default: Figtree.');
  await row(page, 'body').hover();
  await page.getByRole('button', { name: 'Text font: back to the theme' }).click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud.heading-newsreader');
  await page.getByRole('button', { name: 'Undo' }).filter({ visible: true }).first().click();
  await expect(code(page)).toHaveValue('ns2_studio-cloud.body-inter.heading-newsreader');

  // The shared link opens the same fonts, and so does the page without the builder.
  const full = await page.locator('[data-full-page]').getAttribute('href');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(page.locator('input[name="heading"]:checked')).toHaveValue('newsreader');
  await expect.poll(() => font(preview(page), 'h1')).toBe('Newsreader loaded');
  await page.goto(full!);
  await expect.poll(() => font(page.locator('html'), 'h1')).toBe('Newsreader loaded');
  await expect.poll(() => font(page.locator('html'), 'p')).toBe('Inter loaded');
});

test('a single-weight heading keeps the inherited fonts and their app weights', async ({ page }) => {
  await pick(page, 'theme', 'studio-cloud');
  await openRow(page, 'body');
  for (const name of ['dm-mono', 'fragment-mono', 'instrument-serif']) {
    await expect(page.locator(`input[name="body"][value="${name}"]`)).toHaveCount(0);
  }
  await pick(page, 'heading', 'instrument-serif');
  await expect(code(page)).toHaveValue('ns2_studio-cloud.heading-instrument-serif');
  await expect(page.locator('[data-group-values="fonts"]').first()).toHaveText('Instrument Serif');
  const root = preview(page);
  await expect(root).toHaveCSS('font-synthesis-weight', 'none');
  const families = () =>
    root.evaluate((node) =>
      [...node.ownerDocument.fonts].map((face) => [face.family.replaceAll('"', ''), face.weight])
    );
  await expect.poll(families).toEqual(expect.arrayContaining([
    ['Instrument Serif', '400'],
    ['Figtree', '300 800'],
    ['Geist Mono', '300 800'],
  ]));
  await expect.poll(() =>
    root.locator('h1').first().evaluate(async (node) => {
      await document.fonts.ready;
      return getComputedStyle(node).fontFamily.includes('Instrument Serif') &&
        [...document.fonts].some((face) =>
          face.family.includes('Instrument Serif') && face.status === 'loaded'
        );
    })
  ).toBe(true);
  await page.getByRole('button', { name: 'Undo' }).filter({ visible: true }).first().click();
  await expect(root).toHaveCSS('font-synthesis-weight', 'auto');
  await expect.poll(families).not.toContainEqual(['Figtree', '300 800']);
});

test('a locked font goes along into another theme', async ({ page }) => {
  await pick(page, 'theme', 'studio-atelier');
  await openRow(page, 'heading');
  await row(page, 'heading').hover();
  await page.getByRole('button', { name: 'Lock: Heading font', exact: true }).click();
  await pick(page, 'theme', 'studio-signal');
  await expect(code(page)).toHaveValue('ns2_studio-signal.heading-newsreader');
});

test('a lock on a font that follows the text font keeps the one that shows', async ({ page }) => {
  await pick(page, 'body', 'inter');
  // Studio Utility has one font for text and headings, so the headings are in Inter too.
  await expect(page.locator('[data-font-chip="heading"]')).toHaveAttribute('data-font', 'inter');
  await openRow(page, 'heading');
  await row(page, 'heading').hover();
  await page.getByRole('button', { name: 'Lock: Heading font', exact: true }).click();
  await pick(page, 'theme', 'studio-atelier');
  await expect(code(page)).toHaveValue('ns2_studio-atelier.body-inter.heading-inter');
  await expect.poll(() => font(preview(page), 'h1')).toBe('Inter loaded');
});

test('on a phone the arrow keys keep the chosen font in view', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('390'), 'A desktop has no bar over the settings.');
  await openRow(page, 'body');
  await page.locator('input[name="body"]').first().focus();
  const hidden: string[] = [];
  for (let step = 0; step < 24; step++) {
    await page.keyboard.press(step < 18 ? 'ArrowDown' : 'ArrowUp');
    hidden.push(
      await page.evaluate(() => {
        const box = document.activeElement!.closest('label')!.getBoundingClientRect();
        const bar = document.querySelector('.ns-builder__bar')!.getBoundingClientRect();
        const list = document.activeElement!.closest('.ns-fonts')!.getBoundingClientRect();
        const shown = document.querySelector<HTMLElement>('.ns-builder__window')!;
        const end = shown.getBoundingClientRect().bottom -
          parseFloat(getComputedStyle(shown, '::after').insetBlockEnd);
        const inside = box.top >= Math.max(end, list.top) - 1 &&
          box.bottom <= Math.min(bar.top, list.bottom) + 1;
        return inside ? '' : (document.activeElement as HTMLInputElement).value;
      }),
    );
  }
  expect(hidden.filter(Boolean)).toEqual([]);
});

test('the name of a chosen font has room on a small phone', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('390'), 'A desktop has room.');
  await page.setViewportSize({ width: 320, height: 800 });
  await pick(page, 'heading', 'playfair-display');
  const name = row(page, 'heading').locator('[data-current="heading"]');
  await expect(name).toHaveText('Playfair Display');
  const { wide, high, lost } = await name.evaluate((node) => ({
    wide: node.clientWidth,
    high: node.getBoundingClientRect().height,
    lost: node.scrollWidth - node.clientWidth,
  }));
  expect(wide).toBeGreaterThan(90);
  expect(high).toBeLessThan(30);
  expect(lost).toBeLessThanOrEqual(0);
});

test('a font that does not load leaves the text readable', async ({ page }) => {
  await page.route('**/catalog/fredoka.css', (route) => route.abort());
  await pick(page, 'heading', 'fredoka');
  await expect(code(page)).toHaveValue('ns2_studio-utility.heading-fredoka');
  await expect(preview(page).locator('h1').filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator('[data-builder-status]')).not.toContainText('did not load');
});

test('JSON preview, paste, edit, download and file import keep the document local', async ({ page }) => {
  const doc = {
    version: 2,
    theme: 'studio-cloud',
    settings: {
      primary: '#0f7a5a',
      sidebar: 'brand',
      topbar: 'dark',
      scheme: 'light',
      errors: 'orange',
      icons: 'sharp',
    },
  };
  const hash = '#theme=' + encodeURIComponent(JSON.stringify(doc));
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.method() + ' ' + request.url()));
  await page.goto('create/' + hash);
  const base =
    'ns2_studio-cloud.primary-0f7a5a.sidebar-brand.topbar-dark.scheme-light.errors-orange';
  await expect(code(page)).toHaveValue(base + '.icons-sharp');
  await expect(preview(page)).toHaveAttribute('data-scheme', 'light');
  await expect(preview(page)).toHaveAttribute('data-icons', 'sharp');
  await pick(page, 'icons', 'minimal');
  const edited = base + '.icons-minimal';
  await expect(code(page)).toHaveValue(edited);
  const link = new URL(page.url());
  expect(link.searchParams.has('preset')).toBe(false);
  expect(JSON.parse(decodeURIComponent(link.hash.slice(7)))).toEqual({
    ...doc,
    settings: { ...doc.settings, icons: 'minimal' },
  });
  await page.evaluate(() => location.hash = 'ns-settings');
  await expect.poll(() => new URL(page.url()).hash).toBe(link.hash);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('studio-cloud.json');
  await openCode(page, JSON.stringify({ version: 2, theme: 'tonal', settings: {} }));
  await expect(code(page)).toHaveValue('ns2_tonal');
  const config = page.locator('[data-written-config]');
  await expect(config).toContainText('"style": "style-tonal"');
  await expect(preview(page)).toHaveAttribute('data-component-style', 'style-tonal');
  const choose = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open JSON file' }).click();
  await (await choose).setFiles(await file.path());
  await expect(code(page)).toHaveValue(edited);
  await expect(config).toContainText('"style": "style-utility"');
  await expect(preview(page)).toHaveAttribute('data-component-style', 'style-utility');
  await expect(preview(page)).toHaveAttribute('data-icons', 'minimal');
  await page.getByRole('button', { name: 'Undo', exact: true }).filter({ visible: true }).first()
    .click();
  await expect(code(page)).toHaveValue('ns2_tonal');
  await expect(preview(page)).toHaveAttribute('data-component-style', 'style-tonal');
  await page.locator('[data-theme-file]').setInputFiles(await file.path());
  await expect(code(page)).toHaveValue(edited);
  await openCode(page, JSON.stringify({ ...doc, settings: { icons: 'unknown' } }));
  await expect(codeInput(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(code(page)).toHaveValue(edited);
  await page.reload();
  await expect(code(page)).toHaveValue(edited);
  expect(
    requests.filter((request) => !request.startsWith('GET ') || /0f7a5a|%7B|#theme=/.test(request)),
  ).toEqual([]);
});

test('an invalid theme fragment offers a field to correct it', async ({ page }) => {
  await page.goto('create/#theme=%zz');
  await expect(codeInput(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-import-message]')).toContainText('Invalid theme preview link');
  await openCode(page, 'ns2_tonal');
  await expect(code(page)).toHaveValue('ns2_tonal');
  expect(new URL(page.url()).hash).toBe('');
});

test('JSON links give way to regular codes and reset, and file errors keep the paste field', async ({ page }) => {
  const text = JSON.stringify({ version: 2, theme: 'tonal', settings: {} });
  await openCode(page, text);
  await expect(code(page)).toHaveValue('ns2_tonal');
  const status = page.locator('[data-builder-status]');
  await expect(status).toHaveText('Theme opened.');
  const command = page.locator('[data-preset-command="new"]');
  await expect(command).toBeVisible();
  await expect(command).toContainText('ns2_tonal');
  if (page.viewportSize()!.width <= 1100) {
    await page.locator('[data-download-theme]').scrollIntoViewIfNeeded();
    const note = page.locator('.ns-code + .ns-out-note');
    await expect(note).toBeInViewport();
    const box = (await note.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await status.boundingBox())!.y);
  }
  await codeInput(page).fill('ns2_bloom');
  await page.locator('[data-theme-file]').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{'),
  });
  await expect(codeInput(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(codeInput(page)).toHaveValue('ns2_bloom');
  await expect(code(page)).toHaveValue('ns2_tonal');
  await page.evaluate(() => location.hash = 'unrelated');
  await expect.poll(() => new URL(page.url()).hash).toBe('#unrelated');
  await openCode(page, 'ns2_bloom');
  await expect(code(page)).toHaveValue('ns2_bloom');
  expect(new URL(page.url()).searchParams.get('preset')).toBe('ns2_bloom');
  await openCode(
    page,
    'https://example.org/create/?preset=ns2_bloom#theme=' + encodeURIComponent(text),
  );
  await expect(code(page)).toHaveValue('ns2_tonal');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(code(page)).toHaveValue('ns2_studio-utility');
  expect(new URL(page.url()).hash).toBe('');
  expect(new URL(page.url()).searchParams.get('preset')).toBe('ns2_studio-utility');
});

test('component forms load on demand, follow the nearest wrapper and round trip', async ({ page }) => {
  const root = preview(page);
  const view = page.frameLocator('[data-component-preview]');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(view.locator('link[href$="forms.css"]')).toHaveCount(0);
  await pick(page, 'meters', 'fat');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await expect(root).toHaveAttribute('data-form-meters', 'fat');
  const track = view.locator('.ns-progress__track').first();
  const height = await track.evaluate((node) => node.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(14);
  const wrapper = track.locator('../..');
  await wrapper.evaluate((node) => node.setAttribute('data-form-meters', 'thin'));
  await expect(track).toHaveCSS('height', '3px');
  await wrapper.evaluate((node) => node.removeAttribute('data-form-meters'));
  await expect(track).toHaveCSS('height', '18px');
  await pick(page, 'buttons', 'lip');
  await expect(code(page)).toHaveValue('ns2_studio-utility.buttons-lip.meters-fat');
  await expect(root).toHaveAttribute('data-form-buttons', 'lip');
  await row(page, 'buttons').locator('[data-lock]').click();
  await page.getByRole('button', { name: 'Shuffle', exact: true }).filter({ visible: true }).first()
    .click();
  await expect(code(page)).not.toHaveValue('ns2_studio-utility.buttons-lip.meters-fat');
  await expect(root).toHaveAttribute('data-form-buttons', 'lip');
  await page.getByRole('button', { name: 'Undo', exact: true }).filter({ visible: true }).first()
    .click();
  await expect(code(page)).toHaveValue('ns2_studio-utility.buttons-lip.meters-fat');
  const link = await page.locator('[data-full-page]').first().getAttribute('href');
  expect(new URL(link!).searchParams.get('meters')).toBe('fat');
  await page.reload();
  await expect(root).toHaveAttribute('data-form-buttons', 'lip');
  await expect(root).toHaveAttribute('data-form-meters', 'fat');
  await openRow(page, 'meters');
  await row(page, 'meters').locator('[data-back]').click();
  await expect(root).not.toHaveAttribute('data-form-meters', /.+/);
  await expect(code(page)).toHaveValue('ns2_studio-utility.buttons-lip');
  await page.getByRole('button', { name: 'Reset', exact: true }).filter({ visible: true }).first()
    .click();
  await expect(root).not.toHaveAttribute('data-form-buttons', /.+/);
  await expect(code(page)).toHaveValue('ns2_studio-utility');
});
test('component forms use native radio keys and keep focus visible in forced colors', async ({ page }) => {
  await openRow(page, 'focus');
  const radios = row(page, 'focus').getByRole('radio');
  await radios.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(radios.nth(1)).toBeChecked();
  await expect(preview(page)).toHaveAttribute('data-form-focus', 'ring');
  const sample = page.frameLocator('[data-component-preview]').locator('.shop-states .ns-btn')
    .first();
  await expect(sample).toHaveCSS('outline-width', '3px');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(sample).toHaveCSS('outline-width', '2px');
  await expect(sample).toHaveCSS('outline-style', 'solid');
  await expect(radios.nth(1)).toBeFocused();
  const examples = row(page, 'focus').locator('iframe');
  await expect(examples).toHaveCount(7);
  await expect(examples.last()).toBeVisible();
  for (const frame of await examples.all()) {
    await expect(frame).toHaveAttribute('inert', '');
    await expect(frame).toHaveAttribute('aria-hidden', 'true');
    await expect(frame.contentFrame().locator('.ns-btn')).toHaveCSS('outline-width', '2px');
  }
});
