/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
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
    await expect(page.locator('.system-path a')).toHaveAttribute(
      'href',
      /\/explore\/\?(path|scale)=/,
    );
    await expect(page.locator('.docs-article h1')).toBeVisible();
    if (width === 1440) {
      await page.setViewportSize({ width: 768, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        768,
      );
      await page.setViewportSize({ width, height: 900 });
    }
    const failures = await page.evaluate(() => {
      const errors: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) errors.push('page overflow');
      for (const el of document.querySelectorAll('body *')) {
        if (!el.getClientRects().length) continue;
        const style = getComputedStyle(el);
        const borders = [
          style.borderLeftWidth,
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
        ].map(parseFloat);
        if (
          parseFloat(style.borderRadius) > 0 && Math.max(...borders) > 1 &&
          new Set(borders).size > 1
        ) errors.push('border: ' + el.outerHTML.slice(0, 90));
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
    if (width === 390) {
      await page.locator('[data-sheet=sections]').click();
      await expect(page.locator('#sections a')).toHaveCount(8);
    }
  });
}
