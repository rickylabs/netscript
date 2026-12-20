/** Run against the local assistant created by scaffold.assistant, before Aspire stops. */
import assert from 'node:assert/strict';
import { chromium } from '../../../../tools/fresh-ui-browser/node_modules/playwright-core/index.mjs';

const base = new URL(process.argv[2]);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = page.locator('textarea[name="message"]');
  const turn = page.locator('.chat-turn').last();

  // Use the development inbox and the normal sign-in form.
  await page.goto('/chat');
  await page.locator('input[name="email"]').fill('browser@example.com');
  await button('Send code').click();
  await page.locator('input[name="code"]').waitFor();
  const inbox = await page.request.get('/inbox');
  const code = /Your code is (\d{6})/.exec(await inbox.text())?.[1];
  assert(code, 'The development inbox did not receive the code');
  await page.locator('input[name="code"]').fill(code);
  await button('Sign in').click();
  await page.waitForURL('**/chat');
  await page.getByText(/a test model answers here/).waitFor();

  // Lose only the first GET of the saved turn. The second must restore Send without a reload.
  const savedTurn = /\/turns\/[0-9a-f-]+\/?$/;
  const interrupt = (route) => route.fulfill({ status: 503, body: 'Temporarily unavailable' });
  await page.route(savedTurn, interrupt, { times: 1 });
  const firstRead = page.waitForResponse((r) => savedTurn.test(r.url()) && r.status() === 503);
  await field.fill('What can you do?');
  await button('Send').click();
  await page.waitForURL(/\/chat\/[0-9a-f-]+/);
  await turn.locator('.chat-answer[aria-busy="true"]').getByText(/This is/).first().waitFor();
  const draft = 'Keep this draft while the answer is being saved';
  await field.fill(draft);
  await firstRead;
  await turn.locator('.chat-answer[id]').waitFor();
  assert.equal(await field.inputValue(), draft);
  await button('Send').waitFor();

  // The second request uses the partial form. A failed Stop must allow another attempt.
  await page.route('**/stop', (route) => route.fulfill({ status: 503 }), { times: 1 });
  await field.press('Enter');
  await button('Stop generating').waitFor();
  await field.fill('Next question');
  await button('Stop generating').click();
  await page.getByText('Could not stop the answer. Try again.').waitFor();
  await button('Stop generating').click();
  await turn.getByText('You stopped this answer.').waitFor();
  assert.equal(await field.inputValue(), 'Next question');
  assert.equal(await page.locator('.chat-turn').count(), 2);

  // If both reads fail, the writer can still send another message or reopen the saved chat.
  await page.route(savedTurn, interrupt, { times: 2 });
  await button('Send').click();
  await button('Reload the chat').waitFor();
  await button('Send').waitFor();
  assert.equal(await turn.locator('.chat-answer').getAttribute('aria-busy'), 'false');
  await button('Reload the chat').click();
  await turn.locator('.chat-answer[id]').waitFor();
  assert.equal(await page.locator('.chat-turn').count(), 3);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
