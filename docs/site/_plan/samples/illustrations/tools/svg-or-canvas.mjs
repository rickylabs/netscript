// The same solids, drawn as SVG and as canvas: main-thread time per frame. Usage: node tools/svg-or-canvas.mjs
import { launch } from './browser.mjs';
const b = await launch();
const run = async (how, n) => {
  const p = await b.newPage({ viewport: { width: 744, height: 500 }, deviceScaleFactor: 2 });
  await p.setContent(
    '<body style="margin:0"><svg width=744 height=400 style="position:absolute"></svg><canvas width=1488 height=800 style="width:744px;height:400px;position:absolute"></canvas>',
  );
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  await p.evaluate(([how, n]) => {
    const svg = document.querySelector('svg'),
      c = document.querySelector('canvas').getContext('2d');
    const face = 'M0 0L38 0L52 14L52 52L0 52Z',
      left = 'M0 0L-5 5L-5 57L0 52Z',
      low = 'M0 52L-5 57L47 57L52 52Z';
    const P = [left, low, face].map((d) => new Path2D(d)), fill = ['#85898f', '#b4b8b9', '#fff'];
    const el = (k, p, a = {}) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', k);
      for (const i in a) e.setAttribute(i, a[i]);
      return p.append(e), e;
    };
    const all = how === 'svg' && Array.from({ length: n }, (_, i) => {
      const g = el('g', svg);
      const ps = [left, low, face].map((d, k) =>
        el('path', g, { d, fill: fill[k], stroke: k > 1 ? '#222' : 'none' })
      );
      el('text', g, { x: 9, y: 24, 'font-size': 17 }).textContent = 42 + i;
      return [g, ps];
    });
    window.frames = 0;
    requestAnimationFrame(function f(t) {
      window.frames++;
      if (how !== 'svg') {
        c.setTransform(2, 0, 0, 2, 0, 0), c.clearRect(0, 0, 744, 400), c.font = '17px sans-serif';
      }
      for (let i = 0; i < n; i++) {
        const x = 340 + 320 * Math.sin(t / 900 + i), y = 170 + 150 * Math.cos(t / 700 + i * 1.7);
        if (how === 'svg') {
          all[i][0].setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
          all[i][1][1].setAttribute('d', low); // the sides change with the height
        } else {
          c.setTransform(2, 0, 0, 2, x * 2, y * 2);
          P.forEach((d, k) => (c.fillStyle = fill[k], c.fill(d)));
          c.strokeStyle = '#222', c.stroke(P[2]), c.fillStyle = '#222', c.fillText(42 + i, 9, 24);
        }
      }
      requestAnimationFrame(f);
    });
  }, [how, n]);
  const read = async () =>
    Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
    );
  await p.waitForTimeout(400);
  const a = await read(), f = await p.evaluate(() => window.frames);
  await p.waitForTimeout(2000);
  const z = await read(), g = await p.evaluate(() => window.frames);
  await p.close();
  return `${((z.TaskDuration - a.TaskDuration) / (g - f) * 1000).toFixed(2)} ms (${
    ((g - f) / 2).toFixed(0)
  } frames a second)`;
};
for (const n of [12, 40, 160, 600]) {
  console.log(n, 'solids: svg', await run('svg', n), '| canvas', await run('canvas', n));
}
await b.close();
