// Run from the checkout after npm ci --prefix tools/fresh-ui-browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'docs-theme-'));
const read = (file) => readFileSync(join(temp, file), 'utf8');
const deno = (...args) => execFileSync('deno', args, { cwd: root, encoding: 'utf8' });
const fixture = 'tools/fresh-ui-browser/docs-theme-fixture.tsx';
const config = join(temp, 'fixture.json');
function buildFixture(copied) {
  const base = new URL('../gap.deno.json', import.meta.url);
  const settings = JSON.parse(readFileSync(base));
  settings.catalog = JSON.parse(readFileSync(join(root, 'deno.json'))).catalog;
  const imports = settings.imports;
  for (const [key, specifier] of Object.entries(imports)) {
    if (specifier.startsWith('.')) imports[key] = new URL(specifier, base).href;
    if (settings.catalog[key]) imports[key] = 'npm:' + key + '@' + settings.catalog[key];
  }
  if (copied) {
    for (const folder of ['components', 'islands']) {
      const registry = pathToFileURL(join(root, 'packages/fresh-ui/registry', folder)).href + '/';
      const app = pathToFileURL(join(temp, 'docs-parity/apps/docs', folder)).href + '/';
      imports[registry] = folder === 'islands' ? app + 'ui/' : app;
    }
  }
  writeFileSync(config, JSON.stringify(settings));
  return deno('run', '--no-lock', '--config', config, '--allow-read', fixture);
}

function markup(html, css, preset, scheme) {
  const forms = Object.entries(preset.forms ?? {}).map(([key, value]) =>
    `data-form-${key}="${value}"`
  ).join(' ');
  return `<!doctype html><html data-theme="${preset.language}" data-scheme="${scheme}" data-density="${preset.density}"
    ${preset.flavor ? 'data-flavor="' + preset.flavor + '"' : ''} ${forms}>
    <style>body{margin:0;background:var(--ns-bg);color:var(--ns-fg)}${css}</style><body>${html}`;
}

async function snapshot(page, readers, hovering = false) {
  // Opening a drawer moves it under the pointer. Settle hit testing and transitions before
  // comparing resting states, leaving the intentional button hover in place.
  if (!hovering) await page.mouse.move(page.viewportSize().width - 1, 1);
  return page.evaluate(async (readers) => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document.getAnimations().filter((animation) =>
        Number.isFinite(animation.effect?.getComputedTiming().endTime)
      ).map((animation) => animation.finished),
    );
    const style = getComputedStyle(document.documentElement);
    const tokens = Object.fromEntries(
      readers.map((key) => [key, style.getPropertyValue(key).trim()]),
    );
    const states = [
      ...document.querySelectorAll('[data-part],.ns-dashboard__nav-list, summary, dialog'),
    ].map((node) => {
      const computed = getComputedStyle(node);
      const properties = [
        'display',
        'visibility',
        'color',
        'backgroundColor',
        'borderColor',
        'borderWidth',
        'borderRadius',
        'padding',
        'fontSize',
        'lineHeight',
        'boxShadow',
        'opacity',
        'outline',
        'width',
        'height',
      ];
      return [
        node.dataset.scope,
        node.dataset.part,
        node.dataset.state,
        ...properties.map((key) => computed[key]),
      ];
    });
    return { tokens, states };
  }, readers);
}

async function checkContrast(page) {
  const measurements = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    function color(value) {
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }
    const root = getComputedStyle(document.documentElement);
    const token = (key) => root.getPropertyValue('--ns-' + key).trim();
    const luminance = (rgb) =>
      rgb.map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((total, v, i) => total + v * [.2126, .7152, .0722][i], .05);
    const results = [];
    if (getComputedStyle(document.querySelector('.ns-card .ns-btn:disabled')).opacity !== '1') {
      throw Error('Disabled opacity');
    }
    for (const selector of ['.ns-card', '.ns-alert', '.ns-input', '.ns-card .ns-btn']) {
      if (getComputedStyle(document.querySelector(selector)).borderRadius !== '0px') {
        throw Error('Corner drift ' + selector);
      }
    }
    function pair(name, ink, ground, min) {
      if (!ink || !ground) throw Error('Missing color for ' + name);
      const [x, y] = [ink, ground].map((v) => luminance(color(v)));
      results.push([name, Math.max(x / y, y / x), min]);
    }
    const expected = document.documentElement.dataset.scheme === 'light' ? '#f54b1b' : '#ff6741';
    if (String(color(token('primary'))) !== String(color(expected))) {
      throw Error('Signal Orange drift');
    }
    for (const role of ['fg', 'muted-fg']) pair(role, token(role), token('bg'), 4.5);
    pair('border', token('border'), token('bg'), 1.3);
    for (
      const role of [
        'border-control',
        'ring',
        'input-border',
        'chart-1',
        'chart-2',
        'chart-3',
        'chart-4',
        'chart-5',
        'chart-6',
        'chart-7',
        'chart-8',
      ]
    ) pair(role, token(role), token('bg'), 3);
    for (
      const role of ['comment', 'string', 'type', 'function', 'keyword', 'punctuation', 'number']
    ) pair(role, token('code-syntax-' + role), token('code-bg'), 4.5);
    for (
      const selector of [
        '.ns-card .ns-btn',
        '.ns-keycap',
        '.ns-alert__description',
        '.ns-alert__title',
      ]
    ) {
      for (const node of document.querySelectorAll(selector)) {
        const parent = node.closest('.ns-alert') ?? node;
        pair(selector, getComputedStyle(node).color, getComputedStyle(parent).backgroundColor, 4.5);
      }
    }
    return results;
  });
  assert.deepEqual(measurements.filter(([, ratio, min]) => ratio < min), []);
  return measurements.length;
}

