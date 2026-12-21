/** The code blocks of `apps/docs`: types, tabs, versions, the copied text and the keyboard. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const SITE = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
/** `apps/docs/tests/fixtures/code-blocks.md` has every kind of block. */
const PAGE = 'code-blocks/';

test.use({ baseURL: SITE, permissions: ['clipboard-read', 'clipboard-write'] });

test.beforeEach(async ({ page }) => {
  expect((await page.goto(PAGE))?.status()).toBe(200);
  await page.evaluate(() => document.fonts.ready);
});

const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 0) < 768;

/** The block of code with a text. */
const blockWith = (page: Page, text: string): Locator =>
  page.locator('.code-block').filter({ hasText: text }).first();

const nameIn = (block: Locator, name: string): Locator =>
  block.locator('[data-type]').filter({ hasText: new RegExp(`^${name}$`) }).first();

async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })),
  ).toEqual([]);
}

async function copiedFrom(page: Page, block: Locator): Promise<string> {
  await block.getByRole('button', { name: 'Copy code' }).click();
  await expect(block.getByRole('status')).toHaveText('Copied');
  return page.evaluate(() => navigator.clipboard.readText());
}

test('code: no block and no state of it has an axe finding', async ({ page }) => {
  await expectAccessible(page);
  const cases = blockWith(page, 'With an email');
  await cases.getByRole('button', { name: 'Without' }).click();
  await expect(cases.getByText('The contract requires an email address.')).toBeVisible();
  await page.mouse.move(0, 0);
  await nameIn(blockWith(page, 'triggerJob'), 'upsert').click();
  await expect(page.getByRole('dialog', { name: 'Type of upsert' })).toBeVisible();
  await expectAccessible(page);
});

test('code: the keyboard reads the types of a block and leaves it again', async ({ page }) => {
  test.skip(isPhone(page), 'A phone opens a sheet');
  const block = blockWith(page, 'triggerJob');
  await block.getByRole('button', { name: 'Copy code' }).focus();

  await page.keyboard.press('Tab');
  await expect(nameIn(block, 'db')).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Type of db' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(nameIn(block, 'v1')).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Type of v1' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(nameIn(block, 'v1')).toBeFocused();

  await page.keyboard.press('End');
  const last = block.locator('[data-type]').last();
  await expect(last).toBeFocused();
  await expect(last).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Home');
  await expect(nameIn(block, 'db')).toBeFocused();

  // The card follows its name, and after the card the focus leaves the block.
  const inside = () => block.evaluate((element) => element.contains(document.activeElement));
  for (let stops = 0; await inside(); stops++) {
    expect(stops, 'stops in one block').toBeLessThan(6);
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('dialog', { name: 'Type of db' })).toHaveCount(0);
});

