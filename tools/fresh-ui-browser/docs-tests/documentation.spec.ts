import { expect, test } from '@playwright/test';
import {
  contrast,
  expectAccessible,
  preview,
  setPreviewSize,
  TABS_ARTICLE,
} from './documentation-checks.ts';

test.use({ baseURL: preview });
test.beforeEach(setPreviewSize);
const mount = new URL(preview).pathname;
test('compiled articles, catalog frames, builder and agent files stay in the preview', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (
      r.url().startsWith(new URL(preview).origin) &&
      (!r.url().startsWith(preview) || r.status() >= 400)
    ) errors.push(r.url());
  });
  for (
    const path of [
      'quickstart/',
      'web-layer/builders/',
      'web-layer/partials/',
      'design-system/components/button/',
      'tutorials/chat/03-chat-ui/',
      'upgrade/',
      'create/',
    ]
  ) {
    await page.goto(path);
    await expect(page.locator('article.ns-prose h1').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      path,
    )
      .toBe(true);
    const twin = page.locator('aside .docs-twin');
    await expect(twin).toHaveAttribute('href', mount + path + 'index.md');
    expect((await page.request.get((await twin.getAttribute('href'))!)).ok())
      .toBe(true);
    if (path === 'web-layer/builders/' || path === 'upgrade/') {
      await expectAccessible(page);
    }
    if (path === 'design-system/components/button/') {
      const iframe = page.locator('article iframe').first();
      await iframe.scrollIntoViewIfNeeded();
      await expect(iframe.contentFrame().locator('body')).not.toBeEmpty();
    }
    if (path === 'create/') {
      for (
        const link of [
          'design-system/token-contract/',
          'web-layer/how-to/theme-your-app/',
        ]
      ) {
        await expect(
          page.locator('article a[href="' + mount + link + '"]').first(),
        ).toBeAttached();
      }
      await expect(page.locator('article iframe').first()).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});
