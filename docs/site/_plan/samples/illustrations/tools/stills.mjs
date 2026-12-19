// Draws the stills that a reader without JavaScript sees, and writes them to src/<id>.shots.json.
// Usage: node tools/build.mjs && node tools/stills.mjs && node tools/build.mjs
import { writeFileSync } from 'node:fs';
import { launch } from './browser.mjs';
const root = new URL('..', import.meta.url).pathname;
const b = await launch();
const acts = {
  jobs: [[0, 'mail'], [0, 'order'], [420, 'order'], [380, 'order'], [13400, 'mail'], [
    3600,
    'order',
  ], [1500, '']],
  workflow:
    (await import('./workflow.scenes.mjs')).scenes.find((s) => s[0] === '11-many-orders')[2],
  stream: (await import('./stream.scenes.mjs')).scenes.find((s) => s[0] === '6-catching-up')[2],
};
await Promise.all(
  Object.entries(acts).map(async ([id, list]) => {
    const out = { chart: [] };
    for (const [name, width] of [['wide', 744], ['tall', 358]]) {
      const p = await b.newPage({ viewport: { width, height: 900 } });
      await p.goto(`file://${root}${id}.embed.html`);
      const [stage, chart] = await p.evaluate(([id, list]) => {
        const el = document.getElementById(id), { sim } = el;
        sim.run(700);
        for (const [ms, k, more] of list) sim.run(ms), k && sim.act({ k, ...more });
        sim.run(1);
        const clean = (s) => {
          const c = s.cloneNode(true);
          c.querySelectorAll('[d="M0 0"],[data-gone="1"]').forEach((e) => e.remove());
          c.querySelectorAll('[data-gone]').forEach((e) => e.removeAttribute('data-gone'));
          c.querySelectorAll('text').forEach((e) => e.textContent || e.remove());
          for (let again = true; again;) {
            again = false;
            c.querySelectorAll('g').forEach((g) =>
              g.childNodes.length || (g.remove(), again = true)
            );
          }
          return c.innerHTML.replaceAll(' xmlns="http://www.w3.org/2000/svg"', '');
        };
        return [...el.querySelectorAll('svg.live')].map(clean);
      }, [id, list]);
      const own = (s) =>
        s.replace(/url\(#/g, `url(#${name}-${id}-`).replace(/id="/g, `id="${name}-${id}-`);
      out[name] = own(stage);
      out.chart.push(own(chart));
      await p.close();
    }
    writeFileSync(`${root}src/${id}.shots.json`, JSON.stringify(out));
    console.log(id, JSON.stringify(out).length);
  }),
);
await b.close();
