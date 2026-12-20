/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { expectAccessible, expectSquareCorners } from './documentation-checks.ts';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const site = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
const contents = JSON.parse(
  readFileSync(new URL('../../../docs/content/_data/contents.json', import.meta.url), 'utf8'),
);
const chapters: string[] =
  contents.sections.find((s: { title: string }) => s.title === 'Architecture').groups[0].pages;
test.use({ baseURL: site });

for (const chapter of chapters) {
  test(`Architecture / ${chapter}`, async ({ page, request }, info) => {
    const width = info.project.use.viewport?.width === 390 ? 390 : 1440;
    await page.setViewportSize({ width, height: 900 });
    const assets = new Map<string, Promise<number>>();
    page.on('response', (response) => {
      const type = response.request().resourceType();
      if (['stylesheet', 'script', 'font'].includes(type)) {
        assets.set(
          type + ' ' + response.url(),
          response.body().then((bytes) => type === 'font' ? bytes.length : gzipSync(bytes).length),
        );
      }
    });
    expect((await page.goto(chapter + '/'))?.status()).toBe(200);
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('html')).toHaveAttribute(
      'data-scheme',
      info.project.use.colorScheme!,
    );
    const href = await page.locator('.system-path a').getAttribute('href');
    const target = new URL(href!, site);
    expect(target.pathname).toBe(new URL('explore/', site).pathname);
    expect(target.searchParams.get('view')).toBe('system');
    expect(target.searchParams.get('scenario')).toMatch(/^[a-z-]+$/);
    expect(['path', 'map', 'network']).toContain(target.searchParams.get('scale'));
    expect(target.searchParams.get('scenario')).toBe(target.searchParams.get('path'));
    await expect(page.locator('.docs-article h1')).toBeVisible();
    for (const size of width === 390 ? [320, 390] : [768, 1024, 1200, 1440]) {
      await page.setViewportSize({ width: size, height: 900 });
      await expectSquareCorners(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size,
      );
    }
    await expectAccessible(page);
    const folder = process.env.DOCS_ARCHITECTURE_SCREENSHOTS;
    if (folder) {
      const name = chapter.split('/')[1] ?? 'overview';
      await page.screenshot({
        path: `${folder}/${name}-${info.project.use.colorScheme}-${width}.png`,
        fullPage: true,
      });
    }
    const code = page.locator('.code-block').first();
    if (await code.count()) {
      const wrap = code.getByRole('button', { name: 'Wrap lines' });
      const line = code.locator('.code-block__line').first();
      await expect(wrap).toHaveAttribute('aria-pressed', 'true');
      await expect(line).toHaveCSS('white-space', 'pre-wrap');
      await wrap.click();
      await expect(wrap).toHaveAttribute('aria-pressed', 'false');
      await expect(line).toHaveCSS('white-space', 'pre');
      await wrap.click();
      await expect(line).toHaveCSS('white-space', 'pre-wrap');
    }
    const figures = page.locator('.architecture-diagram svg:visible');
    const count = await figures.count();
    expect(count).toBeGreaterThan(0);
    await expect(page.locator('.architecture-diagram rect:not([rx="0"])')).toHaveCount(0);
    if (width === 1440) {
      for (const element of ['.docs-contents .docs-raised', '.chapter-next .ns-card']) {
        const plate = page.locator('.docs-columns ' + element);
        await expect(plate).toHaveCSS('width', '3px', { pseudo: 'before' });
        await expect(plate).toHaveCSS('height', '3px', { pseudo: 'after' });
      }
    }
    const runtime = page.locator('.task-runtimes [data-active]');
    if (await runtime.count()) {
      await expect(runtime).toHaveText('python');
      await expect(runtime).toHaveCSS('width', '3px', { pseudo: 'before' });
      if (width === 1440) {
        const chips = await page.locator('.task-runtimes span').evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect().toJSON())
        );
        expect(chips).toHaveLength(7);
        for (const i of [0, 1, 2]) expect(chips[i].left).toEqual(chips[i + 4].left);
        expect(chips[1].left - chips[0].right).toBeGreaterThan(6);
        expect(chips[5].top - chips[1].bottom).toBeGreaterThan(6);
      }
    }
    const failures = await page.evaluate(() => {
      const errors: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) errors.push('page overflow');
      for (const el of document.querySelectorAll('body *')) {
        if (!el.getClientRects().length) continue;
        if (
          el.matches('.task-runtimes span, .docs-row, .code-block pre') &&
          el.scrollWidth > el.clientWidth + 1
        ) errors.push('overflow: ' + el.textContent?.slice(0, 40));
      }
      for (const svg of document.querySelectorAll<SVGSVGElement>('.architecture-diagram svg')) {
        if (!svg.getClientRects().length) continue;
        const bounds = svg.getBoundingClientRect();
        const labels = [...svg.querySelectorAll('text')];
        for (const [i, label] of labels.entries()) {
          const a = label.getBoundingClientRect();
          if (
            a.left < bounds.left - 1 || a.right > bounds.right + 1 || a.top < bounds.top - 1 ||
            a.bottom > bounds.bottom + 1
          ) errors.push('clipped: ' + label.textContent);
          for (const other of labels.slice(i + 1)) {
            const b = other.getBoundingClientRect();
            if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
              errors.push(label.textContent + ' overlaps ' + other.textContent);
            }
          }
          for (const edge of svg.querySelectorAll('rect,line')) {
            const b = edge.getBoundingClientRect();
            if (a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom) {
              continue;
            }
            if (!(a.left > b.left && a.right < b.right && a.top > b.top && a.bottom < b.bottom)) {
              errors.push('stroke: ' + label.textContent);
            }
          }
        }
      }
      return errors;
    });
    expect(failures).toEqual([]);
    const links = await page.locator('a[href]').evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLAnchorElement).href).filter((href) =>
        new URL(href).origin === location.origin
      )
    );
    const visited = new Map<string, string>();
    for (const href of new Set(links)) {
      const url = new URL(href);
      const path = url.pathname;
      if (!visited.has(path)) {
        const response = await request.get(url.origin + path);
        expect(response.ok(), href).toBeTruthy();
        visited.set(path, await response.text());
      }
      if (url.hash) {
        expect(visited.get(path), href).toContain(
          'id="' + decodeURIComponent(url.hash.slice(1)) + '"',
        );
      }
    }
    for (const [kind, kb] of [['script', 40], ['stylesheet', 12], ['font', 80]] as const) {
      let bytes = 0;
      for (const [key, size] of assets) if (key.startsWith(kind + ' ')) bytes += await size;
      if (kind !== 'font') {
        const inline = await page.locator(kind === 'stylesheet' ? 'style' : 'script:not([src])')
          .allTextContents();
        if (inline.length) bytes += gzipSync(inline.join('')).length;
      }
      expect(bytes, kind).toBeGreaterThan(0);
      expect(bytes, kind).toBeLessThanOrEqual(kb * 1024);
    }
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(figures).toHaveCount(count);
    await expectAccessible(page);
    if (await runtime.count()) await expect(runtime).toHaveCSS('outline-style', 'solid');
    await page.emulateMedia({ forcedColors: 'none', media: 'print' });
    await expect(figures).toHaveCount(count);
    for (const block of await page.locator('.docs-figure, .docs-body ol').all()) {
      await expect(block).toHaveCSS('break-inside', 'avoid');
    }
    if (await runtime.count()) await expect(runtime).toHaveCSS('outline-style', 'solid');
    await page.emulateMedia({ media: 'screen' });
    if (width === 390) {
      await page.locator('[data-sheet=sections]').click();
      await expect(page.locator('#sections a')).toHaveCount(8);
      await expectSquareCorners(page);
    }
    // Check the selection after hydration as well as the href in the static chapter.
    await page.goto(target.href);
    await expect(page.locator('.explorer[data-hydrated]')).toBeVisible();
    await expect(page.getByLabel('Scenario', { exact: true })).toHaveValue(
      target.searchParams.get('scenario')!,
    );
    const scale = page.getByRole('group', { name: 'Scale', exact: true });
    const mode = target.searchParams.get('scale');
    await expect(scale.locator('[aria-pressed=true]')).toHaveText(
      mode === 'map' ? 'System map' : mode === 'network' ? 'Network graph' : 'Focused path',
    );
  });
}
