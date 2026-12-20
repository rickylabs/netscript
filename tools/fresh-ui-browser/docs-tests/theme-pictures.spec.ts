import { expect, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const site = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;

test('only the selected theme and width load', async ({ page }, info) => {
  test.skip(
    !process.env.DOCS_THEME_PICTURES,
    'Run deno task docs:theme-pictures before this test.',
  );
  const width = page.viewportSize()!.width === 390 ? 390 : 1440;
  await page.setViewportSize({ width, height: 900 });
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('.jpg')) requests.push(req.url());
  });
  await page.goto(site);
  await page.evaluate(() => {
    const image = document.createElement('img');
    image.alt = 'Members';
    image.dataset.themePicture = '';
    document.body.prepend(image);
  });
  await page.addScriptTag({
    type: 'module',
    url: site + 'theme-pictures/picture.js',
  });
  expect(requests).toEqual([]);
  const image = page.getByAltText('Members', { exact: true });
  for (const theme of ['studio-utility', 'tonal']) {
    await image.evaluate(
      (el, id) => el.setAttribute('data-theme-picture', id),
      theme,
    );
    await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).currentSrc)).toContain(
      theme + '-',
    );
    await image.evaluate((el) => (el as HTMLImageElement).decode());
    expect(requests.at(-1)).toMatch(
      new RegExp(
        theme + '-[a-f0-9]+-' + info.project.use.colorScheme + '-' + width +
          '\\.jpg$',
      ),
    );
  }
  expect(requests).toHaveLength(2);
});
