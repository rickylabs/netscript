import type { Drawing, Mark, Sequence } from './types.ts';
import { line, plate, route, text } from './shapes.ts';
import { measure } from './text.ts';

const HEAD = 40;
const ROW = 52;

/** Participants as plates in a row, one line of time below each, messages from top to bottom. */
export function drawSequence(sequence: Sequence, width = 744): Drawing {
  const { actors, messages } = sequence;
  const boxes = actors.map((a) => Math.max(120, Math.ceil(measure(a.title, 15)) + 36));
  const index = new Map(actors.map((a, i) => [a.id, i]));
  // Each gap is as wide as the longest message that crosses only that gap.
  const gaps = actors.slice(1).map((_, i) =>
    Math.max(
      (boxes[i] + boxes[i + 1]) / 2 + 32,
      ...messages.map((m) => {
        const [a, b] = [index.get(m.from)!, index.get(m.to)!];
        if (a === b && a === i) return measure(m.label, 14) + 60;
        return Math.min(a, b) === i && Math.abs(a - b) === 1 ? measure(m.label, 14) + 48 : 0;
      }),
    )
  );
  const natural = boxes[0] / 2 + gaps.reduce((a, b) => a + b, 0) + boxes.at(-1)! / 2 + 6;
  const spare = Math.max(0, width - natural) / Math.max(1, gaps.length);
  const at = [6 + boxes[0] / 2];
  for (const gap of gaps) at.push(at.at(-1)! + gap + spare);
  const w = Math.max(width, natural);
  const h = HEAD + 26 + messages.length * ROW + 6;
  const marks: Mark[] = at.map((x) => line(`M${x} ${HEAD + 6}V${h}`, 'edge', 1));
  messages.forEach((m, i) => {
    const y = HEAD + 26 + (i + 1) * ROW - 14;
    const [a, b] = [index.get(m.from)!, index.get(m.to)!];
    if (a === b) {
      marks.push(
        { t: 'rect', x: at[a] - 4, y: y - 26, w: 8, h: 34, fill: 'ink' },
        text(at[a] + 16, y - 4, m.label, 14),
      );
      return;
    }
    const forward = Math.sign(b - a);
    marks.push(
      ...route([{ x: at[a] + forward * 3, y }, { x: at[b] - forward * 3, y }], {
        dotted: m.reply,
        arrow: true,
        c: 'ink',
      }),
      text((at[a] + at[b]) / 2, y - 10, m.label, 14, { anchor: 'middle' }),
    );
  });
  actors.forEach((a, i) => {
    marks.push(
      ...plate(at[i] - boxes[i] / 2, 0, boxes[i], HEAD),
      text(at[i], 25.5, a.title, 15, { bold: true, anchor: 'middle' }),
    );
  });
  return { w: Math.ceil(w), h, marks };
}
