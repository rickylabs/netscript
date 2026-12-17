/// <reference lib="dom" />
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import type { AxeResults } from 'axe-core';
import process from 'node:process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertStableBaseline,
  type AxeBaseline,
  collectTargetDescriptors,
  confirmStableTarget,
  fingerprints,
  stabilizationPlan,
  stableTarget,
  verifyAccessibility,
} from '../accessibility.ts';

const baseline = JSON.parse(
  readFileSync(new URL('../axe-baseline.json', import.meta.url), 'utf8'),
) as AxeBaseline;

/**
 * Replace positional axe targets with stable S3 part/slot identities read from the live DOM, and
 * prove in the page that each stable target selects the scanned node and no other.
 */
async function attachStableTargets(
  page: Page,
  violations: AxeResults['violations'],
): Promise<void> {
  for (const violation of violations) {
    if (violation.impact !== 'serious' && violation.impact !== 'critical') continue;
    for (const node of violation.nodes) {
      const plan = stabilizationPlan(node.target);
      if (!plan) continue;
      const descriptors = await page.evaluate(collectTargetDescriptors, plan);
      const stable = stableTarget(node.target, descriptors);
      await page.evaluate(confirmStableTarget, {
        selector: plan.selector,
        stable: stable[0] as string,
      });
      Object.assign(node, { stableTarget: stable });
    }
  }
}
const controls = (process.env.FRESH_UI_AXE_NEGATIVE_CONTROL ?? '').split(',');
if (
  controls.some((control) =>
    !['', '1', 'new-rule', 'new-target', 'duplicate', 'stale'].includes(control)
  )
) {
  throw new Error('Unknown FRESH_UI_AXE_NEGATIVE_CONTROL mode');
}
import { APP_DIR, routeName, ROUTES, THEME_STORAGE_KEY } from '../settings.ts';

const tokenData = JSON.parse(readFileSync(join(APP_DIR, 'assets/tokens.json'), 'utf8')) as {
  ramps: unknown[];
  allRamps: unknown[];
};
const fontData = JSON.parse(readFileSync(join(APP_DIR, 'assets/fonts.json'), 'utf8')) as {
  imports: Record<string, string[]>;
};

