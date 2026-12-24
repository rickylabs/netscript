import { AxeBuilder } from '@axe-core/playwright';
import { CHART_QUESTIONS } from '../../../packages/charts/src/domain/questions.ts';
import { COMPONENT_FORMS } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { expect, type Response as BrowserResponse, test } from '@playwright/test';
import type { ComponentCatalog } from '../../docs-site/fresh-ui/catalog.ts';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { PAYLOAD_BUDGETS } from '../../docs-site/fresh-ui/payload-budgets.ts';
import { analyzeStylePolicy } from '../../docs-site/style-policy.ts';
import {
  checkedTheme,
  codeInput,
  openCode,
  openRow,
  pick,
  pointInPreview,
} from './builder-controls.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SITE = resolve(REPO, 'docs/site/_site/assets/fresh-ui');

test(
  'isolated preview CSS matches canonical registry sources and keeps its authored style policy',
  async ({ page }, info) => {
    test.skip(
      info.project.name !== 'light-1280',
      'Static asset fidelity and both-scheme token declarations need one complete census.',
    );
    const registry: {
      items: {
        name: string;
        files?: { path: string }[];
        meta?: { netscriptStyleSheets?: Record<string, string> };
      }[];
    } = JSON.parse(
      await readFile(resolve(REPO, 'packages/fresh-ui/registry.json'), 'utf8'),
    );
    const tokens: { presets: Record<string, { style?: string }> } = JSON.parse(
      await readFile(resolve(REPO, 'packages/fresh-ui/registry/theme/tokens.json'), 'utf8'),
    );
    const styles: Record<string, string[]> = {};
    const optional = new Set<string>();
    for (const item of registry.items) {
      const files = Object.values(item.meta?.netscriptStyleSheets ?? {}).sort();
      if (!files.length) continue;
      styles[item.name] = files;
      for (const path of files) optional.add(path);
    }
    const componentSources = [
      ...new Set(
        registry.items.flatMap((item) => item.files ?? []).filter((file) =>
          file.path.endsWith('.css') && !file.path.includes('/theme/') && !optional.has(file.path)
        ).map((file) => file.path),
      ),
    ].sort();
    const expected: Record<string, string[]> = {
      'components.css': componentSources,
      'forms.css':
        (await readdir(resolve(REPO, 'packages/fresh-ui/registry/forms'), { recursive: true }))
          .filter((path) => path.endsWith('.css'))
          .map((path) => 'packages/fresh-ui/registry/forms/' + path.replaceAll('\\', '/')).sort(),
      'charts.css': [
        'packages/charts/src/styles/base.sheet.ts',
        'packages/charts/src/styles/figure.sheet.ts',
        'packages/charts/src/styles/goal.sheet.ts',
        'packages/charts/src/styles/trend.sheet.ts',
        'packages/charts/src/styles/axis.sheet.ts',
        'packages/charts/src/styles/marks.sheet.ts',
        'packages/charts/src/styles/over-time.sheet.ts',
        'packages/charts/src/styles/ranking.sheet.ts',
      ],
      'more-charts.css': [
        'packages/charts/src/styles/matrix.sheet.ts',
        'packages/charts/src/styles/share.sheet.ts',
        'packages/charts/src/styles/hours.sheet.ts',
        'packages/charts/src/styles/days.sheet.ts',
        'packages/charts/src/styles/funnel.sheet.ts',
        'packages/charts/src/styles/cohort.sheet.ts',
        'packages/charts/src/styles/spread.sheet.ts',
        'packages/charts/src/styles/compare.sheet.ts',
        'packages/charts/src/styles/rows.sheet.ts',
      ],
      'docs.css': ['tools/docs-site/fresh-ui/styles.css'],
      'preview.css': ['tools/docs-site/fresh-ui/preview.css'],
    };
    for (const [id, preset] of Object.entries(tokens.presets)) {
      expected['presets/' + id + '.css'] = [
        'packages/fresh-ui/registry/theme/presets/' + id + '.css',
        ...(preset.style ? styles[preset.style] : []),
      ];
    }
    const manifest: { path: string; sources: string[]; sourceSha256: string; sha256: string }[] =
      JSON.parse(await readFile(resolve(SITE, 'css-manifest.json'), 'utf8'));
    const files = (await readdir(SITE, { recursive: true })).map((path) =>
      path.replaceAll('\\', '/')
    ).filter((path) => path.endsWith('.css')).sort();
    expect(files).toEqual(Object.keys(expected).sort());
    expect(manifest.map((asset) => asset.path).sort()).toEqual(files);
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    for (const asset of manifest) {
      const sources = expected[asset.path];
      if (!sources) throw new Error('Unexpected isolated stylesheet: ' + asset.path);
      expect(asset.sources).toEqual(sources);
      const source = (await Promise.all(sources.map(async (path) => {
        const file = resolve(REPO, path);
        if (!path.endsWith('.sheet.ts')) return await readFile(file, 'utf8');
        // Playwright can load the package outside this test workspace as a CommonJS namespace.
        const sheet: string | { default: string } = (await import(file)).default;
        return typeof sheet === 'string' ? sheet : sheet.default;
      }))).join('\n');
      expect(hash(source), asset.path + ' canonical source').toBe(asset.sourceSha256);
      expect(
        hash(await readFile(resolve(SITE, asset.path), 'utf8')),
        asset.path + ' published bytes',
      ).toBe(asset.sha256);
    }
    await page.goto('assets/fresh-ui/preview/?component=button&theme=studio-utility');
    const layer = {
      path: 'registry/theme/presets/studio-utility.css',
      kind: 'css' as const,
      tokenLayer: true,
      source: await readFile(
        resolve(REPO, 'packages/fresh-ui/registry/theme/presets/studio-utility.css'),
        'utf8',
      ),
    };
    const authored = {
      path: 'tools/docs-site/fresh-ui/preview.css',
      kind: 'css' as const,
      source: await readFile(resolve(REPO, 'tools/docs-site/fresh-ui/preview.css'), 'utf8'),
    };
    expect(await page.evaluate(analyzeStylePolicy, [layer, authored])).toEqual([]);
    for (
      const [source, kind] of [['.control {color:red}', 'raw-colour'], [
        '.control {color:var(--ns-destructive)}',
        'red-outside-state',
      ]] as const
    ) {
      const findings = await page.evaluate(analyzeStylePolicy, [layer, { ...authored, source }]);
      expect(findings.some((finding) => finding.kind === kind)).toBe(true);
    }
  },
);

