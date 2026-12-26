/** Themes from elsewhere and themes to take along: the wall, codes, links, files and commands. */
import { expect, type Page } from '@playwright/test';
import {
  button,
  chooseTheme,
  codeOf,
  expectCode,
  isPhone,
  openBuilder,
  openCode,
  openWall,
  pick,
  root,
  test,
  wall,
} from './builder-controls.ts';

const field = (page: Page) => wall(page).getByRole('textbox');
const problem = (page: Page) => wall(page).getByRole('alert');
/** The command, prompt or file that is shown. */
const shown = (page: Page) => page.locator('.take__use:not([hidden]) > .take__field > code');
const use = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Use the theme in' }).getByRole('button', { name, exact: true });
const flat = (text: string | null) => text!.replace(/\s+/g, ' ').trim();

test('the wall shows all themes, and a press takes one along with the own changes', async ({ page }) => {
  await openBuilder(page);
  await pick(page, 'primary', '#7c3aed');
  await openWall(page);
  const pictures = wall(page).locator('.pic');
  await expect(pictures).toHaveCount(24);
  await expect(wall(page).locator('.pic[aria-pressed=true] b')).toHaveText('Utility');
  await expect(wall(page).getByRole('heading', { level: 3 })).toHaveText([
    'Studio themes',
    'More styles',
    'Platform themes and NS One',
  ]);
  // Every picture is there, in the scheme of the app and the size of the screen.
  const scheme = await root(page).getAttribute('data-scheme');
  for (const image of await pictures.locator('img').all()) {
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute(
      'src',
      new RegExp(`-${scheme}-${isPhone(page) ? 'phone' : 'desktop'}\\.webp$`),
    );
    await expect.poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(300);
  }
  await wall(page).getByRole('button', { name: 'Bloom', exact: true }).click();
  await expect(wall(page)).toBeHidden();
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expectCode(page, 'ns2_bloom.primary-7c3aed');
  // The focus is back at the name, which opened the wall.
  await expect(page.locator('.name')).toBeFocused();
  await openWall(page);
  await page.keyboard.press('Escape');
  await expect(wall(page)).toBeHidden();
  await expect(page.locator('.name')).toBeFocused();
  await openWall(page);
  await wall(page).getByRole('button', { name: 'Close the themes' }).click();
  await expect(wall(page)).toBeHidden();
});

test('a theme from the wall uses its own component style', async ({ page }) => {
  await openBuilder(page);
  await chooseTheme(page, 'Tonal');
  await expect(root(page)).toHaveAttribute('data-component-style', 'style-tonal');
  await chooseTheme(page, 'Utility');
  await expect(root(page)).toHaveAttribute('data-component-style', 'style-utility');
});

test('codes, theme ids and links open a theme, and a wrong one says why', async ({ page }) => {
  await openBuilder(page);
  await openCode(page, 'ns2_studio-cloud.corners-round.icons-sharp');
  await expect(wall(page)).toBeHidden();
  await expectCode(page, 'ns2_studio-cloud.corners-round.icons-sharp');
  await expect(root(page)).toHaveAttribute('data-icons', 'sharp');
  await openCode(page, 'https://example.org/create/?preset=ns2_bloom.density-airy');
  await expectCode(page, 'ns2_bloom.density-airy');
  await openCode(page, 'studio-signal');
  await expectCode(page, /^ns2_studio-signal/);
  const before = await codeOf(page);
  for (
    const [text, words] of [
      ['ns1_broken', /^This is not a theme code/],
      ['ns3_studio-cloud', /^This code needs a newer version of NetScript\.$/],
      [
        'ns2_studio-cloud.icons-round',
        /^"round" is not a value of "icons"\. It takes one of lucide, sharp, geometric, minimal\.$/,
      ],
      ['ns2_nothing', /\S/],
      ['{', /\S/],
      [JSON.stringify({ version: 2, theme: 'bloom', settings: { icons: 'unknown' } }), /\S/],
    ] as const
  ) {
    await openCode(page, text);
    await expect(problem(page), text).toHaveText(words);
    await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page)).toHaveAccessibleDescription(words);
    // The text stays, so it can be corrected.
    await expect(field(page)).toHaveValue(text);
  }
  await expectCode(page, before);
  // A field of spaces has nothing to open.
  await field(page).fill('   ');
  await field(page).press('Enter');
  await expect(problem(page)).toHaveText('Enter a theme code, a link or JSON.');
  await expect(wall(page)).toBeVisible();
  await expectCode(page, before);
});

