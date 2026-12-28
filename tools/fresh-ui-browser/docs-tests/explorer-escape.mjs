// Exercise the links of a chosen package. A successful parent response is part of the control.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const [base] = process.argv.slice(2);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(base + 'explore/');
  await page.locator('.explorer__every li a').nth(1).click();
  const action = page.locator('.explorer__about a').first();
  const valid = await action.evaluate((a) => a.href);
  assert(valid.startsWith(base));
  assert.equal((await page.request.get(valid)).status(), 200);
  const parent = new URL('../', base).href;
  await action.evaluate((a, target) => a.href = target, parent);
  const [response] = await Promise.all([page.waitForResponse(parent), action.click()]);
  await page.waitForURL(parent);
  assert.equal(response.status(), 200);
  console.log(page.url());
} finally {
  await browser.close();
}