for (
  const path of [
    'create/',
    'design-system/components/button/',
    'design-system/components/command-palette/',
  ]
) {
  test(`Fresh UI reference: ${path}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(path);
    const component = path === 'create/'
      ? 'overview'
      : path.includes('command-palette')
      ? 'command-palette'
      : 'button';
    const frame = page.frameLocator('[data-component-preview]');
    await expect(frame.locator('html')).toHaveAttribute('data-preview-ready', component);
    await expect(frame.locator('html')).toHaveAttribute(
      'data-scheme',
      info.project.use.colorScheme!,
    );
    await expect(
      page.locator('nav[aria-label="Documentation lanes"] [aria-current="page"]'),
    ).toHaveText('Design system');
    await expect(page.locator('.docs-edit a')).toHaveAttribute(
      'href',
      'https://github.com/rickylabs/netscript/edit/main/docs/site/design-system/components.page.ts',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      await frame.locator('html').evaluate((html) => html.scrollWidth <= html.clientWidth),
      `${path} preview iframe horizontal overflow`,
    ).toBe(true);
    if (component === 'button') {
      await frame.getByRole('button', { name: 'Save changes' }).click();
      await expect(frame.getByRole('status')).toHaveText('Changes saved');
    }
    if (component === 'command-palette') {
      await frame.getByRole('button', { name: 'Open commands' }).click();
      await expect(frame.getByRole('dialog')).toBeVisible();
      await frame.getByRole('combobox').press('Escape');
      // The shared CommandPalette contract dismisses its modal with one Escape.
      await expect(frame.getByRole('dialog')).not.toBeVisible();
      await expect(frame.getByRole('button', { name: 'Open commands' })).toBeFocused();
    }
    expect(errors).toEqual([]);
    await page.screenshot({ path: info.outputPath('reference.png'), fullPage: true });
  });
}

test('builder shares the CLI code and imports a preset without inventing axes', async ({ page }) => {
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  const catalog: ComponentCatalog = await (await page.request.get('assets/fresh-ui/catalog.json'))
    .json();
  const frame = page.frameLocator('[data-component-preview]');
  await expect(frame.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  const computed = () =>
    frame.locator('html').evaluate((root) => {
      const style = getComputedStyle(root);
      return {
        radius: style.getPropertyValue('--ns-radius-control').trim(),
        font: style.getPropertyValue('--ns-font-sans').trim().replace(/["']/g, '').replace(
          /\s*,\s*/g,
          ',',
        ),
      };
    });
  const effective = (id: string) => {
    const preset = catalog.presets.find((p) => p.id === id)!;
    return {
      radius: preset.radius!,
      font: preset.values['font-sans'].replace(/["']/g, '').replace(/\s*,\s*/g, ','),
    };
  };
  expect(await computed()).toEqual(effective('studio-utility'));
  await pick(page, 'theme', 'studio-cloud');
  await expect(page.locator('[data-preset-code]')).toHaveValue('ns2_studio-cloud');
  await expect(frame.locator('html')).toHaveAttribute('data-flavor', 'cloud');
  expect(await computed()).toEqual(effective('studio-cloud'));
  const code = await page.locator('[data-preset-code]').inputValue();
  for (const command of ['new', 'existing', 'task', 'agent']) {
    await expect(page.locator(`[data-preset-command="${command}"]`)).toContainText(code);
  }
  await expect(page.locator('[data-preset-command="agent"]')).toContainText(
    '.agents/skills/fresh-ui-theme-studio-cloud/DESIGN.md',
  );
  await expect(page.locator('[data-group="theme"] [data-group-values]')).toHaveText(
    'Studio Cloud',
  );
  await page.reload();
  await expect(checkedTheme(page)).toHaveValue('studio-cloud');
  await openCode(page, 'ns1_broken');
  const codeError = page.locator('[data-import-message]');
  await expect(codeError).toContainText('This is not a theme code');
  const field = codeInput(page);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/^This is not a theme code/);
  // Another message leaves the error, and a change of the text takes it away.
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('[data-builder-status]')).not.toBeEmpty();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill('ns');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(codeError).toHaveText('');
  await expect(checkedTheme(page)).toHaveValue('studio-cloud');
  await openCode(page, 'ns3_studio-cloud');
  await expect(codeError).toHaveText(
    'This code needs a newer version of NetScript.',
  );
  await openCode(page, 'ns2_studio-cloud.icons-round');
  await expect(codeError).toHaveText(
    '"round" is not a value of "icons". It takes one of lucide, sharp, geometric, minimal.',
  );
  await expect(checkedTheme(page)).toHaveValue('studio-cloud');
  await page.goto('create/?preset=' + 'x'.repeat(5_000));
  await expect(codeError).toContainText('at most 4096 characters');
  await expect(checkedTheme(page)).toHaveValue('studio-utility');
});

test('your colors match ui:theme, stay in the theme code and list corrected shades', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  const root = page.frameLocator('[data-component-preview]').locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  // Compare painted colors: the browser resolves the theme's oklch layer and hex the same way.
  const primary = () =>
    root.evaluate((html) => {
      const probe = html.ownerDocument.createElement('i');
      probe.style.color = 'color-mix(in srgb, var(--ns-primary) 100%, transparent)';
      html.append(probe);
      const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
      probe.remove();
      return [r, g, b].map((channel) => Math.round(channel * 255));
    });
  const original = await primary();
  const started = await page.locator('input[name="mode"]:checked').getAttribute('value');
  const code = page.locator('[data-preset-code]');
  const field = page.getByLabel('Brand color: value');
  // The picker next to a field shows the color of the buttons, also before a color is entered.
  const picker = page.getByLabel('Brand color: picker');
  const themeColor = await picker.inputValue();
  const parts = (scheme: string) => page.locator(`[data-color-parts="${scheme}"] > div`);
  await expect(code).toHaveValue('ns2_studio-utility');
  await openRow(page, 'primary');
  await field.fill('#0b5fff');
  await field.press('Enter');
  await expect(parts('light')).toHaveText([
    /^Buttons#0b5fff\s+your color$/,
    /^Text on buttonswhite \d+\.\d:1\s*$/,
    /^Links#0053f2 \d+\.\d:1 adjusted$/,
    /^Focus ring#0b5fff \d+\.\d:1\s*$/,
  ]);
  await expect.poll(primary).toEqual([11, 95, 255]);
  // One code holds the color, so one command creates the app with it.
  await expect(code).toHaveValue('ns2_studio-utility.primary-0b5fff');
  for (const command of ['new', 'existing', 'task', 'agent']) {
    await expect(page.locator(`[data-preset-command="${command}"]`)).toContainText(
      '--preset ns2_studio-utility.primary-0b5fff',
    );
  }
  await expect(page.locator('[data-written-config]')).toContainText(
    '"settings": { "primary": "#0b5fff" }',
  );
  await expect(page.locator('[data-group-count="color"]')).toHaveText('1 changed');
  await expect(page.locator('[data-current="primary-dark"]')).toHaveText('From brand color');
  await expect(page).toHaveURL(/[?&]preset=ns2_studio-utility\.primary-0b5fff$/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(field).toHaveValue('#0b5fff');
  await expect.poll(primary).toEqual([11, 95, 255]);
  // Yellow stays on buttons. The parts that need more contrast name their shade.
  await openRow(page, 'primary');
  await field.fill('rgb(255 255 0)');
  await field.press('Enter');
  await expect(parts('light').first()).toContainText(/#ffff00\s+your color/);
  await expect(parts('light').filter({ hasText: 'Links' })).toHaveText(
    /^Links#[0-9a-f]{6} \d+\.\d:1 adjusted$/,
  );
  await expect.poll(primary).toEqual([255, 255, 0]);
  await expect(code).toHaveValue('ns2_studio-utility.primary-ffff00');
  await expect(picker).toHaveValue('#ffff00');
  // A separate color for dark mode joins the code and the link.
  await openRow(page, 'primary-dark');
  const darkField = page.getByLabel('Dark mode color: value');
  await darkField.fill('#7c3aed');
  await darkField.press('Enter');
  await expect(code).toHaveValue('ns2_studio-utility.primary-ffff00.primary-dark-7c3aed');
  await expect(page).toHaveURL(
    /[?&]preset=ns2_studio-utility\.primary-ffff00\.primary-dark-7c3aed$/,
  );
  await expect(parts('dark').first()).toContainText(/#7c3aed\s+your color/);
  await page.locator('label').filter({ has: page.locator('input[name="mode"][value="dark"]') })
    .click();
  await expect.poll(primary).toEqual([124, 58, 237]);
  await page.locator('label').filter({
    has: page.locator(`input[name="mode"][value="${started}"]`),
  }).click();
  // Each row goes back on its own, and the focus stays on the row.
  for (const name of ['Dark mode color', 'Brand color']) {
    await page.getByRole('button', { name: `${name}: back to the theme`, exact: true }).click();
  }
  await expect(page.locator('[data-pick="primary"] > summary')).toBeFocused();
  await expect(parts('light')).toHaveCount(0);
  await expect(code).toHaveValue('ns2_studio-utility');
  await expect(page).not.toHaveURL(/primary/);
  await expect.poll(primary).toEqual(original);
  // Text that is not a color changes nothing.
  await openRow(page, 'primary');
  await field.fill('not-a-color');
  await field.press('Enter');
  await expect(page.locator('[data-color-message="primary"]')).toContainText(
    'Invalid color "not-a-color"',
  );
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/^Invalid color "not-a-color"/);
  await expect(darkField).toHaveAttribute('aria-invalid', 'false');
  await expect(picker).toHaveValue(themeColor);
  await expect(code).toHaveValue('ns2_studio-utility');
  await expect.poll(primary).toEqual(original);
  // So no part of the panel shows it as the value, and it does not come along to another theme.
  await expect(page.locator('[data-current="primary"]')).toHaveText('Theme default');
  await expect(page.locator('[data-group-count="color"]')).toHaveText('');
  await expect(page.locator('[data-pairs-title]')).toHaveText(
    /^All \d+ checked color pairs have enough contrast$/,
  );
  await expect(field).toHaveValue('not-a-color');
  // The field gets empty again by hand or with Reset, and the reason goes away.
  const reset = page.locator('[data-reset]');
  await expect(reset).toHaveAttribute('aria-disabled', 'false');
  await reset.click();
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(reset).toHaveAttribute('aria-disabled', 'true');
  await field.fill('blu');
  await field.press('Enter');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill('');
  await field.press('Enter');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  // After an own color, wrong text changes neither that color nor the steps of undo.
  await field.fill('#FFD400');
  await field.press('Enter');
  await expect(code).toHaveValue('ns2_studio-utility.primary-ffd400');
  await field.fill('blu');
  await field.press('Enter');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveValue('ns2_studio-utility.primary-ffd400');
  await expect(page.locator('[data-current="primary"]')).toHaveText('#ffd400');
  await expect.poll(primary).toEqual([255, 212, 0]);
  const undo = page.locator('[data-undo]').filter({ visible: true }).first();
  await undo.click();
  await expect(code).toHaveValue('ns2_studio-utility');
  await page.locator('[data-redo]').click();
  await expect(code).toHaveValue('ns2_studio-utility.primary-ffd400');
  await expect(field).toHaveValue('#ffd400');
  // A wrong color for dark mode leaves the other one in place.
  await darkField.evaluate((input: HTMLInputElement) => {
    input.value = 'blu';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(darkField).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(code).toHaveValue('ns2_studio-utility.primary-ffd400');
  // A code is the whole theme. A theme id keeps the own settings.
  const open = codeInput(page);
  const status = page.locator('[data-builder-status]');
  await openCode(page, 'ns2_bloom.icons-sharp.primary-ffd400');
  await expect(status).toHaveText('Theme code opened.');
  await expect(open).toHaveAttribute('aria-invalid', 'false');
  await expect(field).toHaveValue('#ffd400');
  // The order of the settings in a code is fixed.
  await expect(code).toHaveValue('ns2_bloom.primary-ffd400.icons-sharp');
  await openCode(page, 'studio-cloud');
  await expect(code).toHaveValue('ns2_studio-cloud.primary-ffd400.icons-sharp');
  await openCode(page, 'ns2_bloom');
  await expect(code).toHaveValue('ns2_bloom');
  await expect(field).toHaveValue('');
  // A shared link cannot place shell syntax in a command.
  await page.goto('create/?preset=' + encodeURIComponent('ns2_bloom"; echo injected #'));
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(page.locator('[data-import-message]')).toContainText(
    'A theme code starts with ns2_ and a theme',
  );
  await expect(page.locator('[data-builder]')).not.toContainText('injected');
  expect(errors).toEqual([]);
});

test('a color check that does not load keeps the builder usable and the color in the code', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sources: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.source.txt')) sources.push(request.url());
  });
  const title = page.locator('[data-pairs-title]');
  const code = page.locator('[data-preset-code]');
  const root = page.frameLocator('[data-component-preview]').locator('html');
  const field = page.getByLabel('Brand color: value');
  // One theme's stylesheet fails: the theme still changes everywhere, and a reload can try again.
  await page.route('**/cupertino.source.txt', (route) => route.fulfill({ status: 500 }));
  await page.goto('create/?preset=ns2_studio-utility.primary-0b5fff');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(field).toHaveValue('#0b5fff');
  await expect(code).toHaveValue('ns2_studio-utility.primary-0b5fff');
  // The preview applies the block that the builder checked; it does not load the theme again.
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  expect(sources).toHaveLength(1);
  await pick(page, 'theme', 'cupertino');
  await expect(title).toHaveText('The contrast could not be checked');
  await expect(root).toHaveAttribute('data-preset', 'cupertino');
  await expect(checkedTheme(page)).toHaveValue('cupertino');
  await expect(code).toHaveValue('ns2_cupertino.primary-0b5fff');
  await expect(page.locator('[data-current="primary"]')).toHaveText('#0b5fff');
  await expect(page).toHaveURL(/[?&]preset=ns2_cupertino\.primary-0b5fff$/);
  await pick(page, 'theme', 'studio-utility');
  await expect(code).toHaveValue('ns2_studio-utility.primary-0b5fff');
  // The checker itself fails on the first load of a shared link: the controls still unlock.
  await page.route('**/brand-*.js', (route) => route.abort());
  await page.goto('create/?preset=ns2_studio-utility.primary-0b5fff');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(title).toHaveText('The contrast could not be checked');
  await expect(code).toHaveValue('ns2_studio-utility.primary-0b5fff');
  await pick(page, 'primary', '#7c3aed');
  await expect(page.locator('[data-builder-status]')).toContainText('the preview does not show it');
  await page.locator('[data-undo]').filter({ visible: true }).first().click();
  await expect(code).toHaveValue('ns2_studio-utility.primary-0b5fff');
  await pick(page, 'theme', 'bloom');
  await expect(root).toHaveAttribute('data-preset', 'bloom');
  // A color name needs the module too. The field says so, and the color before it stays.
  await openRow(page, 'primary');
  await field.fill('rebeccapurple');
  await field.press('Enter');
  await expect(page.locator('[data-color-message="primary"]')).toContainText('Reload this page');
  await expect(code).toHaveValue('ns2_bloom.primary-0b5fff');
  // The address kept the color, so a reload that loads the check shows it.
  await page.unrouteAll();
  await page.reload();
  await expect(title).toHaveText(/^All \d+ checked color pairs have enough contrast$/);
  await expect(code).toHaveValue('ns2_bloom.primary-0b5fff');
  expect(errors).toEqual([]);
});

test('a choice made while a theme code loads is not lost', async ({ page }) => {
  const held = Promise.withResolvers<void>();
  await page.route(/\/preset-[^/]+\.js$/, async (route) => {
    await held.promise;
    await route.continue();
  });
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  const code = page.locator('[data-preset-code]');
  const bloom = page.locator('input[name="theme"][value="bloom"]');
  await openCode(page, 'ns2_tonal.icons-sharp');
  await expect(bloom).toBeDisabled();
  for (const name of ['undo', 'redo', 'reset', 'shuffle']) {
    for (const button of await page.locator(`[data-${name}]`).all()) {
      await expect(button).toBeDisabled();
    }
  }
  // A shortcut does not get around that.
  await page.locator('[data-builder]').dispatchEvent('keydown', { key: 'r', bubbles: true });
  held.resolve();
  await expect(code).toHaveValue('ns2_tonal.icons-sharp');
  await expect(bloom).toBeEnabled();
  await pick(page, 'theme', 'bloom');
  await expect(code).toHaveValue('ns2_bloom.icons-sharp');
});

test('a preview that gets ready during a color check receives a theme with its own color', async ({ page }) => {
  const held = { preview: Promise.withResolvers<void>(), source: Promise.withResolvers<void>() };
  await page.addInitScript(() => {
    const states: { theme: string; brandCss: string }[] = [];
    Object.assign(globalThis, { builderStates: states });
    addEventListener('message', (event) => {
      if (event.data?.type === 'ns-builder-state') states.push(event.data.state);
    });
  });
  await page.route('**/fresh-ui/js/preview.js', async (route) => {
    await held.preview.promise;
    await route.continue();
  });
  await page.route('**/cupertino.source.txt', async (route) => {
    await held.source.promise;
    await route.continue();
  });
  await page.goto('create/?preset=ns2_studio-utility.primary-0b5fff', { waitUntil: 'commit' });
  const root = page.frameLocator('[data-component-preview]').locator('html');
  await expect(page.locator('[data-preset-code]')).toHaveValue(
    'ns2_studio-utility.primary-0b5fff',
  );
  // The theme changes and its stylesheet is still on the way when the preview script starts.
  const requested = page.waitForRequest('**/cupertino.source.txt');
  await pick(page, 'theme', 'cupertino');
  await requested;
  held.preview.resolve();
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(root).toHaveAttribute('data-preset', 'studio-utility');
  held.source.resolve();
  await expect(root).toHaveAttribute('data-preset', 'cupertino');
  const states = await root.evaluate(() =>
    (globalThis as unknown as { builderStates: { theme: string; brandCss: string }[] })
      .builderStates.map(({ theme, brandCss }) => [theme, brandCss] as const)
  );
  const blocks = new Map(states);
  expect([...blocks.keys()]).toEqual(['studio-utility', 'cupertino']);
  expect(blocks.get('studio-utility')).not.toEqual(blocks.get('cupertino'));
  for (const [theme, css] of states) expect(css).toEqual(blocks.get(theme));
});

test('builder icons, screens and scheme drive the live preview', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  const root = page.frameLocator('[data-component-preview]').locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await pick(page, 'theme', 'studio-playful');
  await expect(checkedTheme(page)).toHaveValue('studio-playful');
  await expect(root).toHaveAttribute('data-preset', 'studio-playful');
  // The icon set is live in the preview and carried by the code.
  await pick(page, 'icons', 'sharp');
  await expect(root).toHaveAttribute('data-icons', 'sharp');
  await expect(
    page.frameLocator('[data-component-preview]').locator('svg[data-scope="icon"]').first(),
  ).toHaveAttribute('stroke-linecap', 'square');
  await expect(page.locator('[data-icon-step]')).toHaveCount(0);
  const code = await page.locator('[data-preset-code]').inputValue();
  expect(code).toBe('ns2_studio-playful.icons-sharp');
  await expect(page).toHaveURL(new RegExp('[?&]preset=' + code));
  // Screens switch in place, and links inside the preview keep the screen control in sync.
  await pick(page, 'screen', 'orders');
  await expect(root).toHaveAttribute('data-preview-ready', 'orders');
  await pointInPreview(
    page,
    page.frameLocator('[data-component-preview]').getByRole('link', { name: 'SO-10482' }).first(),
  );
  await expect(root).toHaveAttribute('data-preview-ready', 'order');
  await expect(page.locator('[data-builder] input[name="screen"][value="order"]')).toBeChecked();
  await expect(page.locator('[data-full-page]')).toHaveAttribute('href', /component=order&/);
  // The preview scheme is independent of the docs scheme once chosen.
  const other = info.project.use.colorScheme === 'dark' ? 'light' : 'dark';
  await page.locator(`[data-builder] label:has(> input[name="mode"][value="${other}"])`).click();
  await expect(root).toHaveAttribute('data-scheme', other);
  await expect(page.locator('[data-builder]')).toHaveAttribute('data-scheme', other);
  // Radio groups are keyboard operable.
  await pick(page, 'theme', 'studio-utility');
  await page.locator('[data-builder] input[name="theme"][value="studio-utility"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(checkedTheme(page)).toHaveValue('studio-cloud');
  await expect(root).toHaveAttribute('data-preset', 'studio-cloud');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await root.evaluate((html) => html.scrollWidth <= html.clientWidth),
    'builder preview iframe horizontal overflow',
  ).toBe(true);
  expect(errors).toEqual([]);
});

test(
  'display-scale presets render KPI values and charts without clipping or iframe overflow',
  async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== 'light-390' && info.project.name !== 'light-1280',
      'Layout metrics are scheme-independent; cover narrow (390) and desktop (1280) viewports.',
    );
    await page.goto('create/');
    await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
    const frame = page.frameLocator('[data-component-preview]');
    const root = frame.locator('html');
    await expect(root).toHaveAttribute('data-preview-ready', 'overview');
    for (
      const preset of ['studio-utility', 'studio-atelier', 'studio-playful', 'studio-workshop']
    ) {
      await pick(page, 'theme', preset);
      await expect(root).toHaveAttribute('data-preset', preset);
      await expect(root).toHaveAttribute('data-preview-ready', 'overview');
      const layout = await root.evaluate((html) => ({
        frameSw: html.scrollWidth,
        frameCw: html.clientWidth,
        clippedKpis: [...document.querySelectorAll<HTMLElement>('.ns-stats-grid__value')]
          .filter((node) => node.scrollWidth > node.clientWidth)
          .map((node) => `${node.textContent?.trim()}:${node.scrollWidth}>${node.clientWidth}`),
        truncatedBars: [
          ...document.querySelectorAll<HTMLElement>('[data-chart=ranking] [data-part=name]'),
        ]
          .filter((node) => node.scrollWidth > node.clientWidth)
          .map((node) => `${node.textContent?.trim()}:${node.scrollWidth}>${node.clientWidth}`),
      }));
      expect(layout.frameSw, `${preset} iframe overflow`).toBeLessThanOrEqual(layout.frameCw);
      expect(layout.clippedKpis, `${preset} clipped KPI values`).toEqual([]);
      expect(layout.truncatedBars, `${preset} truncated bar labels`).toEqual([]);
    }
  },
);

test('every registered preset renders in the builder in light and dark', async ({ page }, info) => {
  test.skip(info.project.name !== 'light-1280', 'One complete census across both schemes.');
  test.setTimeout(240_000);
  const catalog: ComponentCatalog = await (await page.request.get('assets/fresh-ui/catalog.json'))
    .json();
  const registry: {
    items: { type: string; meta?: { preset?: { id?: string } } }[];
  } = JSON.parse(await readFile(resolve(REPO, 'packages/fresh-ui/registry.json'), 'utf8'));
  const registered = registry.items.filter((item) => item.type === 'registry:theme')
    .map((item) => item.meta?.preset?.id).filter(Boolean).sort();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  const offered = await page.locator('[data-builder] input[name="theme"]').evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value).sort()
  );
  expect(offered).toEqual(registered);
  expect(catalog.presets.map((preset) => preset.id).sort()).toEqual(registered);
  const frame = page.frameLocator('[data-component-preview]');
  const root = frame.locator('html');
  for (const preset of catalog.presets) {
    await pick(page, 'theme', preset.id);
    const backgrounds: string[] = [];
    for (const scheme of ['light', 'dark']) {
      await page.locator(`[data-builder] label:has(> input[name="mode"][value="${scheme}"])`)
        .click();
      await expect(root).toHaveAttribute('data-preset', preset.id);
      await expect(root).toHaveAttribute('data-scheme', scheme);
      await expect(root).toHaveAttribute('data-preview-ready', 'overview');
      await expect(frame.locator('#preview .shop-app')).toHaveCount(1);
      const state = await root.evaluate((html) => ({
        sheet: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
          .some((link) =>
            link.href.endsWith('/presets/' + html.dataset.preset + '.css') &&
            link.sheet !== null
          ),
        radius: getComputedStyle(html).getPropertyValue('--ns-radius-control').trim(),
        background: getComputedStyle(html).backgroundColor,
        figures: [...document.querySelectorAll('.ns-stats-grid__value')].map((node) => {
          const { fontSize, lineHeight } = getComputedStyle(node);
          return { size: parseFloat(fontSize), line: parseFloat(lineHeight) };
        }),
        loading: document.querySelector('#preview > p')?.textContent ?? '',
      }));
      expect(state.sheet, preset.id + ' stylesheet').toBe(true);
      expect(state.radius, preset.id + ' radius').toBe(preset.radius);
      expect(state.loading, preset.id + ' loading notice').toBe('');
      // A figure taller than its line covers the label above it.
      expect(state.figures.length, preset.id + ' figures').toBe(4);
      for (const { size, line } of state.figures) {
        expect(size, preset.id + ' figure size').toBeLessThanOrEqual(line);
      }
      backgrounds.push(state.background);
    }
    expect(backgrounds[0], preset.id + ' designed dark scheme').not.toBe(backgrounds[1]);
  }
  expect(errors).toEqual([]);
});

test(
  'every generated registry preview mounts actual components without third-party requests',
  async ({
    page,
    context,
    baseURL,
  }, info) => {
    test.skip(
      info.project.name !== 'light-1280',
      'One complete census; the representative browser matrix runs in all projects.',
    );
    test.setTimeout(180_000);
    const origin = new URL(baseURL!).origin;
    const external = new Set<string>();
    await context.route(/^https?:\/\//, async (route) => {
      if (new URL(route.request().url()).origin !== origin) {
        external.add(route.request().url());
        await route.abort();
      } else await route.continue();
    });
    const catalog: ComponentCatalog = await (await page.request.get('assets/fresh-ui/catalog.json'))
      .json();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('create/');
    await expect(page.frameLocator('[data-component-preview]').locator('html')).toHaveAttribute(
      'data-preview-ready',
      'overview',
    );
    expect([...external]).toEqual([]);
    for (const preset of catalog.presets) {
      await pick(page, 'theme', preset.id);
      const root = page.frameLocator('[data-component-preview]').locator('html');
      await expect(root).toHaveAttribute('data-preset', preset.id);
      await expect(root).toHaveAttribute('data-preview-ready', 'overview');
      expect([...external], preset.id).toEqual([]);
      // The theme's own fonts are in use, from this site.
      await expect.poll(
        () =>
          root.evaluate(async (html) => {
            const { fonts } = html.ownerDocument;
            await fonts.ready;
            const first = (role: string) =>
              getComputedStyle(html).getPropertyValue(role).split(',')[0].trim().replace(
                /["']/g,
                '',
              );
            const used = new Set(
              ['--ns-font-sans', '--ns-font-heading', '--ns-font-mono'].map(first),
            );
            const faces = [...fonts].filter((face) => used.has(face.family.replace(/["']/g, '')));
            return [...used].every((family) =>
              faces.some((face) =>
                face.family.replace(/["']/g, '') === family && face.status === 'loaded'
              )
            );
          }),
        preset.id + ' fonts',
      ).toBe(true);
    }
    for (const screen of ['orders', 'order', 'analytics', 'command']) {
      await pick(page, 'screen', screen);
      await expect(page.frameLocator('[data-component-preview]').locator('html'))
        .toHaveAttribute('data-preview-ready', screen);
      expect([...external], screen).toEqual([]);
    }
    for (const component of catalog.components) {
      await page.goto(
        `assets/fresh-ui/preview/?component=${component.name}&theme=studio-utility&scheme=light`,
      );
      await expect(page.locator('html')).toHaveAttribute('data-preview-ready', component.name);
      await expect(page.getByText('Loading Fresh UI preview…')).toHaveCount(0);
      await expect(page.locator('#preview > *')).not.toHaveCount(0);
      expect([...external], component.name).toEqual([]);
    }
    for (
      const path of [
        'create/',
        'design-system/components/',
        ...catalog.components.map((c) => 'design-system/components/' + c.name + '/'),
      ]
    ) {
      const html = await (await page.request.get(path)).text();
      expect(html, path).toContain(
        'href="https://github.com/rickylabs/netscript/edit/main/docs/site/design-system/components.page.ts"',
      );
    }
    expect(errors).toEqual([]);
  },
);

test('the first screen is finished HTML, and its first use keeps its elements', async ({ browser, page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (/\/(?:live|overview)-[^/]+\.js$/.test(request.url())) scripts.push(request.url());
  });
  const frame = page.frameLocator('[data-component-preview]');
  const root = frame.locator('html');
  const screen = frame.locator('#preview');
  await page.goto('create/');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  // The four trends ship in the first screen and need no controls on hydration.
  const trends = screen.locator('.ns-stats-grid__sparkline [data-chart=trend] svg');
  await expect(trends).toHaveCount(4);
  const finished = await screen.evaluateHandle((node) => ({
    elements: Array.from(node.querySelectorAll('*')),
    text: node.textContent,
  }));
  await frame.getByRole('heading', { level: 1 }).evaluate((node) =>
    node.setAttribute('data-kept', '')
  );
  // A change of the style alone needs no component code.
  await openCode(page, 'ns2_studio-utility.density-comfortable');
  await expect(root).toHaveAttribute('data-density', 'comfortable');
  expect(scripts).toEqual([]);
  await expect(root).not.toHaveAttribute('data-preview-live');

  await pointInPreview(page, frame.getByRole('heading', { level: 1 }), false);
  await expect(root).toHaveAttribute('data-preview-live', 'true');
  expect(scripts.length).toBeGreaterThan(0);
  await expect(trends).toHaveCount(4);
  // OverTime adds its keyboard control and readout only once the chart is interactive.
  await expect(screen.locator('[data-chart=axes] input[data-part=keys]')).toHaveCount(1);
  await expect(screen.locator('[data-chart=axes] [data-part=readout]')).toHaveCount(1);
  expect(
    await screen.evaluate((node, before) => ({
      kept: before.elements.every((el) => node.contains(el)),
      sameText: node.textContent === before.text,
      added: Array.from(node.querySelectorAll('*')).filter((el) => !before.elements.includes(el))
        .map((el) => el.getAttribute('data-part')),
    }), finished),
  ).toEqual({ kept: true, sameText: true, added: ['keys', 'readout'] });
  await finished.dispose();
  await expect(frame.locator('h1[data-kept]')).toHaveCount(1);

  // A theme has its own charts, so the finished screen draws them with the component code.
  await page.goto('create/');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(root).not.toHaveAttribute('data-preview-live');
  const sales = screen.locator('[data-chart=axes]');
  await expect(sales).toHaveAttribute('data-form', 'area');
  await openCode(page, 'studio-cloud');
  await expect(root).toHaveAttribute('data-flavor', 'cloud');
  await expect(sales).toHaveAttribute('data-form', 'bars');
  await expect(root).toHaveAttribute('data-preview-live', 'true');

  // A click that comes before the components waits for them.
  await page.goto('create/');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(root).not.toHaveAttribute('data-preview-live');
  await frame.locator('.shop-search').evaluate((node) => (node as HTMLElement).click());
  await expect(root).toHaveAttribute('data-preview-ready', 'command');

  // Another first screen replaces the finished one.
  await page.goto('assets/fresh-ui/screens/?component=orders');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
  await expect(page.locator('#preview .shop-app')).toHaveCount(1);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Orders', { useInnerText: true });
  await expect(heading).toHaveAccessibleName('Orders');

  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: page.url() });
  const plain = await context.newPage();
  await plain.goto(new URL('./', page.url()).href);
  await expect(plain.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(plain.locator('.ns-stats-grid__sparkline [data-chart=trend] svg')).toHaveCount(4);
  await context.close();
});

test('an early click on an icon arrives once, when its button works', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route('**/js/live-*.js', async (route) => {
    await held;
    await route.continue();
  });
  // The pointer is over the screen before its theme is there. The theme does not wait for the rest.
  await page.route('**/presets.json', async (route) => {
    await page.getByRole('heading', { level: 1 }).dispatchEvent('pointerover');
    await route.continue();
  });
  await page.goto('assets/fresh-ui/screens/?component=overview');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  const arrived = await page.evaluateHandle(() => {
    const names: (string | null | undefined)[] = [];
    document.addEventListener(
      'click',
      (event) =>
        names.push((event.target as Element).closest('button')?.getAttribute('aria-label')),
    );
    return names;
  });
  const icon = page.getByRole('button', { name: 'Settings' }).locator('svg');
  const click = () => icon.dispatchEvent('click');
  await click();
  await click();
  expect(await arrived.jsonValue()).toEqual([]);
  release();
  await expect(page.locator('html')).toHaveAttribute('data-preview-live', 'true');
  await expect.poll(() => arrived.jsonValue()).toEqual(['Settings']);
  await click();
  expect(await arrived.jsonValue()).toEqual(['Settings', 'Settings']);
});

test('the first screen works without the files that come later', async ({ page }) => {
  const screens = 'assets/fresh-ui/screens/?component=overview';
  const root = page.locator('html');
  const title = page.getByRole('heading', { level: 1 });
  // The default look needs no script, also in dark mode.
  await page.route('**/js/preview.js', (route) => route.abort());
  await page.goto(screens + '&scheme=dark');
  await expect(title).toBeVisible();
  await expect(root).toHaveAttribute('data-scheme', 'dark');
  await expect(root).not.toHaveAttribute('data-preview-wait');
  await page.unroute('**/js/preview.js');

  // A theme that does not load leaves the default theme.
  await page.route('**/presets/studio-cloud.css', (route) => route.abort());
  await page.goto(screens + '&theme=studio-cloud');
  await expect(title).toBeVisible();
  await expect(page.locator('#preview-tokens')).toHaveCount(1);
  await page.unroute('**/presets/studio-cloud.css');

  // Without the components, themes still work, and the next use tries again.
  const frame = page.frameLocator('[data-component-preview]');
  const preview = frame.locator('html');
  await page.route('**/js/live-*.js', (route) => route.abort());
  await page.goto('create/');
  await expect(preview).toHaveAttribute('data-preview-ready', 'overview');
  const failed = page.waitForEvent('requestfailed');
  await frame.getByRole('heading', { level: 1 }).dispatchEvent('pointerover');
  await failed;
  await openCode(page, 'studio-cloud');
  await expect(preview).toHaveAttribute('data-flavor', 'cloud');
  await expect(preview).not.toHaveAttribute('data-preview-live');
  // A screen that does not load leaves the one on the page, and the next theme still applies.
  await pick(page, 'screen', 'orders');
  await expect(page.locator('[data-builder-status]')).toContainText('did not load');
  await pick(page, 'theme', 'studio-workshop');
  await expect(preview).toHaveAttribute('data-flavor', 'workshop');
  await expect(frame.getByRole('heading', { level: 1 })).toHaveText('Overview');
  await pick(page, 'screen', 'overview');
  await pick(page, 'theme', 'studio-cloud');
  await page.unroute('**/js/live-*.js');
  await frame.getByRole('heading', { level: 1 }).dispatchEvent('pointerover');
  await expect(preview).toHaveAttribute('data-preview-live', 'true');
  await expect(preview).toHaveAttribute('data-flavor', 'cloud');
});

test('a shared theme does not show the default theme first', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route('**/presets/studio-cloud.css', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('create/?preset=ns2_studio-cloud', { waitUntil: 'commit' });
  const frame = page.frameLocator('[data-component-preview]');
  const root = frame.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(root).toHaveAttribute('data-preview-wait', 'builder');
  expect(await frame.locator('#preview').evaluate((node) => getComputedStyle(node).visibility))
    .toBe('hidden');
  release();
  await expect(frame.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(root).toHaveAttribute('data-flavor', 'cloud');
});

test('the components screen shows an open dialog and menu that also work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('assets/fresh-ui/screens/?component=components');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await expect(page.locator('#preview .shop-grid > *')).toHaveCount(15);
  expect(await page.evaluate(() => [scrollY, document.activeElement === document.body])).toEqual([
    0,
    true,
  ]);
  expect(await root.evaluate((html) => html.scrollWidth <= html.clientWidth)).toBe(true);

  // Closed, the dialog stands on the page, but no key or click reaches its buttons.
  const dialog = page.locator('.shop-stage dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveJSProperty('open', false);
  await expect(dialog).toHaveJSProperty('inert', true);
  const open = page.getByRole('button', { name: 'Open as a dialog' });
  // It stands on the dark ground behind the dialog, so it needs a ground of its own.
  await expect(open).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await open.click();
  await expect(dialog).toHaveJSProperty('open', true);
  await expect(dialog).toHaveJSProperty('inert', false);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveJSProperty('open', false);
  await expect(dialog).toHaveJSProperty('inert', true);
  await expect(open).toBeFocused();

  const menu = page.locator('.shop-still-menu .ns-menu-items__content');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveJSProperty('inert', true);
  const actions = page.getByRole('button', { name: 'Actions', exact: true });
  await actions.click();
  await expect(actions).toHaveAttribute('aria-expanded', 'true');
  await expect(menu).toHaveJSProperty('inert', false);
  await expect(menu.getByRole('menuitem', { name: 'Edit order' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(actions).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toHaveJSProperty('inert', true);

  // An entry of the navigation leads to the part that shows it.
  await page.goto('assets/fresh-ui/screens/?component=orders');
  await expect(root).toHaveAttribute('data-preview-ready', 'orders');
  await page.locator('a[href="?component=components&part=products"]').evaluate((link) =>
    (link as HTMLElement).click()
  );
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await expect(page.locator('#products')).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(new URL(page.url()).searchParams.get('part')).toBe('products');
  expect(errors).toEqual([]);
});

test('the components screen names its messages and filters its products', async ({ page }) => {
  await page.goto('assets/fresh-ui/screens/?component=components');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'components');
  const email = page.getByRole('textbox', { name: 'Email' });
  await expect(email).toHaveAccessibleDescription('Enter a complete email address.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('textbox', { name: 'Note' }))
    .toHaveAccessibleDescription('Only your team can read this. 33 / 200');

  const products = page.locator('#products');
  const name = products.locator('strong');
  await expect(name).toHaveCount(6);
  await products.getByRole('button', { name: 'Sold out' }).click();
  await expect(name).toHaveText(['Brass candlestick']);
  await expect(products.getByText('1 of 5')).toBeVisible();

  const highest = page.getByRole('slider', { name: 'Highest price' });
  await highest.press('ArrowRight');
  await expect(page.getByText('$40 to $145')).toBeVisible();
});

test(
  'the analytics screen answers every question and asks again for its styles',
  async ({ page }, info) => {
    const styles: string[] = [];
    await page.route('**/more-charts.css', async (route) => {
      styles.push(route.request().url());
      // The server refuses the first request.
      if (styles.length === 1) await route.fulfill({ status: 503 });
      else await route.continue();
    });
    // The shares are a ring here, whatever form the theme has for them.
    await page.goto('assets/fresh-ui/screens/?component=overview&chart-share=ring');
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
    if (info.project.use.viewport!.width < 700) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
    }
    // The first screen needs none of these charts.
    expect(styles).toEqual([]);
    await page.getByRole('link', { name: 'Analytics' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'analytics');
    expect(styles).toHaveLength(2);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics');

    for (const question of Object.keys(CHART_QUESTIONS)) {
      const card = page.locator('#chart-' + question);
      await expect(card.locator('.ns-plot').first(), question).toBeVisible();
      await expect(card.locator('[data-part="message"]'), question).toHaveCount(0);
    }
    // Without its styles, a ring is flat, and the days stand below each other.
    const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
    const ring = await box('#chart-share [data-shape="arc"]');
    expect(ring.height).toBeGreaterThan(100);
    expect(ring.width).toBeCloseTo(ring.height, 0);
    // Every row of cards is full, and its cards end together.
    const gaps = await page.locator('.shop-grid').evaluate((grid) => {
      const rows = new Map<number, DOMRect[]>();
      for (const card of grid.children) {
        const rect = card.getBoundingClientRect();
        const top = Math.round(rect.top);
        rows.set(top, [...rows.get(top) ?? [], rect]);
      }
      const right = grid.getBoundingClientRect().right;
      return [...rows.values()].flatMap((cards) => [
        right - Math.max(...cards.map((card) => card.right)),
        ...cards.map((card) => card.bottom - cards[0].bottom),
      ]).filter((gap) => Math.abs(gap) > 1);
    });
    expect(gaps).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const { violations } = await new AxeBuilder({ page }).include('.shop-page').analyze();
    expect(violations).toEqual([]);
  },
);

test('a screen without its styles leaves the last one, and opens later', async ({ page }) => {
  let requests = 0;
  await page.route('**/more-charts.css', async (route) => {
    requests++;
    if (requests <= 2) await route.fulfill({ status: 503 });
    else await route.continue();
  });
  await page.goto('assets/fresh-ui/screens/?component=overview');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  // On a phone the link stands in a closed drawer.
  const open = () => page.locator('a[href*="component=analytics"]').first().dispatchEvent('click');
  const refused = page.waitForEvent('pageerror');
  await open();
  await refused;
  expect(requests).toBe(2);
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(page.locator('#chart-share')).toHaveCount(0);
  await open();
  await expect(root).toHaveAttribute('data-preview-ready', 'analytics');
  await expect(page.locator('#chart-share .ns-plot')).toBeVisible();
});

for (const theme of ['bloom', 'brutal']) {
  test(`every screen has a whole link in the top bar of ${theme}`, async ({ page }, info) => {
    test.skip(info.project.use.viewport!.width < 700, 'On a phone the links stand in a drawer.');
    // Bloom names only the open screen, and this one has the longest name.
    await page.goto(`assets/fresh-ui/screens/?component=components&theme=${theme}`);
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'components');
    // Windows takes this much of the page for its scroll bar.
    await page.addStyleTag({ content: 'html { padding-inline-end: 15px; }' });
    for (const width of [1025, 1060, 1088, 1089, 1104, 1105, 1180, 1264, 1265, 1344, 1345]) {
      await page.setViewportSize({ width, height: 800 });
      const hidden = await page.locator('.ns-dashboard__sidebar-body')
        .evaluate((bar) => bar.scrollWidth - bar.clientWidth);
      expect(hidden, `at ${width}`).toBe(0);
    }
  });
}

test('amounts and states keep their place in the theme with the widest text', async ({ page }) => {
  await page.goto('assets/fresh-ui/screens/?component=components&theme=studio-atelier');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'components');
  await page.evaluate(() => document.fonts.ready);
  const broken = await page.locator('.shop-page').evaluate((root) => {
    const lines = (node: Element): number => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return new Set([...range.getClientRects()].map(({ bottom }) => Math.round(bottom))).size;
    };
    const values = [...root.querySelectorAll('.ns-facts dd')].filter((node) =>
      !/\s/.test(node.textContent ?? '')
    );
    const amounts = [...root.querySelectorAll('.shop-num'), ...values].filter((node) =>
      lines(node) > 1 ||
      node.getBoundingClientRect().right > node.parentElement!.getBoundingClientRect().right + 1
    );
    const cells = [...root.querySelectorAll('.shop-states td > *')].filter((node) =>
      node.getBoundingClientRect().right > node.parentElement!.getBoundingClientRect().right + 1 ||
      node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline'
    );
    return [...amounts, ...cells].map((node) => node.textContent);
  });
  expect(broken).toEqual([]);
  // On a phone the name of the state stands beside each control, because the header is gone.
  const named = await page.locator('.shop-states').evaluate((table) =>
    getComputedStyle(table.querySelector('thead')!).display !== 'none' ||
    [...table.querySelectorAll('td[data-label]')].every((cell) =>
      getComputedStyle(cell, '::before').content === `"${cell.getAttribute('data-label')}"`
    )
  );
  expect(named).toBe(true);
});

test('the command palette of the preview shows its whole placeholder', async ({ page }) => {
  await page.goto('assets/fresh-ui/screens/?component=command');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'command');
  const palette = page.locator('.shop-command-layer .ns-cmdk');
  const [width, room] = await palette.evaluate((node) => [
    node.getBoundingClientRect().width,
    node.closest('.shop-command-layer')!.clientWidth,
  ]);
  expect(width).toBeGreaterThan(Math.min(590, room - 40));
  expect(
    await palette.getByRole('combobox').evaluate((node) => {
      const input = node as HTMLInputElement;
      input.value = input.placeholder;
      return input.scrollWidth <= input.clientWidth;
    }),
  ).toBe(true);
});

test('builder initial requests obey payload budgets and defer the catalog, codec and unrelated previews', async ({ page }) => {
  const responses = new Map<string, BrowserResponse>();
  const requests: string[] = [];
  const failures: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(response.url());
    if (response.url().endsWith('.js') || response.url().endsWith('.json')) {
      responses.set(response.url(), response);
    }
  });
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute(
    'data-builder-ready',
    'true',
  );
  await expect(page.frameLocator('[data-component-preview]').locator('html'))
    .toHaveAttribute(
      'data-preview-ready',
      'overview',
    );
  await page.waitForLoadState('networkidle');
  expect(failures).toEqual([]);
  expect(requests.some((url) => /\/catalog\.json(?:$|\?)/.test(url))).toBe(
    false,
  );
  expect(
    requests.some((url) =>
      /\/(?:brand|preset|builder-search|builder-shuffle|code-block|markdown|message)-[^/]+\.js$/
        .test(url)
    ),
  )
    .toBe(false);
  const measured = async (
    kind: 'builderJavaScript' | 'previewJavaScript' | 'builderPresets',
  ) => {
    const assets = await Promise.all(
      [...responses].filter(([url]) =>
        kind === 'builderPresets' ? url.endsWith('/presets.json') : url.endsWith('.js')
      ).map(([, response]) => response.body()),
    );
    expect(assets.length).toBeGreaterThan(0);
    const bytes = assets.reduce(
      (sum, asset) => ({
        raw: sum.raw + asset.byteLength,
        gzip: sum.gzip + gzipSync(asset).byteLength,
      }),
      { raw: 0, gzip: 0 },
    );
    expect(bytes.raw, kind + ' raw').toBeLessThanOrEqual(
      PAYLOAD_BUDGETS[kind].raw,
    );
    expect(bytes.gzip, kind + ' gzip').toBeLessThanOrEqual(
      PAYLOAD_BUDGETS[kind].gzip,
    );
  };
  await measured('builderJavaScript');
  await measured('builderPresets');
  expect(requests.some((url) => /\/live-[^/]+\.js$/.test(url))).toBe(false);
  responses.clear();
  await pointInPreview(
    page,
    page.frameLocator('[data-component-preview]').getByRole('heading', { level: 1 }),
    false,
  );
  await expect(page.frameLocator('[data-component-preview]').locator('html'))
    .toHaveAttribute('data-preview-live', 'true');
  await measured('previewJavaScript');
  // The normal shared-link entry must stay small as well as a fresh /create navigation.
  await expect(page).toHaveURL(/[?&]preset=ns2_/);
  responses.clear();
  requests.length = 0;
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await expect(page.frameLocator('[data-component-preview]').locator('html')).toHaveAttribute(
    'data-preview-ready',
    'overview',
  );
  await page.waitForLoadState('networkidle');
  expect(requests.some((url) => /\/(?:preset|builder-search)-[^/]+\.js$/.test(url))).toBe(false);
  await measured('builderJavaScript');
  await measured('builderPresets');
  await openCode(page, 'studio-cloud');
  await expect(checkedTheme(page)).toHaveValue('studio-cloud');
  expect(requests.some((url) => /\/preset-[^/]+\.js$/.test(url))).toBe(true);
  expect(requests.some((url) => /\/catalog\.json(?:$|\?)/.test(url))).toBe(
    false,
  );
});

test('each component form stops at a closer wrapper and fits the phone card', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/screens/?component=components&theme=tactile&tabs=keys&dialogs=page',
  );
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await expect(root).toHaveAttribute('data-form-tabs', 'keys');
  const results = await page.evaluate((forms) => {
    const root = document.documentElement;
    const dialog = document.querySelector('.shop-stage')!;
    const tools = document.querySelector('.shop-widget .shop-tools')!;
    const overflow = [];
    for (const dir of ['ltr', 'rtl']) {
      root.dir = dir;
      for (const tabs of forms.tabs) {
        root.setAttribute('data-form-tabs', tabs);
        for (const node of [dialog, tools]) {
          if (node.scrollWidth > node.clientWidth + 1) overflow.push([dir, tabs, node.className]);
        }
      }
    }
    root.removeAttribute('data-form-tabs');
    root.removeAttribute('data-form-dialogs');
    // Use a probe in each compiled scope. Both a local choice and a return to the default
    // must cut off the surrounding form without changing the element outside the wrapper.
    const sheet = document.querySelector<HTMLLinkElement>('link[href$="forms.css"]')!.sheet!;
    const scopes = Array.from(sheet.cssRules) as CSSScopeRule[];
    const missed = [];
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    const outside = document.createElement('i');
    const inside = document.createElement('i');
    outside.className = inside.className = 'probe';
    inner.append(inside);
    outer.append(outside, inner);
    document.body.append(outer);
    const probe = (element: Element) => getComputedStyle(element).getPropertyValue('--probe');
    for (const [key, values] of Object.entries(forms)) {
      const attr = 'data-form-' + key;
      for (const value of values) {
        const scope = scopes.find((s) => s.start === '[' + attr + '="' + value + '"]');
        if (!scope) {
          missed.push([key, value, 'scope']);
          continue;
        }
        scope.insertRule('.probe { --probe: ' + value + ' }');
      }
      for (const [i, value] of values.entries()) {
        const other = values[(i + 1) % values.length];
        outer.setAttribute(attr, value);
        inner.setAttribute(attr, other);
        if (probe(outside) !== value || probe(inside) !== other) missed.push([key, value, other]);
        inner.setAttribute(attr, '');
        if (probe(inside)) missed.push([key, value, 'reset']);
      }
      outer.removeAttribute(attr);
      inner.removeAttribute(attr);
    }
    return { overflow, missed, count: scopes.length };
  }, COMPONENT_FORMS);
  expect(results).toEqual({ overflow: [], missed: [], count: 120 });
});

test('component forms follow the theme fonts and control shadow', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/screens/?component=components&theme=studio-utility&paging=keys&dates=type&messages=log&empty=prompt',
  );
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await expect(root).toHaveAttribute('data-form-paging', 'keys');
  await root.evaluate(({ style }) => {
    style.setProperty('--ns-font-number', 'serif');
    style.setProperty('--ns-font-label', 'cursive');
    style.setProperty('--ns-shadow-control-x', '3px');
    style.setProperty('--ns-shadow-control-y', '4px');
    style.setProperty('--ns-control-shadow-color', 'navy');
  });
  const keys = page.locator('.shop-grid .ns-pagination__key');
  const other = keys.and(page.locator('[data-type="page"]:not([aria-current])')).first();
  await expect(other).toHaveCSS('font-family', 'serif');
  await expect(other).toHaveCSS('box-shadow', 'rgb(0, 0, 128) 3px 4px 0px 0px');
  await expect(keys.and(page.locator('[aria-current="page"]')).first()).toHaveCSS(
    'box-shadow',
    'none',
  );
  await expect(keys.and(page.locator('[data-type="next"]')).first()).toHaveCSS(
    'font-family',
    'cursive',
  );
  await expect(page.locator('.ns-calendar button[data-part="day"]').first()).toHaveCSS(
    'font-family',
    'serif',
  );
  await expect(page.locator('.shop-grid .ns-inline-notice').first()).toHaveCSS(
    'font-family',
    'cursive',
  );
  await expect(page.locator('.shop-grid .ns-empty-state__heading').first()).toHaveCSS(
    'font-family',
    'cursive',
  );
});

test('dark notices and selected tab counts retain readable text', async ({ page }) => {
  for (const theme of ['studio-utility', 'studio-cloud', 'liquid', 'brutal']) {
    const form = theme === 'brutal' ? 'card' : 'dark';
    await page.goto(
      `assets/fresh-ui/screens/?component=components&messages=${form}&tabs=pills&theme=${theme}`,
    );
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-preview-ready', 'components');
    await expect(root).toHaveAttribute('data-form-messages', form);
    const notices = page.locator('.shop-grid .ns-inline-notice');
    await expect(notices.first()).toBeVisible();
    const count = page.locator('.shop-tools [data-selected="true"] .ns-toggle-group__count');
    await expect(count).toBeVisible();
    await expect(count).toHaveCSS('opacity', '1');
    const { violations } = await new AxeBuilder({ page })
      .include('.shop-grid .ns-inline-notice')
      .include('.shop-tools .ns-toggle-group')
      .withRules(['color-contrast'])
      .analyze();
    expect(violations, theme).toEqual([]);
  }
});

test('tinted labels and pressed actions stay readable on NS One', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/screens/?component=components&theme=ns-one&buttons=soft&badges=icon&tabs=keys',
  );
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  await expect(root).toHaveAttribute('data-preset', 'ns-one');
  await expect(root).toHaveAttribute('data-form-buttons', 'soft');
  const action = page.locator('.shop-grid .ns-btn[data-variant="destructive"]:enabled').first();
  await expect(action).toBeVisible();
  const check = () =>
    new AxeBuilder({ page }).include('.shop-grid').withRules(['color-contrast']).analyze();
  expect((await check()).violations).toEqual([]);
  await action.hover();
  await page.mouse.down();
  try {
    expect((await check()).violations).toEqual([]);
  } finally {
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
});

test('the page of a link preview opens in the window and not in its frame', async ({ page }) => {
  await page.goto('design-system/components/link-preview/');
  const frame = page.frameLocator('iframe.ns-component-preview');
  const link = frame.getByRole('link', { name: 'route contract', exact: true });
  await link.scrollIntoViewIfNeeded();
  await link.hover();
  const preview = frame.locator('.ns-link-preview__in[data-in]');
  await expect(preview).toContainText('Routing and route contracts');
  // The frame is high enough for the whole preview.
  const isInside = await preview.evaluate((it) =>
    it.getBoundingClientRect().bottom <= document.documentElement.clientHeight
  );
  expect(isInside).toBe(true);
  await link.click();
  await expect(page).toHaveURL(/\/web-layer\/route\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Routing');
});
