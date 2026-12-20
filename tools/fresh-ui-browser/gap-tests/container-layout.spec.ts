import { expect, type Page, test } from '@playwright/test';

test.beforeEach(async ({ page }, info) => {
  test.skip(
    page.viewportSize()!.width < 900,
    'The columns of this page are wider than a phone.',
  );
  const scheme = info.project.use.colorScheme === 'dark' ? 'dark' : 'light';
  await page.goto(`/container-layout?scheme=${scheme}`);
  await expect(page.getByRole('heading', { name: 'Container layouts' }))
    .toBeVisible();
});

/** Boxes of all matching elements in viewport coordinates. */
const boxes = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    })
  );

test('responsive-table/follows-its-container', async ({ page }) => {
  await expect(page.locator('#table-narrow thead')).toBeHidden();
  const [card] = await boxes(page, '#table-narrow .ns-card');
  for (
    const value of await boxes(
      page,
      '#table-narrow .ns-responsive-table__cell-value',
    )
  ) {
    expect(value.right).toBeLessThanOrEqual(card.right);
  }
  await expect(page.locator('#table-medium thead')).toBeVisible();
  const [wide] = await boxes(page, '#table-medium .ns-card');
  for (const cell of await boxes(page, '#table-medium td:last-child')) {
    expect(cell.right).toBeLessThanOrEqual(wide.right);
  }
  // The caption stays for screen readers and takes no place.
  await expect(page.getByRole('table', { name: 'Latest orders' }).first())
    .toBeVisible();
  const [caption] = await boxes(page, '#table-medium caption');
  expect(caption.bottom - caption.top).toBeLessThanOrEqual(1);
});

test('stats-grid/four-figures-stand-two-and-two', async ({ page }) => {
  const rows = async (id: string) =>
    new Set(
      (await boxes(page, `${id} .ns-stats-grid__card`)).map((box) => Math.round(box.top)),
    )
      .size;
  expect(await rows('#figures-pairs')).toBe(2);
  // Joined figures have no gap, so four of them still fit here.
  expect(await rows('#figures-joined')).toBe(1);
});

test('stepper/narrow-titles-do-not-touch', async ({ page }) => {
  const titles = await boxes(page, "#stepper-narrow [data-part='title']");
  const indicators = await boxes(
    page,
    "#stepper-narrow [data-part='indicator']",
  );
  expect(titles).toHaveLength(4);
  titles.forEach((title, index) => {
    expect(title.top).toBeGreaterThanOrEqual(indicators[index].bottom);
    if (index > 0) {
      expect(title.left).toBeGreaterThan(titles[index - 1].right + 2);
    }
  });
  const [column] = await boxes(page, '#stepper-narrow');
  expect(titles[3].right).toBeLessThanOrEqual(column.right);
});

test('slider/value-stays-inside-the-component', async ({ page }) => {
  const [slider] = await boxes(page, '#slider-value .ns-slider');
  const [output] = await boxes(page, '#slider-value output');
  const [next] = await boxes(page, '#slider-value p');
  expect(output.top).toBeGreaterThanOrEqual(slider.top);
  expect(output.bottom).toBeLessThanOrEqual(next.top);
});

test('item/separators-are-straight', async ({ page }) => {
  const line = await page.locator('#item-separators .ns-item').nth(1).evaluate(
    (element) => {
      const style = getComputedStyle(element, '::before');
      return { radius: style.borderTopLeftRadius, width: style.borderTopWidth };
    },
  );
  expect(line).toEqual({ radius: '0px', width: '1px' });
});

test('button-group/the-chosen-button-keeps-its-color', async ({ page }) => {
  const chosen = page.getByRole('link', { name: '7 days' });
  const other = page.getByRole('link', { name: '30 days' });
  const color = (element: Element) => getComputedStyle(element).backgroundColor;
  const before = await chosen.evaluate(color);
  expect(before).not.toBe(await other.evaluate(color));
  await chosen.hover();
  expect(await chosen.evaluate(color)).toBe(before);
});

test('button/the-smallest-size-is-lower-than-the-small-one', async ({ page }) => {
  const height = await page.getByRole('button', { name: 'Small' }).evaluate((element) => ({
    button: getComputedStyle(element).minHeight,
    token: getComputedStyle(element).getPropertyValue('--ns-control-height-xs').trim(),
  }));
  expect(height.button).toBe(height.token);
});