async function interact(page, width) {
  const states = [];
  const one = (selector) => page.locator(selector).first();
  assert.equal(await page.locator('.ns-dashboard details[open]').count(), 4);
  assert.equal(await one('[aria-current=page][data-level]').getAttribute('data-level'), '3');
  await one('.ns-card .ns-btn').hover();
  states.push(await snapshot(page, [], true));
  await one('.ns-card .ns-btn').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.notEqual(
    await one('.ns-card .ns-btn').evaluate((n) => getComputedStyle(n).outlineStyle),
    'none',
  );
  states.push(await snapshot(page, []));
  if (width === 390) {
    await one('#toggle button').click();
    await page.waitForSelector('[data-sidebar][data-state=open]');
    states.push(await snapshot(page, []));
    await page.keyboard.press('Escape');
    await page.waitForSelector('#toggle button:focus');
  }
  for (const scope of ['sheet', 'dialog']) {
    const trigger = one(`[data-ns-disclosure="${scope}"] summary`);
    await trigger.click();
    const dialog = one('dialog:modal');
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden');
    if (scope === 'sheet') {
      await dialog.evaluate(async (d) =>
        await Promise.all(d.getAnimations().map((a) => a.finished))
      );
      const rect = await dialog.boundingBox();
      assert(Math.abs(rect.y + rect.height - page.viewportSize().height) < 1);
    }
    states.push(await snapshot(page, []));
    await page.keyboard.press('Tab');
    assert(await dialog.evaluate((d) => d.contains(document.activeElement)));
    if (scope === 'sheet') await page.keyboard.press('Escape');
    else await page.mouse.click(2, 2);
    await one(`[data-ns-disclosure="${scope}"] summary:focus`).waitFor();
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden');
  }
  const token = one('[data-type-card]');
  await token.hover();
  assert.equal(await token.getAttribute('data-shown'), 'app-pointerenter');
  await token.focus();
  assert.equal(await token.getAttribute('data-shown'), 'app-focus');
  await token.tap();
  assert.equal(await token.getAttribute('data-shown'), 'app-click');
  for (const selector of ['[data-scope=tabs][role=tablist]', '.ns-code__tabs']) {
    await one(selector + ' [role=tab]').press('ArrowRight');
    if (selector.startsWith('[')) {
      assert.equal(await page.locator(selector + ' [aria-selected=true]').innerText(), 'One');
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator(selector + ' :focus').innerText(), 'Two');
      await page.keyboard.press('Enter');
    }
    assert.equal(
      await page.locator(selector + ' [aria-selected=true]').innerText(),
      selector.startsWith('.') ? 'CLI' : 'Two',
    );
  }
  assert.equal(await one('.ns-code__lang').innerText(), 'bash');
  await one('.ns-code__copy').click();
  await page.waitForSelector('.ns-code__copy[data-state=copied]');
  assert.equal(await page.evaluate(() => globalThis.copied), 'deno task dev');
  const search = one('[role=combobox]');
  assert.equal(await page.locator('.ns-cmdk a').count(), 2);
  assert.equal(await one('.ns-cmdk [aria-live=polite]').textContent(), '2 results');
  await search.fill('no match');
  await one('.ns-cmdk__empty').waitFor();
  await search.fill('API');
  await page.waitForFunction(() =>
    document.querySelector('.ns-cmdk [aria-live=polite]').textContent === '1 result'
  );
  await search.press('ArrowDown');
  await search.press('Enter');
  await page.waitForFunction(() => location.hash === '#api');
  await search.fill('app');
  await one('.ns-cmdk a').click();
  await page.waitForFunction(() => location.hash === '#app');
  const icon = one('.ns-file-tree summary [data-part=icon]');
  assert.equal(await icon.innerText(), '−');
  const offsets = await page.locator('.ns-file-tree ul').evaluateAll((lists) =>
    lists.map((list) => parseFloat(getComputedStyle(list).paddingInlineStart))
  );
  assert(offsets.length === 3 && offsets.slice(1).every((value) => value > 0));
  await one('.ns-file-tree summary').click();
  assert.equal(await icon.innerText(), '+');
  assert.equal(await one('.ns-file-tree details').getAttribute('open'), null);
  states.push(await snapshot(page, []));
  return states;
}