test('JSON from a link, the field and a file opens the same theme, and stays in this browser', async ({ page }) => {
  const doc = {
    version: 2,
    theme: 'studio-cloud',
    settings: {
      primary: '#0f7a5a',
      sidebar: 'brand',
      topbar: 'dark',
      scheme: 'light',
      errors: 'orange',
      icons: 'sharp',
    },
  };
  const requests: string[] = [];
  page.on('request', (request) => requests.push(`${request.method()} ${request.url()}`));
  await openBuilder(page, '#theme=' + encodeURIComponent(JSON.stringify(doc)));
  const base =
    'ns2_studio-cloud.primary-0f7a5a.sidebar-brand.topbar-dark.scheme-light.errors-orange';
  await expectCode(page, base + '.icons-sharp');
  await expect(root(page)).toHaveAttribute('data-scheme', 'light');
  await pick(page, 'icons', 'minimal');
  await expectCode(page, base + '.icons-minimal');
  // The address keeps the form of the link.
  const link = new URL(page.url());
  expect(link.searchParams.has('preset')).toBe(false);
  expect(JSON.parse(decodeURIComponent(link.hash.slice('#theme='.length)))).toEqual({
    ...doc,
    settings: { ...doc.settings, icons: 'minimal' },
  });
  await use(page, 'JSON').click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('studio-cloud.json');
  await use(page, 'New app').click();
  await openCode(page, JSON.stringify({ version: 2, theme: 'tonal', settings: {} }));
  await expectCode(page, 'ns2_tonal');
  await use(page, 'JSON').click();
  await page.getByRole('button', { name: 'Open a theme' }).click();
  await use(page, 'New app').evaluate((node: HTMLElement) => node.click());
  const choosing = page.waitForEvent('filechooser');
  await wall(page).getByRole('button', { name: 'Choose a file' }).click();
  await (await choosing).setFiles(await file.path());
  await expect(wall(page)).toBeHidden();
  await expectCode(page, base + '.icons-minimal');
  await button(page, 'Undo').click();
  await expectCode(page, 'ns2_tonal');
  // A file that cannot be read leaves the theme, and says why.
  await openWall(page);
  await wall(page).getByLabel('Theme file').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{'),
  });
  await expect(problem(page)).toBeVisible();
  await expectCode(page, 'ns2_tonal');
  expect(requests.filter((request) => !request.startsWith('GET ') || /0f7a5a|%7B|#/.test(request)))
    .toEqual([]);
});

test('a link with wrong JSON opens the field, and a code gives a regular address again', async ({ page }) => {
  await openBuilder(page, '#theme=%zz');
  await expect(problem(page)).toContainText('Invalid theme preview link');
  await openCode(page, 'ns2_tonal');
  await expectCode(page, 'ns2_tonal');
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  expect(new URL(page.url()).searchParams.get('preset')).toBe('ns2_tonal');
  // The part after `#` wins in a link that has both.
  const json = JSON.stringify({ version: 2, theme: 'tonal', settings: {} });
  await openCode(
    page,
    'https://example.org/create/?preset=ns2_bloom#theme=' + encodeURIComponent(json),
  );
  await expectCode(page, 'ns2_tonal');
  // Another part of the address does not touch the theme.
  await openBuilder(page, '?preset=ns2_bloom');
  await page.evaluate(() => location.hash = 'take');
  await expectCode(page, 'ns2_bloom');
});

test('a wrong link in the open page says why', async ({ page }) => {
  await openBuilder(page);
  await page.evaluate(() => location.hash = '#theme=not-a-theme');
  await expect(wall(page).getByRole('alert')).toBeVisible();
  await expectCode(page, 'ns2_studio-utility');
});

test('one command, a prompt or a file, and copy takes what is shown', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openBuilder(page, '?preset=ns2_studio-cloud.corners-round.icons-sharp');
  const code = 'ns2_studio-cloud.corners-round.icons-sharp';
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const cli =
    /^deno run -A (?:jsr:@netscript\/cli|--minimum-dependency-age=0 jsr:@netscript\/cli@\d\S+) /;
  for (
    const [name, copy, words] of [
      ['New app', 'Copy the command', `init my-app --from shop --yes --preset ${code}`],
      ['Existing app', 'Copy the command', `ui:apply --preset ${code}`],
      ['Coding agent', 'Copy the prompt', '.agents/skills/fresh-ui-theme-studio-cloud/DESIGN.md'],
      ['JSON', 'Copy the JSON', '"theme": "studio-cloud"'],
    ]
  ) {
    await use(page, name).click();
    await expect(use(page, name)).toHaveAttribute('aria-pressed', 'true');
    await expect(shown(page)).toContainText(words);
    await button(page, copy).click();
    await expect.poll(async () => flat(await clipboard())).toBe(
      flat(await shown(page).textContent()),
    );
    if (name.endsWith('app')) expect(await clipboard()).toMatch(cli);
  }
  expect(JSON.parse(await clipboard())).toMatchObject({
    version: 2,
    theme: 'studio-cloud',
    settings: { corners: 'round', icons: 'sharp' },
  });
  await button(page, 'Copy theme code').click();
  await expect.poll(clipboard).toBe(code);
  await button(page, 'Copy the link to this theme').click();
  await expect.poll(clipboard).toMatch(/^http.*\/create\/\?preset=/);
  await page.goto(await clipboard());
  await expectCode(page, code);
  await expect(root(page)).toHaveAttribute('data-icons', 'sharp');
});

