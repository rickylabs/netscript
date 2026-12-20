// Measures what cannot be read from the source. Usage: node tools/check.mjs   (under a minute)
// BROWSER=firefox or BROWSER=webkit runs the same checks there. The slowed CPU is Chromium only.
import { statSync } from 'node:fs';
import { kind, launch } from './browser.mjs';
const chrome = kind === 'chromium', root = new URL('..', import.meta.url).pathname;
const b = await launch(kind);
console.log(kind, b.version());
const ids = ['jobs', 'workflow', 'stream'];
let bad = 0;
const say = (ok, name, text) => (ok || bad++, console.log(ok ? 'ok  ' : 'FAIL', name, text));
const open = async (id, o = {}) => {
  const c = await b.newContext({ viewport: { width: 744, height: 900 }, ...o });
  const p = await c.newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && p.errors.push(m.text()));
  await p.goto(`file://${root}${id}.embed.html`);
  await p.evaluate(() => document.fonts.ready);
  return p;
};
const busy = {
  jobs: [...Array(16).fill([60, 'order'])],
  workflow: [[0, 'order'], [200, 'order'], [200, 'order'], [200, 'order'], [1500, 'pay'], [
    200,
    'pay',
  ], [200, 'clock', { v: 40 }]],
  stream: [...Array(14).fill([70, 's0']), [200, 'line'], ...Array(8).fill([60, 's1']), [
    100,
    'line',
  ], [2600, 'reload']],
};
const q = (a, n) => a[Math.min(a.length - 1, a.length * n | 0)];

// 1. Frame work in a busy moment, in real time and with the CPU slowed down four times. One page at a time.
for (const id of ids) {
  for (const slow of chrome ? [1, 4] : [1]) {
    const p = await open(id);
    const cdp = chrome && await p.context().newCDPSession(p);
    if (cdp) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
      await cdp.send('Performance.enable');
    }
    const busyTime = async () =>
      cdp && (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')
        .value;
    const from = await busyTime();
    const r = await p.evaluate(async ([id, acts]) => {
      const { sim } = document.getElementById(id),
        wait = (ms) => new Promise((f) => setTimeout(f, ms));
      await wait(300);
      sim.work.length = 0;
      const gaps = [];
      let last = performance.now(), on = true;
      requestAnimationFrame(function f(t) {
        gaps.push(t - last), last = t, on && requestAnimationFrame(f);
      });
      for (const [ms, k, more] of acts) await wait(ms), sim.act({ k, ...more });
      await wait(2600);
      on = false;
      return {
        work: [...sim.work].sort((a, b) => a - b),
        gaps: gaps.slice(2).sort((a, b) => a - b),
      };
    }, [id, busy[id]]);
    const main = (await busyTime() - from) / r.gaps.length * 1000;
    const [m, n, x] = [q(r.work, .5), q(r.work, .99), r.work.at(-1)];
    say(
      slow > 1 || n < 8,
      `${id} frame work, CPU /${slow}:`,
      `${
        chrome ? `everything on the main thread ${main.toFixed(1)} ms a frame on average; ` : ''
      }script alone: median ${m.toFixed(1)} ms, p99 ${
        n.toFixed(1)
      } ms, longest ${x.toFixed(1)} ms over ${r.work.length} frames; time between frames p50 ${
        q(r.gaps, .5).toFixed(1)
      }, p99 ${q(r.gaps, .99).toFixed(1)}`,
    );
    await p.context().close();
  }
}

