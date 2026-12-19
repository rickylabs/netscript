/** Example for the guide: draws the state of `print.model.ts`. */
import { type Frame, type Look, Pen, svg, type View } from './engine.ts';
import { PRESS, SLIP } from './plan.ts';
import { PRINT, type Print } from './print.model.ts';

export const printView = ({ stage, chart, cast, over, down }: Frame): View<Print> => {
  const floor = new Pen(svg('g', stage)), cards = svg('g', stage);
  cast.fly = svg('g', stage);
  const press = svg('g', stage), mine = new Pen(chart);
  return {
    draw(s, W) {
      const printer = W - 160, tray = W - 76, y = 38;
      floor.begin();
      floor.well(90, 28, printer - 102, 72);
      floor.well(printer, 28, 72, 72);
      floor.well(tray, 28, 72, 72);
      floor.text('lb', 90, 18, `Waiting  ${s.line.length}`);
      floor.text('lb', printer, 18, 'Printer');
      floor.text('lb', tray, 18, 'Printed');
      floor.end();

      // One document keeps one id, so it moves from place to place.
      const doc = (n: number, x: number, look: Partial<Look>) =>
        cast.put(cards, 'd' + n, { x, y, p: SLIP, n, c: 'wait', from: [20, 30], ...look });
      s.done.slice(-3).forEach((n, i) =>
        doc(n, tray + 10 + i * 5, { y: y - i * 5, c: 'done', fill: 1, exit: 'none' })
      );
      if (s.busy) {
        const left = (s.busy.endAt - s.t) / PRINT;
        doc(s.busy.n, printer + 10, { c: 'run', fill: 1 - left });
      }
      s.line.forEach((n, i) => doc(n, printer - 70 - i * 61, {}));
      cast.put(press, 'press', {
        x: 9,
        y: 32,
        p: PRESS,
        n: s.next,
        s: 'Print',
        at: [9, 29],
        sat: [8.5, 52],
        c: 'press',
        h: 6,
        d: down('add') ? 0 : over('add') ? 9 : 6,
      });
    },
    chart(s, W) {
      const x = (t: number) => 8 + t / Math.max(10_000, s.t) * (W - 16);
      mine.begin();
      mine.poly('ca', [8, 40], [W - 8, 40]);
      for (const f of s.log.filter((f) => f.k === 'taken')) {
        const a = x(f.t), b = x(Math.min(s.t, f.t + PRINT));
        mine.poly(s.busy?.n === f.n ? 'cb now' : 'cb', [a, 30], [b, 30], [b, 18], [a, 18]);
      }
      mine.end();
      return false;
    },
    goals: (s) => [[s.done.length > 2]],
    say: (f) =>
      `{doc} Document ${f.n} ${
        { added: 'is in the queue', taken: 'is printing', printed: 'is printed' }[f.k]
      }.`,
    rate: (s) => s.busy ? 1 : 0,
    controls: (s) => ({ add: { t: `Print document ${s.next}` } }),
    counts: (s) => [s.next - 1, s.done.length],
  };
};
