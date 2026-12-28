/**
 * Pictures of the shop app in every theme, for the list of themes in the theme builder.
 *
 *   node capture-themes.mjs <address of a running docs site> [theme ...]
 *
 * Run it after the look of a theme or of the first screen changes, and commit the pictures.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const [site, ...only] = process.argv.slice(2);
if (!site) throw new Error('Give the address of a running docs site.');

const FOLDER = new URL('../../docs/site/assets/theme-builder/', import.meta.url);
/** The window that the app gets, and the width and quality of its picture. */
const DEVICES = {
  desktop: { width: 1280, height: 820, picture: 720, quality: .74 },
  phone: { width: 412, height: 640, picture: 360, quality: .7 },
};
const base = site.endsWith('/') ? site : `${site}/`;

await mkdir(FOLDER, { recursive: true });
const browser = await chromium.launch();
try {
  const painter = await browser.newPage();
  await painter.goto(`${base}create/`);
  const themes = only.length ? only : await painter.evaluate(() =>
    JSON.parse(document.getElementById('theme-builder-facts').textContent)
      .themes.map(({ id }) => id)
  );
  for (const [device, { width, height, picture, quality }] of Object.entries(DEVICES)) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: picture / width,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    for (const theme of themes) {
      for (const scheme of ['light', 'dark']) {
        const query = new URLSearchParams({ component: 'overview', theme, scheme });
        const answer = await page.goto(`${base}assets/fresh-ui/screens/?${query}`, {
          waitUntil: 'networkidle',
        });
        if (!answer.ok()) throw new Error(`${answer.status()} ${answer.url()}`);
        await page.getByRole('heading', { level: 1, name: 'Overview' }).waitFor();
        await page.evaluate(() => document.fonts.ready);
        const shot = await page.screenshot({ animations: 'disabled' });
        await writeFile(new URL(`${theme}-${scheme}-${device}.webp`, FOLDER), await webp(shot, quality));
      }
      console.log(`${theme}, ${device}`);
    }
    await context.close();
  }

  /** The browser that takes the picture also writes it as WebP. */
  async function webp(png, quality) {
    const text = await painter.evaluate(async ([source, quality]) => {
      const image = await createImageBitmap(await (await fetch(source)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      return new Uint8Array(await blob.arrayBuffer()).toBase64();
    }, [`data:image/png;base64,${png.toString('base64')}`, quality]);
    return Buffer.from(text, 'base64');
  }
} finally {
  await browser.close();
}
