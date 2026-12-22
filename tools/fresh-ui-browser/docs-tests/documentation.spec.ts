import { expect, test } from '@playwright/test';
import {
  expectAccessible,
  expectSquareCorners,
  preview,
  setPreviewSize,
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
      '',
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
      await expectSquareCorners(page);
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
    await trigger.click();
    const sheet = page.getByRole('dialog', { name: 'Menu' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.docs-sheet-head span')).toHaveText('Menu');
    const headBox = await sheet.locator('.docs-sheet-head').boundingBox();
    const bodyBox = await sheet.locator('.ns-sheet__body').boundingBox();
    expect(headBox!.y + headBox!.height).toBeLessThanOrEqual(bodyBox!.y + 1);
    await expect(sheet.locator('[data-version-mobile] a[data-channel-link]'))
      .toHaveCount(3);
    await expect(sheet.locator(current)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.locator('.docs-mobile-toc summary').click();
    await expect(page.locator('dialog[open] .docs-sheet-head span')).toHaveText(
      'On this page',
    );
    await page.locator('dialog[open] nav a').first().click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  } else {
    await expect(page.locator('.ns-dashboard__sidebar ' + current))
      .toBeVisible();
  }
});
test('desktop top bar stays aligned, marks active sections, and switches channels cleanly', async ({ page }) => {
  const mobile = page.viewportSize()!.width === 390;
  if (mobile) {
    const mobileLefts: number[] = [];
    for (
      const path of [
        '',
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
      const menu = document.querySelector('.docs-mobile > details > summary')!;
      const logo = document.querySelector('.docs-logo')!;
      const toc = document.querySelector('.docs-mobile-toc summary')!;
      return {
        menuRight: menu.getBoundingClientRect().right,
        logoLeft: logo.getBoundingClientRect().left,
        menuDisplay: getComputedStyle(menu).display,
        tocDisplay: getComputedStyle(toc).display,
        tocWidth: toc.getBoundingClientRect().width,
      };
    });
    expect(layout.menuRight).toBeLessThanOrEqual(layout.logoLeft);
    expect(layout.menuDisplay).not.toBe('list-item');
    expect(layout.tocDisplay).not.toBe('list-item');
    expect(layout.tocWidth).toBeGreaterThanOrEqual(300);

    // Wide manifest pages (/create/, /comparisons/benchmarks/) keep styled mobile TOC and hidden breadcrumb.
    for (const path of ['create/', 'comparisons/benchmarks/']) {
      await page.goto(path);
      const wideMobile = await page.evaluate(() => {
        const crumb = document.querySelector('.docs-breadcrumb');
        const toc = document.querySelector('.docs-mobile-toc summary');
        return {
          crumbHidden: !crumb || getComputedStyle(crumb).display === 'none',
          tocDisplay: toc ? getComputedStyle(toc).display : null,
        };
      });
      expect(wideMobile.crumbHidden, path).toBe(true);
      if (wideMobile.tocDisplay !== null) {
        expect(wideMobile.tocDisplay, path).not.toBe('list-item');
      }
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
  for (const path of ['', 'explore/', 'benchmarks/', 'web-layer/builders/']) {
    await page.goto(path);
    const box = await page.evaluate((sel) => ({
      logoLeft: document.querySelector('.docs-logo')!.getBoundingClientRect().left,
      laneLeft: document.querySelector(sel + ' a')!.getBoundingClientRect()
        .left,
      height: document.querySelector('header')!.getBoundingClientRect().height,
    }), desktopLanes);
    positions.push({ path, ...box });
    if (path === '') {
      await expect(page.locator(desktopLanes + ' [aria-current]'))
        .toHaveCount(0);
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

  // Verify desktop lane links render at 14px / 500 (not dropped shorthand 16px / 400).
  const laneFont = await page.locator(desktopLanes + ' a').first().evaluate(
    (el) => {
      const s = getComputedStyle(el);
      return { size: s.fontSize, weight: s.fontWeight };
    },
  );
  expect(laneFont).toEqual({ size: '14px', weight: '500' });

  // Verify control-border WCAG 1.4.11 (>= 3:1), card title hierarchy (19px) & left-aligned actions,
  // hovered active code tab contrast (>= 4.5:1), unclipped tab focus ring, and desktop lane hover.
  await page.goto('');
  const firstTab = page.locator('.ns-tabbed [role=tab][aria-selected=true]').first();
  await firstTab.hover();
  const homeAudit = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const rgb = (value: string) => {
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (c: number[]) =>
      c.map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0.05);
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(rgb(a)), lum(rgb(b))];
      return Math.max(x / y, y / x);
    };
    const bg = getComputedStyle(document.documentElement).backgroundColor;
    const searchBorder = getComputedStyle(document.querySelector('.docs-search')!).borderTopColor;
    const tabEl = document.querySelector('.ns-tabbed [role=tab][aria-selected=true]')!;
    const tab = getComputedStyle(tabEl);
    const tabRect = tabEl.getBoundingClientRect();
    const listRect = document.querySelector('.ns-tabbed__tablist')!.getBoundingClientRect();
    const titleEl = document.querySelector('.ns-card__title')!;
    const cardTitleSize = parseFloat(getComputedStyle(titleEl).fontSize);
    const cardTitle = titleEl.getBoundingClientRect().left;
    const cardAction = document.querySelector('.ns-card__action')!.getBoundingClientRect().left;
    return {
      controlBorderRatio: ratio(searchBorder, bg),
      activeTabRatio: ratio(tab.color, tab.backgroundColor),
      tabRingClearance: Math.min(
        tabRect.top - listRect.top,
        listRect.bottom - tabRect.bottom,
        tabRect.left - listRect.left,
      ),
      cardTitleSize,
      cardActionDelta: Math.abs(cardAction - cardTitle),
    };
  });
  expect(homeAudit.controlBorderRatio).toBeGreaterThanOrEqual(3);
  expect(homeAudit.activeTabRatio).toBeGreaterThanOrEqual(4.5);
  expect(homeAudit.tabRingClearance).toBeGreaterThanOrEqual(6);
  expect(homeAudit.cardTitleSize).toBeGreaterThanOrEqual(19);
  expect(homeAudit.cardActionDelta).toBeLessThanOrEqual(2);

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
    getComputedStyle(el).color === getComputedStyle(document.documentElement).color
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

  // Verify tight desktop widths (1101px, 1185px) stay single-row without horizontal overlap.
  await page.goto('web-layer/builders/');
  for (const width of [1101, 1185]) {
    await page.setViewportSize({ width, height: 900 });
    const tight = await page.evaluate((sel) => {
      const header = document.querySelector('header')!.getBoundingClientRect();
      const lanes = document.querySelector(sel)!.getBoundingClientRect();
      const tools = document.querySelector('.docs-tools')!
        .getBoundingClientRect();
      return {
        height: header.height,
        lanesRight: lanes.right,
        toolsLeft: tools.left,
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    }, desktopLanes);
    expect(tight.height, `width ${width}`).toBeLessThanOrEqual(57);
    expect(tight.lanesRight, `width ${width}`).toBeLessThanOrEqual(
      tight.toolsLeft,
    );
    expect(tight.overflowX, `width ${width}`).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Verify sidebar folders have drawn chevrons (not browser list-item triangles) and lane subtitle.
  await expect(page.locator('.ns-dashboard__sidebar .docs-lane-head__title'))
    .toHaveText('Build');
  await expect(page.locator('.ns-dashboard__sidebar .docs-lane-head__subtitle'))
    .not.toBeEmpty();
  const folderDisplay = await page.locator(
    'summary.ns-dashboard__nav-group-label',
  ).first()
    .evaluate((el) => getComputedStyle(el).display);
  expect(folderDisplay).not.toBe('list-item');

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
  await expect(first.locator('.ns-cmdk__item-kind')).toHaveText('Text');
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
    await page.goto('');
    await page.locator('article details:not([open]) > summary').first().click();
    const panels = page.locator('article [role=tabpanel]');
    expect(await panels.count()).toBeGreaterThan(1);
    for (const panel of await panels.all()) await expect(panel).toBeVisible();
  });
});
