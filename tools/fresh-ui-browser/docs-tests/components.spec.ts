import { AxeBuilder } from '@axe-core/playwright';
import { CHART_QUESTIONS } from '../../../packages/charts/src/domain/questions.ts';
import { COMPONENT_FORMS } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { expect, test } from '@playwright/test';
import type { ComponentCatalog } from '../../docs-site/fresh-ui/catalog.ts';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeStylePolicy } from '../../docs-site/style-policy.ts';
import {
  app,
  chooseTheme,
  leaveFullSize,
  openBuilder,
  openCode,
  openFullSize,
  root as appRoot,
  savesData,
} from './builder-controls.ts';
import { FRONT_FONTS } from '../../docs-site/fresh-ui/create/facts.ts';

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
    const builder = 'tools/docs-site/fresh-ui/create/styles/';
    for (const name of ['list', 'wall', 'edit']) {
      expected[`create/${name}.css`] = [`${builder}${name}.css`];
    }
    expected['create/page.css'] = [
      'apps/docs/landing/styles/tokens.css',
      'apps/docs/landing/styles/controls.css',
      ...['page', 'front', 'take'].map((name) => `${builder}${name}.css`),
    ];
    // The catalog of font names is large, so each font has a file with its own part of it.
    const catalog = 'docs/site/assets/fonts/catalog/names.css';
    const lines = (await readFile(resolve(REPO, catalog), 'utf8')).split('\n');
    const names = new Map(lines.flatMap((line, i) => {
      const id = /^\[data-font='([\w-]+)'\]/.exec(line)?.[1];
      return id ? [[id, lines[i - 1]] as const] : [];
    }));
    const parts = new Map([...names].map(([id, face]) => [`create/names/${id}.css`, face]));
    parts.set('create/names/front.css', FRONT_FONTS.map((id) => names.get(id)).join('\n'));
    for (const path of parts.keys()) expected[path] = [catalog];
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
      const source = parts.get(asset.path) ?? (await Promise.all(sources.map(async (path) => {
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
    'design-system/components/button/',
    'design-system/components/command-palette/',
  ]
) {
  test(`Fresh UI reference: ${path}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(path);
    const component = path.includes('command-palette') ? 'command-palette' : 'button';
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

test(
  'display-scale presets render KPI values and charts without clipping or page overflow',
  async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== 'light-390' && info.project.name !== 'light-1280',
      'Layout metrics are scheme-independent; cover narrow (390) and desktop (1280) viewports.',
    );
    const root = page.locator('html');
    for (
      const preset of ['studio-utility', 'studio-atelier', 'studio-playful', 'studio-workshop']
    ) {
      await page.goto(`assets/fresh-ui/screens/?component=overview&theme=${preset}`);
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
      expect(layout.frameSw, `${preset} overflow`).toBeLessThanOrEqual(layout.frameCw);
      expect(layout.clippedKpis, `${preset} clipped KPI values`).toEqual([]);
      expect(layout.truncatedBars, `${preset} truncated bar labels`).toEqual([]);
    }
  },
);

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
    for (const screen of ['overview', 'orders', 'order', 'analytics', 'command']) {
      await page.goto(`assets/fresh-ui/screens/?component=${screen}`);
      await expect(page.locator('html')).toHaveAttribute('data-preview-ready', screen);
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
  const frame = app(page);
  const root = appRoot(page);
  const screen = frame.locator('#preview');
  // What loads ahead of its use says nothing about what a change needs.
  await savesData(page);
  await openBuilder(page);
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

  await openFullSize(page);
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
  await chooseTheme(page, 'Cloud');
  await expect(root).toHaveAttribute('data-flavor', 'cloud');
  await expect(sales).toHaveAttribute('data-form', 'bars');
  await expect(root).toHaveAttribute('data-preview-live', 'true');

  // A click that comes before the components waits for them.
  await page.goto('assets/fresh-ui/screens/?component=overview');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  await page.locator('.shop-search').evaluate((node) => (node as HTMLElement).click());
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'command');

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
  const frame = app(page);
  const preview = appRoot(page);
  await page.route('**/js/live-*.js', (route) => route.abort());
  await openBuilder(page);
  await expect(preview).toHaveAttribute('data-preview-ready', 'overview');
  await openFullSize(page);
  await expect(page.locator('.notice')).toHaveText(/^A part of the app did not load\./);
  await leaveFullSize(page);
  await chooseTheme(page, 'Cloud');
  await expect(preview).toHaveAttribute('data-flavor', 'cloud');
  await expect(preview).not.toHaveAttribute('data-preview-live');
  // A screen that does not load leaves the one on the page, and the next theme still applies.
  // On a phone its link stands in the navigation, which needs the components.
  await frame.locator('a[href="?component=orders"]').first().dispatchEvent('click');
  await expect(page.locator('.notice')).toHaveText(/^A part of the app did not load\./);
  await chooseTheme(page, 'Workshop');
  await expect(preview).toHaveAttribute('data-flavor', 'workshop');
  await expect(frame.getByRole('heading', { level: 1 })).toHaveText('Overview');
  await page.unroute('**/js/live-*.js');
  await openFullSize(page);
  await expect(preview).toHaveAttribute('data-preview-live', 'true');
  await expect(preview).toHaveAttribute('data-flavor', 'workshop');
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
  const styles = '**/more-charts.css';
  await page.route(styles, (route) => route.fulfill({ status: 503 }));
  await page.goto('assets/fresh-ui/screens/?component=overview');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  // On a phone the link stands in a closed drawer.
  const open = () => page.locator('a[href*="component=analytics"]').first().dispatchEvent('click');
  const refused = page.waitForEvent('pageerror');
  await open();
  await refused;
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(page.locator('#chart-share')).toHaveCount(0);
  await page.unroute(styles);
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

test('the categories together grow as much as the revenue', async ({ page }) => {
  await page.goto('assets/fresh-ui/preview/?component=overview&chart-ranking=table');
  const all = page.locator('[data-chart=ranking] tfoot em');
  const revenue = page.getByRole('main').getByText(/^\+\d+\.\d%$/).first();
  await expect(all).toHaveText((await revenue.textContent())!);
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
  const preview = frame.locator('.ns-link-preview:popover-open');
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

test('a submenu of the examples opens where the page has room for it', async ({ page }, info) => {
  test.skip(info.project.name !== 'light-1280', 'It shows both widths itself.');
  for (const [width, isBeside] of [[390, false], [1440, true]] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const component of ['menubar', 'context-menu']) {
      await page.goto(`design-system/components/${component}/`);
      const frame = page.frameLocator('iframe.ns-component-preview');
      await expect(frame.locator('html')).toHaveAttribute('data-preview-ready', component);
      const row = (name: string) =>
        frame.getByRole('menuitem', { name, exact: true }).filter({ visible: true });
      const menu = (name: string) => frame.getByRole('menu', { name, exact: true });
      if (component === 'menubar') await row('Order 1042').click();
      else await frame.getByRole('group').click({ button: 'right', position: { x: 8, y: 8 } });
      await row('Send to').click();
      const first = await menu('Order 1042').boundingBox();
      await expect.poll(async () => (await menu('Send to').boundingBox())!.x > first!.x)
        .toBe(isBeside);
      // The frame is high enough for both menus.
      const isInside = await row('Cancel order').evaluate((last) =>
        last.getBoundingClientRect().bottom <= document.documentElement.clientHeight
      );
      expect(isInside, `${component} ${width}`).toBe(true);
      await row('Accounting').click();
      await expect(frame.getByRole('status')).toHaveText('Order sent: Accounting');
      await expect(menu('Order 1042')).toBeHidden();
    }
  }
});