for (const destination of ['Home', 'Components', 'Gallery button']) {
  test(`leaving an NS One preview for ${destination} restores the configured document theme`, async ({ page }) => {
    const galleryButton = destination === 'Gallery button';
    await page.goto(
      galleryButton ? '/design/components?preset=ns-one' : '/design/tokens?preset=ns-one',
    );
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ns-one');
    await expect(page.locator('link[href="/presets/ns-one.css"]'))
      .toHaveCount(1);
    if (galleryButton) {
      await page.getByRole('link', { name: /Browse the .*token vocabulary/ }).click();
    } else {
      const sidebarToggle = page.getByRole('button', { name: 'Open sidebar', exact: true });
      if (await sidebarToggle.isVisible()) {
        await sidebarToggle.click();
        await expect(page.locator('[data-sidebar]')).toHaveAttribute('data-state', 'open');
      }
      await page.locator('a.ns-dashboard__nav-item', { hasText: destination }).click();
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio');
    await expect(page.locator('html')).toHaveAttribute(
      'data-density',
      'compact',
    );
    await expect(page.locator('html')).toHaveAttribute('data-flavor', 'utility');
    await expect(page.locator('link[rel="stylesheet"][href^="/presets/"]'))
      .toHaveCount(0);
    const fontLinks = () =>
      page.locator('link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]').evaluateAll((
        links,
      ) => links.map((link) => link.getAttribute('href')));
    expect(await fontLinks()).toEqual(fontData.imports['studio-utility']);
    await page.goBack();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ns-one');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
    expect(await page.locator('html').getAttribute('data-flavor')).toBeNull();
    await expect(page.locator('link[href="/presets/ns-one.css"]')).toHaveCount(1);
    expect(await fontLinks()).toEqual(fontData.imports['ns-one']);
  });
}

test('/design/components hydrates SecretField, KeyValueEditor, and ChipsInput islands', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  const response = await page.goto('/design/components');
  expect(response?.status()).toBe(200);

  // SecretField island hydrates: Replace enters rotating mode & focuses password input; Escape cancels.
  const secretRoot = page.locator('#gallery-secret-set');
  await expect(secretRoot).toHaveAttribute('data-state', 'set');
  await secretRoot.getByRole('button', { name: 'Replace' }).click();
  await expect(secretRoot).toHaveAttribute('data-state', 'rotating');
  await expect(secretRoot.locator('input[type="password"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(secretRoot).toHaveAttribute('data-state', 'set');

  // KeyValueEditor island hydrates: Add row appends a 3rd row and focuses its key input.
  const kvRoot = page.locator('#gallery-kv-headers');
  const kvRows = kvRoot.locator('[data-part="row"]');
  await expect(kvRows).toHaveCount(2);
  await kvRoot.getByRole('button', { name: 'Add row' }).click();
  await expect(kvRows).toHaveCount(3);
  await expect(kvRows.nth(2).locator('[data-part="key-input"]')).toBeFocused();

  // ChipsInput island hydrates: typing + Enter commits a new chip.
  const chipsRoot = page.locator('#gallery-chips-recipients');
  const chipsInput = chipsRoot.locator('[data-part="input"]');
  await expect(chipsRoot.locator('[data-part="chip"]')).toHaveCount(2);
  await chipsInput.focus();
  await page.keyboard.type('team@example.com');
  await page.keyboard.press('Enter');
  await expect(chipsRoot.locator('[data-part="chip"]')).toHaveCount(3);
  await expect(chipsRoot.locator('[data-part="chip"]').nth(2)).toContainText('team@example.com');

  // The loading demo must cancel activation even though it remains keyboard focusable.
  const busy = page.getByRole('button', { name: 'Deploying', exact: true });
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  const activated = await busy.evaluate((button) =>
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  );
  expect(activated).toBe(false);

  const tray = page.getByRole('navigation', { name: 'Tray menu' });
  const trigger = tray.locator('summary');
  await trigger.press('ArrowDown');
  await expect(tray.getByRole('menuitem', { name: 'Show window' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(tray.getByRole('menu')).toBeHidden();

  expect(errors).toEqual([]);
});

interface FixtureRow {
  readonly name: string;
  readonly value?: string;
  readonly when?: string;
  readonly failing?: boolean;
}

// Database-style row keys. Axe ignores attribute values over 31 characters when it builds a
// selector, so it tells these rows apart only by sibling position; the harness must stabilize.
const ROW_IDS: Readonly<Record<string, string>> = {
  'web-frontend': '6f1d2c3a-8b9e-4f10-a2b3-c4d5e6f70801',
  'billing-worker': '6f1d2c3a-8b9e-4f10-a2b3-c4d5e6f70802',
  'api-gateway': '6f1d2c3a-8b9e-4f10-a2b3-c4d5e6f70803',
};

// Rows that axe can only tell apart by sibling position; failing rows have low-contrast pills.
function reorderFixture(rows: readonly (string | FixtureRow)[]): string {
  const low = 'color:#aaa;background:#fff;font:14px sans-serif';
  const high = 'color:#000;background:#fff;font:14px sans-serif';
  return `<!doctype html><html lang="en"><head><title>Stable axe fingerprints</title></head><body>
<main><h1>Stable axe fingerprints</h1>
<section class="ns-gallery-items">${
    rows.map((input) => {
      const row = typeof input === 'string' ? { name: input, value: ROW_IDS[input] } : input;
      const value = row.value === undefined ? '' : ` data-value="${row.value}"`;
      return `<div class="ns-data-table__row" data-scope="data-table" data-part="row"${value}>` +
        `<span class="name">${row.name}</span>` +
        `<span class="pill" style="${row.failing === false ? high : low}">live</span>` +
        `<span class="when">${row.when ?? '2m ago'}</span></div>`;
    }).join('')
  }</section></main></body></html>`;
}

async function stableScan(
  page: Page,
  rows: readonly (string | FixtureRow)[],
): Promise<AxeResults> {
  await page.setContent(reorderFixture(rows));
  const scan = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  await attachStableTargets(page, scan.violations);
  return scan;
}

test('axe fingerprints survive reordering and content edits, and reject shared identities', async ({ page }) => {
  const before = await stableScan(page, ['web-frontend', 'billing-worker']);
  const after = await stableScan(page, ['billing-worker', 'web-frontend']);
  const rawTarget = (scan: AxeResults, name: string) =>
    JSON.stringify(
      scan.violations.flatMap((violation) => violation.nodes).find((node) =>
        JSON.stringify((node as { stableTarget?: unknown }).stableTarget ?? null)
          .includes(ROW_IDS[name])
      )?.target,
    );
  // Real axe output is positional and follows the order; the stable keys must not.
  expect(rawTarget(before, 'web-frontend')).toContain(':nth-child(');
  expect(rawTarget(after, 'web-frontend')).toContain(':nth-child(');
  expect(rawTarget(after, 'web-frontend')).not.toBe(rawTarget(before, 'web-frontend'));
  expect(Object.keys(fingerprints(before.violations))).toHaveLength(2);
  expect(fingerprints(after.violations)).toEqual(fingerprints(before.violations));
  verifyAccessibility(after.violations, fingerprints(before.violations));
  // A real new finding of the same rule still fails against the reordered baseline.
  const grown = await stableScan(page, ['billing-worker', 'web-frontend', 'api-gateway']);
  expect(() => verifyAccessibility(grown.violations, fingerprints(before.violations)))
    .toThrow(ROW_IDS['api-gateway']);
  // Copy and timestamps inside an unchanged row never rename its finding.
  const edited = await stableScan(page, [
    { name: 'Billing worker (renamed)', value: ROW_IDS['billing-worker'], when: '3h ago' },
    { name: 'web-frontend', value: ROW_IDS['web-frontend'], when: '5d ago' },
  ]);
  expect(fingerprints(edited.violations)).toEqual(fingerprints(before.violations));
  // Identically labelled rows: the failing row is indistinguishable from a passing sibling, so
  // its allowance could move between them. The stable target must fail in the page instead.
  for (const value of [ROW_IDS['web-frontend'], undefined]) {
    await expect(stableScan(page, [
      { name: 'web-frontend', value, failing: false },
      { name: 'web-frontend', value },
    ])).rejects.toThrow(/select only the scanned node \(2 matches\)/);
  }
});

for (const route of ROUTES) {
  for (const control of controls) {
    test(
      `${route}: screenshots, axe and keyboard${control ? ` [negative:${control}]` : ''}`,
      async ({ page, colorScheme }, testInfo) => {
        const theme = colorScheme === 'dark' ? 'dark' : 'light';
        const otherTheme = theme === 'dark' ? 'light' : 'dark';
        await page.addInitScript(({ key, theme }) => {
          localStorage.setItem(key, theme);
        }, { key: THEME_STORAGE_KEY, theme });
        const response = await page.goto(route);
        expect(response?.status(), `${route} must render successfully`).toBe(200);
        await expect(page.locator('h1')).toBeVisible();
        const toggle = page.getByRole('button', {
          name: `Switch to ${otherTheme} mode`,
          exact: true,
        });
        await expect(toggle).toBeVisible();
        await expect(toggle).toHaveAttribute('title', `Switch to ${otherTheme} mode`);
        await expect(page.locator('html')).toHaveAttribute('data-scheme', theme);

        const legacy =
          new URL(route, 'https://example.test').searchParams.get('preset') === 'ns-one';
        const utility = !legacy;
        await expect(page.locator('html')).toHaveAttribute(
          'data-theme',
          utility ? 'studio' : 'ns-one',
        );
        await expect(page.locator('html')).toHaveAttribute(
          'data-density',
          utility ? 'compact' : 'comfortable',
        );
        if (utility) await expect(page.locator('html')).toHaveAttribute('data-flavor', 'utility');
        const previewStyles = page.locator('link[rel="stylesheet"][href^="/presets/"]');
        await expect(previewStyles).toHaveCount(legacy ? 1 : 0);
        if (legacy) {
          await expect(previewStyles).toHaveAttribute('href', '/presets/ns-one.css');
          const css = await page.request.get('/presets/ns-one.css');
          expect(css.status()).toBe(200);
          expect(await css.text()).toContain('/* Preset ns-one/light */');
        }
        if (utility && testInfo.project.use.viewport?.width === 390) {
          const trigger = page.locator('button.ns-dashboard__mobile-trigger');
          await expect(trigger).toBeVisible();
          const geometry = await trigger.evaluate((element) => {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            return {
              expected: Number.parseFloat(
                getComputedStyle(document.documentElement).getPropertyValue(
                  '--ns-control-height-sm',
                ),
              ),
              width: box.width,
              height: box.height,
              padding: [
                style.paddingTop,
                style.paddingRight,
                style.paddingBottom,
                style.paddingLeft,
              ],
              gap: style.gap,
            };
          });
          expect(geometry.height).toBe(geometry.expected);
          expect(geometry.width).toBe(geometry.expected);
          expect(geometry.padding).toEqual(['0px', '0px', '0px', '0px']);
          expect(geometry.gap).toBe('0px');
        }
        const language = await page.locator('html').getAttribute('data-theme');

        // Discard the seed so each activation must persist its own result.
        await page.evaluate((key) => localStorage.removeItem(key), THEME_STORAGE_KEY);
        // Reach a real island by Tab, then prove its handlers hydrated using Enter and Space.
        for (
          let index = 0;
          index < 80 && !(await toggle.evaluate((el) => el === document.activeElement));
          index++
        ) {
          await page.keyboard.press('Tab');
        }
        await expect(toggle).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('html')).toHaveAttribute('data-scheme', otherTheme);
        expect(await page.evaluate((key) => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe(
          otherTheme,
        );
        await expect(page.getByRole('button', { name: `Switch to ${theme} mode`, exact: true }))
          .toBeFocused();
        await page.keyboard.press('Space');
        await expect(page.locator('html')).toHaveAttribute('data-scheme', theme);
        expect(await page.evaluate((key) => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe(
          theme,
        );
        await expect(page.locator('html')).toHaveAttribute('data-theme', language!);
        const loadedStylesheets = await page.locator('link[rel="stylesheet"]').evaluateAll(
          (links) => links.map((link) => link.getAttribute('href')),
        );
        for (const href of fontData.imports[utility ? 'studio-utility' : 'ns-one']) {
          expect(loadedStylesheets).toContain(href);
        }
        if (utility) await expect(page.getByText('Studio Utility', { exact: true })).toBeVisible();
        if (route.startsWith('/design/tokens')) {
          await expect(page.locator('figure.ns-token-ramp')).toHaveCount(
            utility ? tokenData.allRamps.length : tokenData.ramps.length,
          );
        }
        if (legacy) {
          // A 0.0.8 app loads NS One alone. Its scheme aliases are not cross-preset previews.
          const aliasColors = await page.evaluate(async (scheme) => {
            const frame = document.createElement('iframe');
            document.body.append(frame);
            try {
              const doc = frame.contentDocument!;
              const sheet = doc.createElement('link');
              sheet.rel = 'stylesheet';
              sheet.href = '/presets/ns-one.css';
              const loaded = new Promise<void>((resolve, reject) => {
                sheet.onload = () => resolve();
                sheet.onerror = () =>
                  reject(new Error('NS One compatibility sheet failed to load'));
              });
              doc.head.append(sheet);
              await loaded;
              doc.body.style.cssText = 'background:var(--ns-bg);color:var(--ns-fg)';
              const colors = () => {
                const style = frame.contentWindow!.getComputedStyle(doc.body);
                return [style.backgroundColor, style.color];
              };
              doc.documentElement.setAttribute('data-theme', 'ns-one');
              doc.documentElement.setAttribute('data-scheme', scheme);
              const explicit = colors();
              doc.documentElement.setAttribute('data-scheme', scheme === 'dark' ? 'light' : 'dark');
              const opposite = colors();
              doc.documentElement.removeAttribute('data-scheme');
              doc.documentElement.setAttribute('data-theme', scheme);
              const alias = colors();
              sheet.disabled = true;
              return { explicit, opposite, alias, withoutStylesheet: colors() };
            } finally {
              frame.remove();
            }
          }, theme);
          expect(aliasColors.explicit[0]).not.toBe('rgba(0, 0, 0, 0)');
          expect(aliasColors.explicit).not.toEqual(aliasColors.opposite);
          expect(aliasColors.alias).toEqual(aliasColors.explicit);
          expect(aliasColors.alias).not.toEqual(aliasColors.withoutStylesheet);
        }
        if (route === '/design/tokens' && testInfo.project.name === 'light-1280') {
          const preview = await page.request.get('/design/tokens?preset=studio-utility');
          expect(await preview.text()).toMatch(/<html[^>]*data-theme="studio"/);
          const normal = await page.request.get('/design/tokens');
          expect(await normal.text()).toMatch(/<html[^>]*data-theme="studio"/);
          const outside = await page.request.get('/?preset=studio-utility');
          expect(await outside.text()).toMatch(/<html[^>]*data-theme="studio"/);
          const unknown = await page.request.get('/design/tokens?preset=unknown');
          expect(await unknown.text()).toMatch(/<html[^>]*data-theme="studio"/);
        }
        await page.evaluate(async () => {
          (document.activeElement as HTMLElement | null)?.blur();
          await document.fonts.ready;
          globalThis.scrollTo(0, 0);
        });
        const screenshot = testInfo.outputPath(`${routeName(route)}-${testInfo.project.name}.png`);
        await page.screenshot({
          path: screenshot,
          fullPage: true,
          animations: 'disabled',
          caret: 'hide',
        });
        await testInfo.attach('screenshot', { path: screenshot, contentType: 'image/png' });

        // Deliberate controls exercise this same scan and exact-node validator.
        if (control === '1' || control === 'new-rule' || control === 'new-target') {
          await page.evaluate((mode) => {
            const element = document.createElement(mode === 'new-target' ? 'p' : 'button');
            element.id = 'axe-negative-control';
            if (mode === 'new-target') {
              element.textContent = 'Deliberately low contrast';
              element.style.cssText = 'color:#aaa;background:#fff;font:16px sans-serif;padding:8px';
            }
            document.body.append(element);
          }, control);
        }
        const scan = await new AxeBuilder({ page }).analyze();
        await attachStableTargets(page, scan.violations);
        if (control === 'duplicate' || control === 'stale') {
          const known = scan.violations.find((violation) =>
            (violation.impact === 'serious' || violation.impact === 'critical') &&
            violation.nodes.length
          );
          if (!known) throw new Error('Negative control requires an existing blocking node');
          if (control === 'duplicate') known.nodes.push(structuredClone(known.nodes[0]));
          else known.nodes.shift();
        }
        const report = testInfo.outputPath('axe.json');
        writeFileSync(report, JSON.stringify(scan, null, 2) + '\n');
        await testInfo.attach('axe', { path: report, contentType: 'application/json' });
        expect(scan.testEngine).toEqual(baseline.engine);
        assertStableBaseline(baseline);
        const expected = process.env.FRESH_UI_AXE_STRICT === '1'
          ? {}
          : baseline.cases[`${route}|${testInfo.project.name}`] ?? {};
        verifyAccessibility(scan.violations, expected);
      },
    );
  }
}