test('the current branch expands and closing the bottom sheet returns focus', async ({ page }) => {
  await page.goto('web-layer/builders/');
  const current = 'a[aria-current=page][href="' + mount +
    'web-layer/builders/"]';
  if (page.viewportSize()!.width === 390) {
    const trigger = page.locator('.docs-mobile > details > summary');
    const place = (await trigger.boundingBox())!;
    await trigger.click();
    const sheet = page.getByRole('dialog', { name: 'Menu' });
    await expect(sheet).toBeVisible();
    // The menu lies under the header, and its button to close stands on the one that opened it.
    const header = (await page.locator('header.docs-bar').boundingBox())!;
    expect((await sheet.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    const close = (await sheet.getByRole('button', { name: 'Close' }).boundingBox())!;
    expect(Math.abs(close.x - place.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(close.y - place.y)).toBeLessThanOrEqual(1);
    await expect(sheet.locator('[data-version-mobile] a[data-channel-link]'))
      .toHaveCount(3);
    await expect(sheet.locator(current)).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.locator('.docs-inpage').click();
    const sections = page.getByRole('dialog', { name: 'On this page' });
    await expect(sections.locator('.docs-sheet-head span')).toHaveText('On this page');
    const link = sections.locator('nav a').nth(1);
    const id = new URL((await link.getAttribute('href'))!, preview).hash.slice(1);
    await link.click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // The chosen section stands right under the header, which names it.
    const heading = page.locator(`[id="${id}"]`);
    await expect(heading).toBeFocused();
    const top = (await heading.boundingBox())!.y;
    expect(top).toBeGreaterThan(header.height);
    expect(top).toBeLessThan(header.height + 60);
    await expect(page.locator('.docs-where')).toHaveText((await heading.innerText()).trim());
  } else {
    await expect(page.locator('.docs-nav ' + current))
      .toBeVisible();
  }
});
test('cards and chapters keep their own distance to the text above them', async ({ page }) => {
  const phone = page.viewportSize()!.width === 390;
  const above = (selector: string) =>
    page.locator(selector).first().evaluate((el) =>
      el.getBoundingClientRect().top - el.previousElementSibling!.getBoundingClientRect().bottom
    );
  await page.goto('tutorials/');
  expect(await above('.ns-prose > p + .ns-feature-grid')).toBeCloseTo(32, 0);
  await page.goto('tutorials/storefront/01-scaffold/');
  expect(await above('.ns-prose > .ns-learning-path')).toBeCloseTo(phone ? 20 : 32, 0);
});
test('desktop top bar stays aligned, marks active sections, and switches channels cleanly', async ({ page }) => {
  const mobile = page.viewportSize()!.width === 390;
  if (mobile) {
    const mobileLefts: number[] = [];
    for (
      const path of [
        'docs/',
        'explore/',
        'benchmarks/',
        'web-layer/builders/',
        'create/',
        'comparisons/benchmarks/',
      ]
    ) {
      await page.goto(path);
      const logoLeft = await page.evaluate(() =>
        document.querySelector('.docs-logo')!.getBoundingClientRect().left
      );
      mobileLefts.push(logoLeft);
    }
    for (const left of mobileLefts.slice(1)) {
      expect(Math.abs(left - mobileLefts[0])).toBeLessThanOrEqual(1);
    }
    await page.goto('web-layer/builders/');
    const layout = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const [logo, search, menu, row] = [
        '.docs-logo',
        '.docs-search',
        '.docs-mobile > details > summary',
        '.docs-inpage',
      ].map(box);
      return {
        order: logo.right <= search.left && search.right <= menu.left,
        targets: Math.min(search.width, search.height, menu.width, menu.height, row.height),
        rowWidth: row.width,
        markers: ['.docs-mobile > details > summary', '.docs-inpage'].map((selector) =>
          getComputedStyle(document.querySelector(selector)!).display
        ),
      };
    });
    expect(layout.order).toBe(true);
    expect(layout.targets).toBeGreaterThanOrEqual(44);
    expect(layout.rowWidth).toBeGreaterThanOrEqual(300);
    expect(layout.markers).not.toContain('list-item');

    // Wide manifest pages (/create/, /comparisons/benchmarks/) have no breadcrumb. Their sections open from the header.
    for (const path of ['create/', 'comparisons/benchmarks/']) {
      await page.goto(path);
      const wideMobile = await page.evaluate(() => {
        const crumb = document.querySelector('.docs-breadcrumb');
        const row = document.querySelector('.docs-inpage');
        const opener = document.querySelector('[data-open-sections]');
        return { hasRow: Boolean(crumb || row), canOpen: Boolean(opener) };
      });
      expect(wideMobile, path).toEqual({ hasRow: false, canOpen: true });
    }
    return;
  }

  const positions: {
    path: string;
    logoLeft: number;
    laneLeft: number;
    height: number;
  }[] = [];
  const desktopLanes = 'header nav[aria-label="Documentation lanes"]';
  for (const path of ['docs/', 'explore/', 'benchmarks/', 'web-layer/builders/']) {
    await page.goto(path);
    const box = await page.evaluate((sel) => ({
      logoLeft: document.querySelector('.docs-logo')!.getBoundingClientRect().left,
      laneLeft: document.querySelector(sel + ' a')!.getBoundingClientRect()
        .left,
      height: document.querySelector('header')!.getBoundingClientRect().height,
    }), desktopLanes);
    positions.push({ path, ...box });
    if (path === 'docs/') {
      await expect(page.locator(desktopLanes + ' a[aria-current=page]')).toHaveText('Docs');
    } else if (path === 'explore/') {
      await expect(page.locator(desktopLanes + ' a[aria-current=page]'))
        .toHaveText('Explore');
      await expect(page.locator('.docs-banner a[data-channel-link=stable]'))
        .toHaveAttribute('href', '/netscript/');
    } else if (path === 'benchmarks/') {
      await expect(page.locator(desktopLanes + ' a[aria-current=page]'))
        .toHaveText(
          'Benchmarks',
        );
      await expect(page.locator('.docs-banner a[data-channel-link=stable]'))
        .toHaveAttribute('href', '/netscript/');
    } else {
      await expect(page.locator(desktopLanes + ' a[aria-current=true]'))
        .toHaveText('Build');
    }
  }
  const [baseline, ...rest] = positions;
  for (const row of rest) {
    expect(Math.abs(row.logoLeft - baseline.logoLeft), row.path)
      .toBeLessThanOrEqual(1);
    expect(Math.abs(row.laneLeft - baseline.laneLeft), row.path)
      .toBeLessThanOrEqual(1);
    expect(Math.abs(row.height - baseline.height), row.path)
      .toBeLessThanOrEqual(1);
  }

  // The sheet of the menus arrives after the page. The header keeps its height.
  await expect(page.locator('html[data-menus]')).toBeAttached();
  expect((await page.locator('header.docs-bar').boundingBox())!.height, 'after the menus')
    .toBe(baseline.height);

  // The current section stands out by its weight and its line.
  const fontOf = (selector: string) =>
    page.locator(desktopLanes + selector).first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: s.fontSize, weight: s.fontWeight };
    });
  expect(await fontOf(' a:not([aria-current])')).toEqual({ size: '15px', weight: '400' });
  expect(await fontOf(' a[aria-current]')).toEqual({ size: '15px', weight: '500' });

  // The words of the header and an active code tab have enough contrast, and the focus ring of a
  // tab is not cut off.
  await page.goto(TABS_ARTICLE);
  const firstTab = page.locator('.ns-tabbed [role=tab][aria-selected=true]').first();
  await firstTab.hover();
  const colors = await page.evaluate(() => {
    const color = (selector: string) => getComputedStyle(document.querySelector(selector)!).color;
    const ground = (selector: string) => {
      // The nearest element that paints a ground: a tab may be a word on the page.
      let element = document.querySelector(selector)!;
      const clear = /^rgba\(0, 0, 0, 0\)$/;
      while (element.parentElement && clear.test(getComputedStyle(element).backgroundColor)) {
        element = element.parentElement;
      }
      return getComputedStyle(element).backgroundColor;
    };
    const tab = '.ns-tabbed [role=tab][aria-selected=true]';
    return [
      [color('.docs-search'), ground('.docs-search')],
      [color('.docs-lanes a:not([aria-current])'), ground('.docs-bar')],
      [color('.docs-pick'), ground('.docs-bar')],
      [color('.docs-nav a:not([aria-current])'), ground('body')],
      [color('.docs-sections a:not([aria-current])'), ground('body')],
      [color(tab), ground(tab)],
    ] as [string, string][];
  });
  for (const ratio of await contrast(page, colors)) expect(ratio).toBeGreaterThanOrEqual(4.5);
  const clearance = await firstTab.evaluate((tab) => {
    const [box, list] = [tab, tab.closest('.ns-tabbed__tablist')!]
      .map((el) => el.getBoundingClientRect());
    return Math.min(box.top - list.top, list.bottom - box.bottom, box.left - list.left);
  });
  expect(clearance).toBeGreaterThanOrEqual(6);

  await firstTab.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  const focusOutline = await firstTab.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      style: s.outlineStyle,
      width: parseFloat(s.outlineWidth),
      offset: parseFloat(s.outlineOffset),
    };
  });
  expect(focusOutline.style).not.toBe('none');
  expect(focusOutline.width).toBeGreaterThanOrEqual(2);
  expect(focusOutline.width + focusOutline.offset).toBeLessThanOrEqual(6);

  const hoverLane = page.locator(desktopLanes + ' a:not([aria-current])').first();
  await hoverLane.hover();
  const laneHoverMatchesFg = await hoverLane.evaluate((el) =>
    getComputedStyle(el).color === getComputedStyle(document.body).color
  );
  expect(laneHoverMatchesFg).toBe(true);

  // Verify wide manifest pages hide breadcrumbs and mobile TOC on desktop.
  for (const path of ['create/', 'comparisons/benchmarks/']) {
    await page.goto(path);
    const wideDesktop = await page.evaluate(() => {
      const crumb = document.querySelector('.docs-breadcrumb');
      const toc = document.querySelector('.docs-mobile-toc');
      return {
        crumbHidden: !crumb || getComputedStyle(crumb).display === 'none',
        tocHidden: !toc || getComputedStyle(toc).display === 'none',
      };
    });
    expect(wideDesktop, path).toEqual({ crumbHidden: true, tocHidden: true });
  }

  // At every width between a tablet and a wide screen the header is one row without overlap.
  await page.goto('web-layer/builders/');
  const logo = (await page.locator('.docs-brand').boundingBox())!.width;
  for (const width of [1140, 1200, 1201, 1240, 1320, 1399, 1400, 1439]) {
    await page.setViewportSize({ width, height: 900 });
    const tight = await page.evaluate((sel) => {
      const header = document.querySelector('header')!.getBoundingClientRect();
      const lanes = document.querySelector(sel)!.getBoundingClientRect();
      const tools = document.querySelector('.docs-tools')!
        .getBoundingClientRect();
      return {
        height: header.height,
        logo: document.querySelector('.docs-brand')!.getBoundingClientRect().width,
        lanesRight: lanes.right,
        toolsLeft: tools.left,
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    }, desktopLanes);
    expect(tight.height, `width ${width}`).toBeLessThanOrEqual(65);
    expect(tight.logo, `width ${width}`).toBe(logo);
    expect(tight.lanesRight, `width ${width}`).toBeLessThanOrEqual(
      tight.toolsLeft,
    );
    expect(tight.overflowX, `width ${width}`).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The pages of the section have a name, and their folders a drawn chevron.
  await expect(page.locator('.docs-nav nav')).toHaveAccessibleName('Build navigation');
  const folder = page.locator('.docs-nav summary').first();
  await expect(folder.locator('svg')).toBeVisible();
  expect(await folder.evaluate((el) => getComputedStyle(el).display)).not.toBe('list-item');

  // Verify desktop channel switcher preserves the current page path and closes on Escape.
  const summary = page.locator('[data-version-switcher] > summary');
  await summary.click();
  await expect(page.locator('[data-version-switcher]')).toHaveAttribute(
    'open',
    '',
  );
  await expect(
    page.locator('[data-version-switcher] a[data-channel-link=stable]'),
  )
    .toHaveAttribute('href', '/netscript/web-layer/builders/');
  await expect(
    page.locator('[data-version-switcher] a[data-channel-link=canary]'),
  )
    .toHaveAttribute('href', '/netscript/canary/web-layer/builders/');
  await expect(
    page.locator('[data-version-switcher] a[data-channel-link=next]'),
  )
    .toHaveAttribute('href', '/netscript/next/web-layer/builders/');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-version-switcher]')).not.toHaveAttribute(
    'open',
    '',
  );
  await expect(summary).toBeFocused();

  // Official `next` banner identifies the `next` channel (not a preview) and links to stable.
  await expect(page.locator('.docs-banner strong')).toHaveText('next');
  await expect(page.locator('.docs-banner a[data-channel-link=stable]'))
    .toHaveAttribute('href', '/netscript/web-layer/builders/');
  await expect(page.locator('meta[name="robots"][content="noindex"]'))
    .toHaveCount(0);
  await expect(page.locator('meta[name="netscript-version"]'))
    .toHaveAttribute('content', /\d+\.\d+\.\d+/);
});
test('search filters the mounted index and loads Pagefind for body text', async ({ page }) => {
  await page.goto('web-layer/partials/');
  await page.locator('.docs-search').click();
  const query = page.locator('.ns-cmdk__input');
  await query.fill('definePage');
  const first = page.locator('a.ns-cmdk__item').first();
  await expect(first).toHaveAttribute('href', mount + 'reference/fresh/');
  const lane = page.getByLabel('Lane', { exact: true });
  await lane.selectOption({ label: 'Build' });
  await expect(first).toHaveAttribute(
    'href',
    new RegExp('^' + mount + 'web-layer/'),
  );
  await expect(page.locator('.ns-cmdk__sr-only[aria-live=polite]'))
    .toContainText('result');
  // Exercise full-text results on both sides of a lane change.
  await query.fill('workspace changes that affect');
  await expect(first).toContainText('affect');
  for (
    const href of await page.locator('a.ns-cmdk__item').evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLAnchorElement).href)
    )
  ) {
    expect(href.startsWith(preview)).toBe(true);
    expect(await (await page.request.get(href)).text()).toContain(
      'data-pagefind-filter="lane:Build"',
    );
  }
  await lane.selectOption({ label: 'Start' });
  await expect(first).toHaveAttribute('href', mount + 'upgrade/');
  await query.press('Enter');
  await expect(page).toHaveURL(preview + 'upgrade/');
});
test('breadcrumbs expose direct steps, phone tables sit in two columns, and 320 px benchmarks stay inside article', async ({ page, browser }) => {
  await page.goto('web-layer/builders/');
  const steps = await page.locator('[aria-label="Breadcrumb"] > *').evaluateAll((nodes) =>
    nodes.map((node) => node.textContent?.trim() ?? '')
  );
  expect(steps.length).toBeGreaterThanOrEqual(3);
  expect(steps[0]).toBe('Home');
  expect(steps.at(-1)).toBeTruthy();

  await page.goto('create/');
  const wideSteps = await page.locator('[aria-label="Breadcrumb"] > *').evaluateAll((nodes) =>
    nodes.map((node) => node.textContent?.trim() ?? '')
  );
  expect(wideSteps.length).toBeGreaterThanOrEqual(2);

  if (page.viewportSize()!.width === 390) {
    const touch = await browser.newContext({
      baseURL: preview,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    try {
      const touchPage = await touch.newPage();
      await touchPage.goto('web-layer/builders/');
      const crumbOverlap = await touchPage.locator('.docs-breadcrumb > a').evaluateAll((links) => {
        const boxes = links.map((el) => el.getBoundingClientRect());
        return boxes.slice(1).some((box, i) => box.left < boxes[i].right - 0.5);
      });
      expect(crumbOverlap).toBe(false);
    } finally {
      await touch.close();
    }

    await page.goto('explanation/contracts/');
    const tableState = await page.evaluate(() => {
      const cell = document.querySelector<HTMLElement>('.ns-prose .stack td[data-label]');
      if (!cell) return null;
      const cols = getComputedStyle(cell).gridTemplateColumns.trim().split(/\s+/);
      const value = cell.querySelector<HTMLElement>(':scope > span');
      const cellBox = cell.getBoundingClientRect();
      const valBox = value?.getBoundingClientRect();
      return {
        columns: cols.length,
        sideBySide: Boolean(valBox && valBox.left > cellBox.left + 60),
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(tableState).toEqual({ columns: 2, sideBySide: true, overflowX: 0 });

    await page.goto('design-system/themes/liquid/');
    const themeTableOverflow = await page.locator('.ns-design__table').evaluateAll((boxes) =>
      Math.max(0, ...boxes.map((box) => box.scrollWidth - box.clientWidth))
    );
    expect(themeTableOverflow).toBe(0);

    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto('benchmarks/');
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const benchOverflow = await page.evaluate(() => {
      const article = document.querySelector('article')!;
      return {
        articleOverflow: article.scrollWidth - article.clientWidth,
        docOverflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(benchOverflow).toEqual({ articleOverflow: 0, docOverflow: 0 });
  }
});
test.describe('static reader', () => {
  test.use({ javaScriptEnabled: false });
  test('articles, deep navigation and all example variants remain available', async ({ page }) => {
    await page.goto('web-layer/builders/');
    await expect(page.locator('article pre').first()).toBeVisible();
    await expect(page.locator('.docs-search')).toBeHidden();
    await expect(page.locator('[data-code-copy]:visible')).toHaveCount(0);
    if (page.viewportSize()!.width === 390) {
      await page.locator('.docs-mobile > details > summary').click();
      await expect(page.locator('.docs-menu [aria-current=page]'))
        .toBeVisible();
    }
    await page.goto('design-system/');
    await page.locator('article details:not([open]) > summary').first().click();
    await expect(page.locator('article details[open]')).toHaveCount(1);
    await page.goto(TABS_ARTICLE);
    const panels = page.locator('article [role=tabpanel]');
    expect(await panels.count()).toBeGreaterThan(1);
    for (const panel of await panels.all()) await expect(panel).toBeVisible();
  });
});
