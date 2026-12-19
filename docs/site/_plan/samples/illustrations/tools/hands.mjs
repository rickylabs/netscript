// Real input on index.html: mouse, touch, dragging the clock, and the theme switch. Usage: node tools/hands.mjs
import { launch } from './browser.mjs';
const root = new URL('..', import.meta.url).pathname;
const b = await launch();
let bad = 0;
const say = (ok, ...t) => (ok || bad++, console.log(ok ? 'ok  ' : 'FAIL', ...t));
// Each has its own context, so both can run at the same time in one browser.
await Promise.all([false, true].map(async (touch) => {
  const c = await b.newContext({
    viewport: { width: touch ? 390 : 1100, height: 844 },
    hasTouch: touch,
  });
  const p = await c.newPage(), err = [];
  p.on('pageerror', (e) => err.push(e.message));
  await p.goto(`file://${root}index.html`);
  const hit = (s) => touch ? p.locator(s).tap() : p.locator(s).click();
  const log = (id) =>
    p.evaluate((id) => document.getElementById(id).sim.state().log.map((f) => f.k).join(' '), id);
  const how = touch ? 'touch' : 'mouse';
  // Jobs: confirm, crash after the email, start, wait for the second email.
  await hit('#jobs [data-a=order]');
  await p.waitForFunction(() =>
    document.getElementById('jobs').sim.state().log.some((f) => f.k === 'mail')
  );
  await hit('#jobs [data-a=worker]');
  await hit('#jobs [data-a=worker]');
  await p.waitForFunction(
    () =>
      document.getElementById('jobs').sim.state().log.some((f) => f.k === 'mail' && f.times > 1),
    null,
    { timeout: 20000 },
  );
  say(
    true,
    how,
    'jobs:',
    await log('jobs'),
    '| step',
    await p.evaluate(() => document.getElementById('jobs').dataset.step),
    '| ticked',
    await p.locator('#jobs .goals .ok').count(),
  );
  // Workflow: place an order and drag the clock past its timer.
  await hit('#workflow [data-a=order]');
  await p.waitForTimeout(2200);
  await p.locator('#workflow [data-a=clock]').scrollIntoViewIfNeeded();
  const box = await p.locator('#workflow [data-a=clock]').boundingBox(), y = box.y + box.height / 2;
  if (touch) {
    const cdp = await c.newCDPSession(p), at = (x) => [{ x, y: y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(box.x + 28) });
    for (let i = 1; i < 13; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: at(box.x + 28 + i * 6),
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await p.mouse.move(box.x + 28, y);
    await p.mouse.down();
    await p.mouse.move(box.x + 180, y, { steps: 12 });
    await p.mouse.up();
  }
  await p.waitForTimeout(2500);
  say(
    (await log('workflow')).includes('released'),
    how,
    'workflow:',
    await log('workflow'),
    '| clock',
    await p.evaluate(() => document.getElementById('workflow').sim.state().clock),
  );
  // Stream: sell, cut, sell, restore.
  for (const k of ['s0', 'line', 's1', 's2', 's0', 'line']) await hit(`#stream [data-a=${k}]`);
  await p.waitForFunction(
    () => document.getElementById('stream').sim.state().log.some((f) => f.k === 'level'),
    null,
    { timeout: 20000 },
  );
  say(true, how, 'stream:', await log('stream'));
  const was = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await hit('.theme');
  say(
    was !== await p.evaluate(() => getComputedStyle(document.body).backgroundColor),
    how,
    'theme switch',
  );
  say(
    !err.length && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    how,
    'no errors, no sideways scroll',
    err.join(),
  );
  await c.close();
}));
await b.close();
process.exitCode = bad ? 1 : 0;
