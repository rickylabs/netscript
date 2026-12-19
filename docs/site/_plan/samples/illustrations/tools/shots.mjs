// Pictures of every key state, and one contact sheet per illustration.
// Usage: node tools/shots.mjs [ids]   writes shots/<id>/<scene>-<theme>-<width>.png and shots/<id>.sheet.png
import { mkdirSync } from 'node:fs';
import { launch } from './browser.mjs';
const root = new URL('..', import.meta.url).pathname;
const ids = process.argv.length > 2 ? process.argv.slice(2) : ['jobs', 'workflow', 'stream'];
const b = await launch();
const ground = { light: '#f9f9f8', dark: '#0f1113' };
await Promise.all(ids.map(async (id) => {
  const { scenes } = await import(`${root}tools/${id}.scenes.mjs`), cells = {};
  mkdirSync(`${root}shots/${id}`, { recursive: true });
  for (const width of [744, 358]) {
    await Promise.all(['light', 'dark'].map(async (theme) => {
      const p = await b.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
      p.on('pageerror', (e) => console.log('ERROR', id, e.message));
      await p.goto(`file://${root}${id}.embed.html`);
      await p.evaluate(async ([t, c]) => {
        document.documentElement.dataset.theme = t;
        document.body.style.background = c;
        await document.fonts.ready;
      }, [theme, ground[theme]]);
      for (const [name, step, acts] of scenes) {
        const box = await p.evaluate(([id, step, acts]) => {
          const el = document.getElementById(id), { sim } = el;
          sim.reset();
          sim.run(700);
          for (const [ms, k, more] of acts) sim.run(ms), k && sim.act({ k, ...more });
          sim.go(step);
          sim.run(1);
          const s = el.querySelector('.stage').getBoundingClientRect(),
            w = el.querySelector('.words').getBoundingClientRect();
          return { y: s.top + scrollY - 2, height: w.bottom - s.top + 6 };
        }, [id, step, acts]);
        await p.waitForTimeout(190);
        await p.screenshot({
          path: `${root}shots/${id}/${name}-${theme}-${width}.png`,
          fullPage: true,
        });
        const cut = await p.screenshot({ clip: { x: 0, width, ...box }, fullPage: true });
        cells[`${name}-${theme}-${width}`] = cut.toString('base64');
      }
      await p.close();
    }));
  }
  const cell = (k, w) => `<img width=${w} src="data:image/png;base64,${cells[k]}">`;
  const s = await b.newPage({ viewport: { width: 1620, height: 900 }, deviceScaleFactor: 1 });
  await s.setContent(
    `<body style="margin:0;padding:24px;background:#8b8e90;font:500 15px sans-serif;width:1572px">${
      scenes.map(([name], i) =>
        `<div style="margin-bottom:22px"><div style="margin-bottom:6px">${
          name.replace(/^\d+-/, i + 1 + '. ').replaceAll('-', ' ')
        }</div><div style="display:flex;gap:12px;align-items:flex-start">${
          cell(`${name}-light-744`, 520) + cell(`${name}-dark-744`, 520) +
          cell(`${name}-light-358`, 250) + cell(`${name}-dark-358`, 250)
        }</div></div>`
      ).join('')
    }`,
  );
  await s.screenshot({ path: `${root}shots/${id}.sheet.png`, fullPage: true });
  console.log(id, Object.keys(cells).length, 'frames');
}));
await b.close();