test('a browser without a clipboard says so, and the message can go away', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  );
  await openBuilder(page);
  await button(page, 'Copy the command').click();
  const notice = page.locator('.notice');
  await expect(notice).toHaveText(/^The browser blocked the clipboard\./);
  await expect(notice).toBeInViewport({ ratio: 1 });
  // The field shows only the first lines of a long command, so the message has all of it.
  await expect(notice.locator('b')).toHaveText(/init .+ns2_studio-utility$/);
  await button(page, 'Copy the link to this theme').click();
  await expect(notice.locator('b')).toHaveText(/\/create\/\?preset=ns2_studio-utility$/);
  await expect(notice).toBeInViewport({ ratio: 1 });
  // One press selects all of it.
  await notice.locator('b').click();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(
    await notice.locator('b').textContent(),
  );
  // The whole prompt stands on the page.
  await use(page, 'Coding agent').click();
  await button(page, 'Copy the prompt').click();
  await expect(notice.locator('b')).toHaveCount(0);
  await notice.getByRole('button', { name: 'Close the message' }).click();
  await expect(notice).toBeEmpty();
});

const LONG = 'ns2_studio-cloud.primary-0b5fff.primary-dark-60a5fa.gray-slate.tint-high.' +
  'ground-tinted.sidebar-dark.topbar-dark.corners-round.card-corners-large.' +
  'button-corners-sharp.density-comfortable.shadows-soft.borders-thin.lines-clear.' +
  'icons-sharp.buttons-lip.chart-share-waffle';

test('a press opens a text that is longer than its field', async ({ page }) => {
  await openBuilder(page, '?preset=' + LONG);
  for (const name of ['New app', 'Existing app', 'Coding agent', 'JSON']) {
    await use(page, name).click();
    const code = shown(page);
    await code.click();
    await expect.poll(() =>
      code.evaluate((node) => [
        node.scrollHeight - node.clientHeight > 1,
        getComputedStyle(node).maskImage,
      ]), name).toEqual([false, 'none']);
  }
});

test('a long text fades only while a part of it is out of sight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBuilder(page, '?preset=' + LONG);
  for (const name of ['Coding agent', 'JSON']) {
    await use(page, name).click();
    const fade = () => shown(page).evaluate((node) => getComputedStyle(node).maskImage);
    await expect.poll(fade, `${name} on a phone`).toContain('gradient');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(fade, `${name} on a wide screen`).toBe('none');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(fade, `${name} on a phone again`).toContain('gradient');
  }
});

test('the same look in another form changes the form of the address', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_pixel.corners-sharp');
  await use(page, 'JSON').click();
  const json = await shown(page).innerText();
  await page.evaluate(() => scrollTo(0, 0));
  await openCode(page, json);
  await expect(wall(page)).toBeHidden();
  await expect(page).toHaveURL(/#theme=/);
  expect(new URL(page.url()).search).toBe('');
  await openCode(page, 'ns2_pixel.corners-sharp');
  await expect(page).toHaveURL(/\?preset=ns2_pixel\.corners-sharp$/);
});

test('no option of a command breaks over two lines', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-cloud.corners-round.density-comfortable.icons-sharp');
  for (const name of ['New app', 'Existing app', 'Coding agent']) {
    await use(page, name).click();
    const broken = await shown(page).locator('.kept').evaluateAll((parts) =>
      parts.filter((part) => new Set([...part.getClientRects()].map(({ y }) => y)).size > 1)
        .map((part) => part.textContent)
    );
    expect(broken, name).toEqual([]);
    // The commands break at a space or a dot, so the field has no sideways scroll.
    expect(await shown(page).evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(
      true,
    );
  }
});

test('the app runs without the builder at its own address', async ({ page }) => {
  await page.goto(
    'assets/fresh-ui/screens/?component=overview&theme=studio-cloud&scheme=dark' +
      '&primary=%232563eb&primaryDark=%23ff0000&buttons=lip&chart-time=line&icons=sharp',
  );
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-preview-ready', 'overview');
  await expect(html).toHaveAttribute('data-preset', 'studio-cloud');
  await expect(html).toHaveAttribute('data-form-buttons', 'lip');
  await expect(html).toHaveAttribute('data-icons', 'sharp');
  await expect(page.locator('[data-chart=axes]').first()).toHaveAttribute('data-form', 'line');
  // The color for dark mode has two names in links.
  expect(
    await html.evaluate((node) => getComputedStyle(node).getPropertyValue('--ns-primary').trim()),
  )
    .toMatch(/#ff0000|oklch\(0?\.?62/);
  // Nobody edits it here, so a press works like in an app.
  await page.getByRole('button', { name: 'Last 5 weeks' }).click();
  await expect(page.locator('#tb')).toHaveCount(0);
});