test('code: a card has the signature, a sentence and a way to the definition', async ({ page }) => {
  test.skip(isPhone(page), 'A phone opens a sheet');
  const block = blockWith(page, 'triggerJob');
  await nameIn(block, 'jobs').hover();
  const card = page.getByRole('dialog');
  // The file of `jobs` is another block of this page.
  await expect(card.getByRole('link', { name: 'jobs.ts' })).toHaveAttribute('href', /^#code-\d+-/);
  await card.getByRole('link', { name: 'jobs.ts' }).click();
  await expect(blockWith(page, 'workersContract').locator(':target')).toBeInViewport();

  await nameIn(blockWith(page, 'MembersContractV1'), 'safe').click();
  await expect(card.getByRole('link', { name: '@netscript/sdk/client' }))
    .toHaveAttribute('href', /reference\/sdk\/client\/$/);

  await nameIn(block, 'db').click();
  await card.getByRole('button', { name: 'database/sqlite/mod.ts' }).click();
  const definition = block.getByRole('group', { name: 'Definition in database/sqlite/mod.ts' });
  await expect(definition).toBeFocused();
  await expect(definition).toContainText('export const db = {');
  await page.keyboard.press('Escape');
  await expect(definition).toHaveCount(0);
  await expect(nameIn(block, 'db')).toBeFocused();
});

test('code: a long type opens in its card', async ({ page }) => {
  const block = blockWith(page, 'MembersContractV1');
  await nameIn(block, 'MembersContractV1').click();
  const card = page.getByRole('dialog');
  const type = async () => (await card.locator('pre').textContent() ?? '').trimEnd();
  const short = await type();
  await card.getByRole('button', { name: 'Full type' }).click();
  await expect(card.getByRole('button', { name: 'Full type' })).toHaveCount(0);
  const full = await type();
  expect(short).toContain('…');
  expect(full).not.toContain('…');
  // Both end with the same bracket.
  expect(full.at(-1)).toBe(short.at(-1));
  expect(full.length).toBeGreaterThan(short.length * 2);
  // The card grew, so the pointer can be on another name now.
  await nameIn(block, 'members').dispatchEvent('pointerover', { pointerType: 'mouse' });
  await page.waitForTimeout(400);
  expect(await type()).toBe(full);
  await card.getByRole('button', { name: 'Copy' }).click();
  await expect(card.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(full);
});

test('code: a tap opens a sheet that gives the focus back', async ({ page }) => {
  test.skip(!isPhone(page), 'A wide screen opens a card');
  const name = nameIn(blockWith(page, 'triggerJob'), 'upsert');
  const sheet = page.getByRole('dialog', { name: 'Type of upsert' });
  await name.click();
  await expect(sheet).toBeVisible();
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(name).toBeFocused();

  await name.click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(name).toBeFocused();

  await name.click();
  await page.mouse.click(20, 20);
  await expect(sheet).toHaveCount(0);
});

test('code: the tabs follow the keyboard, and the page keeps the file', async ({ page }) => {
  const blocks = page.locator('.code-block:has([role=tab])');
  const tab = (name: string) => blocks.first().getByRole('tab', { name });
  const panel = blocks.first().getByRole('tabpanel');
  await tab('send-invitation.ts').focus();
  await expect(panel).toHaveAccessibleName('send-invitation.ts');
  await page.keyboard.press('ArrowRight');
  await expect(tab('email.ts')).toBeFocused();
  await expect(tab('email.ts')).toHaveAttribute('aria-selected', 'true');
  await expect(panel).toHaveAccessibleName('email.ts');
  await page.keyboard.press('ArrowRight');
  await expect(tab('send-invitation.ts')).toBeFocused();
  await page.keyboard.press('End');
  await expect(tab('email.ts')).toBeFocused();
  await expect(tab('send-invitation.ts')).toHaveAttribute('tabindex', '-1');

  // The second block has the same file, and so does the next page.
  await expect(blocks.nth(1).getByRole('tabpanel')).toHaveAccessibleName('email.ts');
  await page.reload();
  await expect(tab('email.ts')).toHaveAttribute('aria-selected', 'true');
});

test('code: the buttons switch between two versions', async ({ page }) => {
  const block = blockWith(page, 'defineService');
  const [before, after] = ['await defineService(router, {', "routerName = 'members';"];
  const lines = block.locator('.code-block__line:visible');
  await expect(lines.filter({ hasText: before })).toHaveCount(1);
  await expect(lines.filter({ hasText: after })).toHaveCount(1);
  await block.getByRole('button', { name: 'Stable' }).click();
  await expect(lines.filter({ hasText: after })).toHaveCount(0);
  expect(await copiedFrom(page, block)).toContain(before);
  const answer = await block.getByRole('status').boundingBox();
  const buttons = await block.getByRole('group', { name: 'Version' }).boundingBox();
  expect(answer!.y, 'the answer is below the buttons')
    .toBeGreaterThanOrEqual(buttons!.y + buttons!.height);
  await block.getByRole('button', { name: 'Next' }).click();
  await expect(block.getByRole('button', { name: 'Next' })).toHaveAttribute('aria-pressed', 'true');
  await expect(lines.filter({ hasText: before })).toHaveCount(0);
});

test('code: the copied text has the code alone', async ({ page }) => {
  const file = await copiedFrom(page, blockWith(page, 'status: 409'));
  expect(file.split('\n')[0]).toBe('invite: baseContract');
  expect(file.split('\n')[1]).toBe(
    "  .meta(routeMeta({ method: 'POST', path: '/members/invitations' }))",
  );
  expect(await copiedFrom(page, blockWith(page, 'curl -X POST'))).toBe(
    'MEMBERS=http://localhost:58804   # your port differs\n' +
      'curl -X POST $MEMBERS/api/members/invitations \\\n' +
      '  -H \'content-type: application/json\' -d \'{"email":"maya@acme.example"}\'',
  );
  expect(await copiedFrom(page, blockWith(page, 'generate plugins')))
    .toBe('netscript generate plugins');
  const changes = await copiedFrom(page, blockWith(page, 'defineService'));
  expect(changes).not.toContain('defineService');
  expect(changes).not.toMatch(/^[+−]|line:/m);
  expect(changes.split('\n')[0]).toBe("import { env } from 'node:process';");
  const cases = blockWith(page, 'With an email');
  await cases.getByRole('button', { name: 'Without' }).click();
  const wrong = await copiedFrom(page, cases);
  expect(wrong).toContain('members.invite({})');
  expect(wrong).not.toContain('TS2345');
});

test('code: blocks scroll by default and toggle wrap with hanging indentation', async ({ page }) => {
  const block = blockWith(page, 'MembersContractV1');
  const pre = block.locator('pre');
  const wrap = block.getByRole('button', { name: 'Wrap lines' });
  const longLine = block.locator('.code-block__line').filter({ hasText: 'ALREADY_MEMBER' }).first();

  await expect(wrap).toHaveAttribute('aria-pressed', 'false');
  await expect(block).not.toHaveAttribute('data-wrap');
  const scrollMetrics = await longLine.evaluate((el) => ({
    whiteSpace: getComputedStyle(el).whiteSpace,
    height: el.getBoundingClientRect().height,
    lineHeight: parseFloat(getComputedStyle(el).lineHeight),
  }));
  expect(scrollMetrics.whiteSpace).toBe('pre');
  expect(scrollMetrics.height).toBeLessThanOrEqual(scrollMetrics.lineHeight + 2);
  if (isPhone(page)) {
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      page.viewportSize()!.width,
    );
  }

  await wrap.click();
  await expect(block).toHaveAttribute('data-wrap', '');
  await expect(wrap).toHaveAttribute('aria-pressed', 'true');
  await expect(wrap).toHaveAttribute('title', 'Scroll lines');
  const wrapMetrics = await longLine.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      whiteSpace: style.whiteSpace,
      paddingLeft: parseFloat(style.paddingLeft),
      textIndent: parseFloat(style.textIndent),
      beforeIndent: parseFloat(getComputedStyle(el, '::before').textIndent),
    };
  });
  expect(wrapMetrics.whiteSpace).toBe('pre-wrap');
  expect(wrapMetrics.textIndent).toBeLessThan(0);
  expect(wrapMetrics.paddingLeft + wrapMetrics.textIndent).toBeGreaterThan(0);
  expect(wrapMetrics.beforeIndent).toBe(0);

  const copied = await copiedFrom(page, block);
  expect(copied).toContain("if (result.isDefined && result.error.code === 'ALREADY_MEMBER') {");
  const answerBox = await block.getByRole('status').boundingBox();
  const wrapBox = await wrap.boundingBox();
  expect(answerBox!.x + answerBox!.width).toBeLessThanOrEqual(wrapBox!.x + 1);

  // Prompted terminal blocks and diff blocks keep their gutter markers unshifted when wrapped.
  const promptBlock = blockWith(page, 'curl -X POST');
  await promptBlock.getByRole('button', { name: 'Wrap lines' }).click();
  const promptIndent = await promptBlock.locator('.code-block__line[data-prompt="$"]').first()
    .evaluate((el) => parseFloat(getComputedStyle(el, '::before').textIndent));
  expect(promptIndent).toBe(0);

  const diffBlock = blockWith(page, 'defineService');
  await diffBlock.getByRole('button', { name: 'Wrap lines' }).click();
  const signMetrics = await diffBlock.locator('.code-block__sign').first().evaluate((el) => {
    const preLeft = el.closest('pre')!.getBoundingClientRect().left;
    const rect = el.getBoundingClientRect();
    return { textIndent: parseFloat(getComputedStyle(el).textIndent), offset: rect.left - preLeft };
  });
  expect(signMetrics.textIndent).toBe(0);
  expect(signMetrics.offset).toBeGreaterThanOrEqual(-1);

  await wrap.click();
  await expect(block).not.toHaveAttribute('data-wrap');
  await expect(wrap).toHaveAttribute('aria-pressed', 'false');
  await expect(wrap).toHaveAttribute('title', 'Wrap lines');
  expect(await longLine.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('pre');
});

test(
  'code: without a script every file, version and example is readable',
  async ({ browser }, info) => {
    const context = await browser.newContext({
      baseURL: SITE,
      javaScriptEnabled: false,
      viewport: info.project.use.viewport,
    });
    try {
      const page = await context.newPage();
      await page.goto(PAGE);
      await expect(page.locator('.code-block button:visible')).toHaveCount(0);
      await expect(page.locator('.code-block pre:not(:visible)')).toHaveCount(0);
      for (const text of ['With an email', 'Without', 'email.ts', 'TS2345']) {
        const shown = page.locator('.code-block').getByText(text).filter({ visible: true });
        await expect(shown.first(), text).toBeVisible();
      }
    } finally {
      await context.close();
    }
  },
);