// 2. Everything else can run side by side.
await Promise.all(ids.map(async (id) => {
  await Promise.all([744, 358, 320].map(async (width) => {
    const p = await open(id, { viewport: { width, height: 900 } });
    // No step, no sentence and no action may change the height of the page.
    const r = await p.evaluate(async (id) => {
      const el = document.getElementById(id), { sim } = el, words = el.querySelector('.words');
      const tall = new Map(), H = () => el.offsetHeight, first = H();
      let seed = 7;
      const rnd = (n) => (seed = seed * 48271 % 2147483647) % n;
      const keys = [...el.querySelectorAll('[data-a]')].map((b) => b.dataset.a);
      for (let i = 0; i < 400; i++) {
        const k = keys[rnd(keys.length)], s = sim.state();
        sim.act(k === 'clock' ? { k, v: Math.min(120, s.clock + rnd(12)) } : { k });
        if (i % 80 === 79) sim.reset();
        if (i % 25 === 0) sim.go(rnd(4));
        sim.run(rnd(5) * 160, 32);
        if (H() !== first) tall.set(words.textContent, H() - first);
      }
      const over = [...el.querySelectorAll('button,p,li,dt,h3,.stage')].filter((e) =>
        e.getBoundingClientRect().right > innerWidth + .5 &&
        getComputedStyle(e).visibility !== 'hidden'
      ).map((e) => e.className + e.textContent.slice(0, 30));
      // Labels on the stage that leave it.
      const cut = [...el.querySelectorAll('svg.live text')].filter((t) =>
        t.getBoundingClientRect().right > innerWidth
      ).map((t) => t.textContent);
      sim.reset();
      const small = [...el.querySelectorAll('button,input,summary')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.height && getComputedStyle(e).visibility !== 'hidden' &&
          (r.height < 43.5 || r.width < 43.5);
      }).map((e) => `${e.className || e.tagName} ${e.offsetWidth}x${e.offsetHeight}`);
      return {
        tall: [...tall],
        over,
        cut,
        small,
        wide: document.documentElement.scrollWidth - innerWidth,
      };
    }, id);
    say(!r.tall.length, `${id} ${width} height stays:`, JSON.stringify(r.tall.slice(0, 4)));
    say(
      !r.over.length && !r.cut.length && r.wide <= 0,
      `${id} ${width} nothing leaves the page:`,
      JSON.stringify([r.over.slice(0, 3), r.cut.slice(0, 3), r.wide]),
    );
    say(!r.small.length, `${id} ${width} targets are 44 px:`, r.small.join(', '));
    say(!p.errors.length, `${id} ${width} no errors:`, p.errors.join(' | ').slice(0, 200));
    await p.context().close();
  }));
  // Keyboard only.
  {
    const p = await open(id), seen = [];
    for (let i = 0; i < 24; i++) {
      await p.keyboard.press('Tab');
      const k = await p.evaluate(() => {
        const e = document.activeElement, s = getComputedStyle(e);
        return e === document.body
          ? ''
          : (e.dataset.a || e.className || e.tagName.toLowerCase() || '?') +
            (s.outlineStyle === 'none' ? '!' : '');
      });
      if (!k) break;
      seen.push(k);
      if (['order', 's0'].includes(k)) await p.keyboard.press('Enter');
      if (k === 'clock') await p.waitForTimeout(1500), await p.keyboard.press('ArrowRight');
    }
    const got = await p.evaluate((id) => document.getElementById(id).sim.state().log.length, id);
    const v = id === 'workflow'
      ? await p.evaluate(() => document.getElementById('workflow').sim.state().clock)
      : 1;
    say(got > 0 && v > 0 && !seen.some((s) => s.endsWith('!')), `${id} keyboard:`, seen.join(' '));
    // Words for a screen reader.
    await p.waitForTimeout(900);
    const live = await p.evaluate(
      (id) => document.querySelector(`#${id} [role=status]`).textContent,
      id,
    );
    const names = await p.evaluate(
      (id) =>
        [...document.querySelectorAll(`#${id} button, #${id} input`)].filter((b) =>
          !(b.getAttribute('aria-label') || b.textContent.trim())
        ).length,
      id,
    );
    say(live.length > 5 && !names, `${id} live text:`, live);
    await p.context().close();
  }
  // Reduced motion: the state after an action is on the page in the next frame, at rest.
  {
    const p = await open(id, { reducedMotion: 'reduce' });
    const r = await p.evaluate(async ([id, acts]) => {
      const el = document.getElementById(id), { sim } = el;
      const pos = () =>
        [...el.querySelectorAll('svg.live g[transform]')].map((g) => g.getAttribute('transform'))
          .join('|');
      let moved = 0;
      for (const [ms, k, more] of acts) {
        sim.run(ms), sim.act({ k, ...more }), sim.run(16, 16);
        const a = pos(), same = () => JSON.stringify({ ...sim.state(), t: 0, at: 0 }), t = same();
        sim.run(16, 16);
        if (a !== pos() && t === same()) moved++;
      }
      return { moved, log: sim.state().log.length };
    }, [id, busy[id]]);
    say(r.moved === 0 && r.log > 5, `${id} reduced motion:`, JSON.stringify(r));
    await p.context().close();
  }
  // Without JavaScript, and the page while its script loads.
  {
    const p = await open(id, { javaScriptEnabled: false });
    const n = await p.locator(`#${id} .shot.wide`).first().evaluate((
      e,
    ) => [
      e.querySelectorAll('text').length,
      getComputedStyle(e).display,
      document.querySelectorAll('button').length &&
      [...document.querySelectorAll('button')].filter((b) => b.offsetHeight).length,
    ]).catch((e) => e.message);
    say(n[0] > 5 && n[1] === 'block' && n[2] === 0, `${id} no JavaScript:`, JSON.stringify(n));
    await p.context().close();
    const s = await open(id);
    const [a, z, bg] = await s.evaluate((id) => {
      const e = document.getElementById(id), z = e.offsetHeight;
      e.classList.remove('js');
      return [e.offsetHeight, z, getComputedStyle(document.body).backgroundColor];
    }, id);
    say(
      a === z && bg === 'rgba(0, 0, 0, 0)',
      `${id} same height before its script runs, no background:`,
      `${a} ${z} ${bg}`,
    );
    await s.context().close();
  }
  const size = statSync(`${root}${id}.embed.html`).size;
  say(size < 400e3, `${id} file:`, `${(size / 1000).toFixed(0)} KB`);
}));
await b.close();
console.log(bad ? `${bad} failed` : 'all good');
process.exitCode = bad ? 1 : 0;
