/** The controls of the theme builder, used the way a person does. */
import { expect, type FrameLocator, type Locator, type Page, test as base } from '@playwright/test';
import { contrastRatio } from '../../docs-site/contrast.ts';
import { type GroupName, GROUPS } from '../../docs-site/fresh-ui/create/groups.ts';
import { ROWS } from '../../docs-site/fresh-ui/create/list/rows.ts';

/** A test that also fails when the page reports an error of its own. */
export const test = base.extend<{ errors: string[] }>({
  errors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

export const isPhone = (page: Page): boolean => page.viewportSize()!.width < 600;
export const app = (page: Page): FrameLocator => page.frameLocator('iframe[data-editor]');
/** The root of the app. Its attributes say which theme, scheme and screen it shows. */
export const root = (page: Page): Locator => app(page).locator('html');

export async function openBuilder(page: Page, query = ''): Promise<void> {
  await page.goto('create/' + query);
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
}

/** The browser asks for less data, so nothing loads before it is needed. */
export async function savesData(page: Page): Promise<void> {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'connection', { value: { saveData: true } })
  );
}

/** The theme code in the command that is shown. */
export const codeOf = (page: Page): Promise<string> =>
  page.locator('.take__use:not([hidden]) > .take__field mark').evaluateAll((marks) =>
    marks.map((mark) => mark.textContent).join('')
  );
export const expectCode = (page: Page, code: string | RegExp): Promise<void> =>
  typeof code === 'string'
    ? expect.poll(() => codeOf(page)).toBe(code)
    : expect.poll(() => codeOf(page)).toMatch(code);

export const button = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });
export const list = (page: Page): Locator => page.locator('.list');
export const row = (page: Page, name: string): Locator =>
  page.locator('.row').filter({ has: page.locator(`[data-row="${name}"]`) });
/** The value of a setting in the list. */
export const valueOf = (page: Page, name: string): Locator => row(page, name).locator('b').first();

export async function openGroup(page: Page, name: GroupName): Promise<void> {
  const { title } = GROUPS.find(({ id }) => id === name)!;
  if (!isPhone(page) && !await list(page).isVisible()) await button(page, 'All settings').click();
  const group = button(page, new RegExp(`^${title}(?:, |$)`));
  if (await group.getAttribute('aria-pressed') !== 'true') await group.click();
  await expect(group).toHaveAttribute('aria-pressed', 'true');
}

const groupOf = (name: string): GroupName =>
  GROUPS.find(({ id }) => ROWS[id].some((row) => row.id === name))!.id;
export const isInApp = (name: string): boolean =>
  !!ROWS[groupOf(name)].find(({ id }) => id === name)!.inApp;
/** The window of the choices in the app. */
export const choices = (page: Page): Locator => app(page).locator('.tb-win');

/** The window stands still inside of the app, and its part is in sight. */
export async function expectInSight(page: Page, message?: string): Promise<void> {
  const parts = [page.locator('iframe[data-editor]'), choices(page), app(page).locator('.tb-edge')];
  let last = '';
  await expect.poll(async () => {
    const boxes = await Promise.all(parts.map((part) => part.boundingBox({ timeout: 2_000 })));
    const before = last;
    last = JSON.stringify(boxes);
    if (last !== before) return 'moves';
    const [frame, win, part] = boxes.map((box) => box!);
    const bottom = Math.min(frame.y + frame.height, page.viewportSize()!.height);
    return win.x >= frame.x - 1 && win.x + win.width <= frame.x + frame.width + 1 &&
        win.y >= frame.y - 1 && win.y + win.height <= bottom + 1 &&
        part.y < bottom && part.y + part.height > frame.y
      ? 'in sight'
      : last;
  }, { message, intervals: [80] }).toBe('in sight');
}

/** Show the choices of a setting: below its row, or at the part of the app that it changes. */
export async function openRow(page: Page, name: string): Promise<void> {
  await openGroup(page, groupOf(name));
  const head = page.locator(`[data-row="${name}"]`);
  if (isInApp(name)) {
    await head.click();
    return await expect(choices(page)).toHaveAttribute('data-setting', name);
  }
  if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
}

/** Choose a value of a setting. An empty value is the one of the theme. */
export async function pick(page: Page, name: string, value: string): Promise<void> {
  await openRow(page, name);
  const group = isInApp(name) ? choices(page).locator('.tb-grid') : row(page, name);
  const input = group.locator(`input[type=radio][value="${value}"]`);
  // A sample can have controls of its own, so the label is the one around this input.
  await input.locator('xpath=..').click({ timeout: 10_000 });
  await expect(input).toBeChecked();
}

export const colorField = (page: Page, name: string): Locator =>
  row(page, name).getByLabel(/, any CSS color$/);
/** Write a color into its field. */
export async function writeColor(page: Page, name: string, text: string): Promise<void> {
  await openRow(page, name);
  const field = colorField(page, name);
  await field.fill(text);
  await field.press('Enter');
}

export async function lock(page: Page, name: string): Promise<void> {
  await openRow(page, name);
  const key = isInApp(name)
    ? choices(page).getByRole('button', { name: /^Lock / })
    : row(page, name).getByRole('button', { name: /^Lock: / });
  await key.click();
}

export const wall = (page: Page): Locator => page.getByRole('dialog', { name: 'Themes' });
export async function openWall(page: Page): Promise<void> {
  await page.locator('.name').click();
  await expect(wall(page)).toBeVisible();
}
/** Take a theme from the wall, by its name there. */
export async function chooseTheme(page: Page, name: string): Promise<void> {
  await openWall(page);
  await wall(page).getByRole('button', { name, exact: true }).click();
  await expect(wall(page)).toBeHidden();
}

/** Open a code, a link or JSON in the field of the wall. */
export async function openCode(page: Page, text: string): Promise<void> {
  if (!await wall(page).isVisible()) await openWall(page);
  await wall(page).getByRole('textbox').fill(text);
  await wall(page).getByRole('button', { name: 'Open', exact: true }).click();
}

/** Show the app alone on the screen. There a press reaches its controls, and all of them load. */
export async function openFullSize(page: Page): Promise<void> {
  if (isPhone(page)) await openGroup(page, 'color');
  await button(page, 'App in full size').click();
  await expect(page.locator('.front')).toBeHidden();
}
export async function leaveFullSize(page: Page): Promise<void> {
  await button(page, 'Back to the builder').click();
  await expect(page.locator('.front')).toBeVisible();
}

/** Open a screen of the app with its own link. */
export async function openScreen(page: Page, name: string): Promise<void> {
  if (isPhone(page)) await app(page).getByRole('button', { name: 'Open navigation' }).click();
  await app(page).locator('.ns-dashboard__sidebar').getByRole('link', { name }).first().click();
}

/** The text and the background of an element, with see-through colors over the ones behind them. */
const painted = (part: Locator) =>
  part.evaluate((element) => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    const colors: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      colors.unshift(getComputedStyle(node).backgroundColor);
    }
    const paint = (color: string): string => {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return `rgb(${[...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).join(', ')})`;
    };
    const [ground] = colors.map(paint).slice(-1);
    return { ground, ink: paint(getComputedStyle(element).color) };
  });
export const groundOf = async (part: Locator) => (await painted(part)).ground;
export const contrastOf = async (part: Locator) => {
  const { ink, ground } = await painted(part);
  return contrastRatio(ink, ground);
};
