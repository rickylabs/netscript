import { chromium } from '@playwright/test';
import { json } from 'node:stream/consumers';
import { rename } from 'node:fs/promises';

const jobs = await json(process.stdin);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  for (const { id, html, shots } of jobs) {
    await page.setContent(html);
    await page.getByRole('heading', { name: 'Members', exact: true }).waitFor();
    for (const { width, scheme, path } of shots) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(async (mode) => {
        document.documentElement.dataset.scheme = mode;
        await document.fonts.ready;
      }, scheme);
      await page.screenshot({
        path: path + '.tmp',
        type: 'jpeg',
        quality: 90,
        animations: 'disabled',
      });
      await rename(path + '.tmp', path);
    }
    console.log(id);
  }
} finally {
  await browser.close();
}
