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
  // A chart label must not position a button label like a bar on the plot. The page reset
  // must not make the invisible controls over the legend and the chart cover their values.
  await page.goto('/usage');
  const picker = page.getByRole('group', { name: 'Chart measure' });
  const answers = picker.getByRole('button', { name: 'Answers' });
  await answers.waitFor();
  const plot = page.locator('figure[data-chart="axes"]');
  await plot.locator('input').first().waitFor({ state: 'attached' });
  assert(
    await plot.locator('input').evaluateAll((inputs) =>
      inputs.every((input) => getComputedStyle(input).opacity === '0')
    ),
  );
  await answers.click();
  await page.locator('figure[data-form="area"]').waitFor();
  assert.equal(await answers.getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 320, height: 760 });
  await picker.getByRole('button', { name: 'Tokens' }).press('Enter');
  await page.locator('figure[data-form="stack"]').waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // An absolutely positioned chart label can escape its button without widening the page.
  for (const button of await picker.getByRole('button').all()) {
    assert(
      await button.evaluate((element) => {
        const label = element.querySelector('[data-part="label"]')?.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return label && label.width > 0 && label.left >= box.left - 0.5 &&
          label.right <= box.right + 0.5 && label.top >= box.top - 0.5 &&
          label.bottom <= box.bottom + 0.5;
      }),
      'A measure label escaped its button on a narrow screen',
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