async function verify() {
  console.log(
    deno(
      'run',
      '--frozen',
      '--unstable-kv',
      '-A',
      'tools/docs-site/fresh-ui/docs-theme_test.ts',
      temp,
    ),
  );
  const { metadata, presets, readers } = JSON.parse(read('presets.json'));
  const reference = buildFixture(false);
  const generated = buildFixture(true);
  console.log('Selected CSS bytes', new TextEncoder().encode(read('scoped.css')).length);
  assert.equal(generated, reference);
  deno(
    'bundle',
    '--no-lock',
    '--config',
    config,
    '--platform',
    'browser',
    '--output',
    join(temp, 'client.js'),
    fixture,
  );
  const browser = await chromium.launch();
  try {
    const staticPage = await browser.newPage({ javaScriptEnabled: false });
    await staticPage.setContent(markup(reference, read('scoped.css'), metadata, 'light'));
    for (const scope of ['sheet', 'dialog']) {
      const details = staticPage.locator(`[data-ns-disclosure="${scope}"]`);
      await details.locator('summary').click();
      assert(await details.locator('div').isVisible());
    }
    assert.equal(await staticPage.locator('[role=tabpanel]:visible').count(), 4);
    await staticPage.close();
    const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // A real document URL lets native fragment links navigate without a server.
    await page.route(
      'https://fixture.example/**',
      (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    );
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const scheme of ['light', 'dark']) {
        for (const preset of presets) {
          await page.setContent(markup(reference, read(preset.id + '.css'), preset, scheme));
          const failures = await page.evaluate(() => {
            const strong = document.querySelector('.ns-alert[data-emphasis=strong]');
            if (getComputedStyle(strong).borderRadius !== '0px') return ['rounded strong alert'];
            const selectors = [
              '.ns-card',
              '.ns-alert',
              '.ns-keycap',
              '.ns-code',
              '.ns-cmdk',
              '.ns-file-tree',
              '.ns-breadcrumb',
              '.ns-card .ns-btn',
            ];
            return selectors.filter((s) =>
              document.querySelector(s).offsetWidth === 0 ||
              document.querySelector(s).getBoundingClientRect().right > innerWidth + 1
            );
          });
          assert.deepEqual(failures, [], preset.id + ' ' + width + ' ' + scheme + ': ' + failures);
        }
        let expected;
        for (const [html, source] of [[reference, 'scoped'], [generated, 'full']]) {
          await page.goto('https://fixture.example/');
          await page.setContent(markup(html, read(source + '.css'), metadata, scheme));
          await page.evaluate(() =>
            Object.defineProperty(navigator, 'clipboard', {
              value: {
                writeText(text) {
                  globalThis.copied = text;
                },
              },
            })
          );
          await page.addScriptTag({ path: join(temp, 'client.js'), type: 'module' });
          await page.waitForSelector('summary[aria-haspopup=dialog]');
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          const initial = await snapshot(page, readers);
          assert.equal(initial.tokens['--ns-radius-card'], '0px');
          assert.equal(initial.tokens['--ns-radius-control'], '0px');
          assert.equal(initial.tokens['--ns-radius-input'], '0px');
          const pairs = await checkContrast(page);
          const active = await interact(page, width);
          const frames = [initial, ...active];
          if (source === 'scoped') expected = frames;
          else {
            assert.equal(frames.length, expected.length);
            for (const [index, frame] of frames.entries()) {
              const label = scheme + ' ' + width + ' frame ' + index;
              const reference = expected[index];
              assert.deepEqual(frame.tokens, reference.tokens, label);
              assert.equal(frame.states.length, reference.states.length, label);
              for (const [part, state] of frame.states.entries()) {
                assert.deepEqual(state, reference.states[part], label + ' part ' + part);
              }
            }
          }
          console.log(
            source,
            scheme,
            width,
            pairs,
            'contrast checks',
            initial.states.length,
            'parts',
          );
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log('All', presets.length, 'presets passed in both schemes and viewports.');
  } finally {
    await browser.close();
  }
}
try {
  await verify();
} finally {
  rmSync(temp, { recursive: true, force: true });
}
