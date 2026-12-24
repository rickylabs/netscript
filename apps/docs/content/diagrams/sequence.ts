import { GAP, strand } from './strand.ts';
import { lineWidth, SIZES, wrap } from './text.ts';
import type { Drawing, Line, Mark, Part, Sequence } from './types.ts';

const ROW = 54;
const WORK = 4;
/** The line of time grows into the part that works, and thins out again, over this length. */
const SWELL = 22;
const swell = (x: number, from: number, to: number): string => {
  const half = SWELL * .55;
  const side = (s: number, a: number, b: number, k: number): string =>
    `C${x + s * .75} ${a + k * half} ${x + s * WORK} ${a + k * half * .7} ${x + s * WORK} ${
      a + k * SWELL
    }V${b - k * SWELL}` +
    `C${x + s * WORK} ${b - k * half * .7} ${x + s * .75} ${b - k * half} ${x} ${b}`;
  return `M${x} ${from}${side(1, from, to, 1)}${side(-1, to, from, -1)}Z`;
};
/** How far a message to oneself goes out, and how far down it comes back. */
const LOOP = { out: 21, down: 22 };

/** Participants in a row, one lane of time below each, messages from top to bottom. */
export function drawSequence(
  source: Sequence,
  width: number = Infinity,
  detail: boolean = true,
): Drawing {
  const sequence = detail
    ? source
    : { ...source, actors: source.actors.map((a) => ({ ...a, detail: [] })) };
  const loose = place(sequence, width, false);
  return loose.w <= width ? loose : place(sequence, width, true);
}

/** `tight` uses less room beside the words and breaks a long message into two lines. */
function place(sequence: Sequence, width: number, tight: boolean): Drawing {
  const { actors, messages } = sequence;
  const beside = tight ? 21 : 32;
  const words = messages.map((m): Line[] => {
    const long = lineWidth(m.label, SIZES.label);
    const call = m.label.text.indexOf('(');
    if (tight && m.label.code && call > 0 && !m.label.text.includes(' ')) {
      return [m.label.text.slice(0, call), m.label.text.slice(call)].map((text) => ({
        text,
        code: true,
      }));
    }
    if (!tight || long < 150 || !m.label.text.includes(' ')) return [m.label];
    const cut = m.label.text.indexOf(' ');
    if (!m.label.code) return wrap(m.label, SIZES.label, long * .6);
    return [m.label.text.slice(0, cut), m.label.text.slice(cut + 1)].map((text) => ({
      text,
      code: true,
    }));
  });
  const wide = messages.map((_, i) =>
    Math.max(...words[i].map((line) => lineWidth(line, SIZES.label)))
  );
  const tall = actors.some((a) => a.detail.length);
  const head = tall ? 62 : 44;
  const boxes = actors.map((a) =>
    Math.ceil(Math.max(
      a.shape === 'outside' ? 0 : 84,
      lineWidth(a.title, SIZES.title) + (a.shape === 'outside' ? 4 : tight ? 34 : 40),
      ...a.detail.map((line) =>
        lineWidth(line, SIZES.detail) + (a.shape === 'outside' ? 2 : tight ? 20 : 34)
      ),
    ))
  );
  const index = new Map(actors.map((a, i) => [a.id, i]));
  const span = (m: Sequence['messages'][number]): [number, number] => {
    const [a, b] = [index.get(m.from)!, index.get(m.to)!];
    return a < b ? [a, b] : [b, a];
  };
  // Each gap is as wide as the longest message that crosses only that gap.
  const gaps = actors.slice(1).map((_, i) =>
    Math.max(
      (boxes[i] + boxes[i + 1]) / 2 + (tight ? 10 : 16),
      ...messages.map((m, j) => {
        const [a, b] = span(m);
        if (a === b) return a === i ? wide[j] + WORK + LOOP.out + (tight ? 12 : 30) : 0;
        return a === i && b === i + 1 ? wide[j] + beside : 0;
      }),
    )
  );
  const own = messages.filter((m) => m.from === m.to && index.get(m.from) === actors.length - 1);
  const tail = Math.max(
    boxes.at(-1)! / 2,
    ...own.map((m) => wide[messages.indexOf(m)] + WORK + LOOP.out + 10),
  );
  const natural = boxes[0] / 2 + gaps.reduce((a, b) => a + b, 0) + tail + 2;
  const spare = Math.min(40, Math.max(0, width - natural) / Math.max(1, gaps.length));
  const at = [1 + boxes[0] / 2];
  for (const gap of gaps) at.push(at.at(-1)! + gap + spare);
  const top = head + 30 + (words[0].length - 1) * 16;
  const y = (i: number): number => top + i * ROW + 26;
  const h = y(messages.length - 1) + 34;

  // A participant works from the message it gets to the answer it gives.
  const work = actors.map((): [from: number, to: number][] => []);
  messages.forEach((m, i) => {
    const [a, b] = [index.get(m.from)!, index.get(m.to)!];
    if (a === b) {
      const open = work[a].at(-1);
      if (open && open[1] >= y(i) - 1) return;
      work[a].push([y(i) - 14, y(i) + 14]);
      return;
    }
    if (m.reply) return;
    const answer = messages.findIndex((r, j) => j > i && r.from === m.to && r.reply);
    const later = messages.findLastIndex((r, j) => j > i && r.from === m.to);
    const until = answer >= 0 ? y(answer) : later >= 0 ? y(later) : y(i) + 14;
    const open = work[b].at(-1);
    if (open && open[1] >= y(i)) open[1] = Math.max(open[1], until);
    else work[b].push([y(i), until]);
  });

  const lanes = actors.map((a, i): Part => {
    const x = at[i];
    const marks: Mark[] = [{ t: 'path', c: 'lane', d: `M${x} ${head}V${h}` }];
    for (const [from, to] of work[i]) {
      marks.push({ t: 'path', d: swell(x, from - SWELL, to + SWELL), c: `work ${a.shape}` });
    }
    return { kind: 'lane', id: a.id, marks };
  });
  const working = (lane: number, at: number): number =>
    work[lane].some(([from, to]) => at >= from - 9 && at <= to + 9) ? WORK : 1;
  const links = messages.map((m, i): Part => {
    const [a, b] = [index.get(m.from)!, index.get(m.to)!];
    const marks: Mark[] = [];
    if (a === b) {
      const x = at[a] + WORK;
      const [from, to] = [y(i) - LOOP.down / 2, y(i) + LOOP.down / 2];
      marks.push(
        ...strand([
          { x, y: from },
          { x: x + LOOP.out, y: from },
          { x: x + LOOP.out, y: to },
          { x: x + GAP - 1, y: to },
        ], { arrow: true, root: 4, inside: 2 }),
      );
      marks.push(...words[i].map((line, j): Mark => ({
        t: 'text',
        x: x + LOOP.out + (tight ? 6 : 9),
        y: y(i) + 4.6 + (j - (words[i].length - 1) / 2) * 16,
        s: line.text,
        code: line.code,
        c: 'label',
      })));
    } else {
      const forward = Math.sign(b - a);
      const start = at[a] + forward * working(a, y(i));
      const end = at[b] - forward * (working(b, y(i)) + GAP - 1);
      marks.push(
        ...strand([{ x: start, y: y(i) }, { x: end, y: y(i) }], {
          arrow: true,
          dotted: m.reply,
          root: working(a, y(i)) > 1 ? 7 : 4,
          inside: working(a, y(i)) > 1 ? 2 : 0,
        }),
        ...words[i].map((line, j): Mark => ({
          t: 'text',
          x: (at[a] + at[b]) / 2,
          y: y(i) - 11 - (words[i].length - 1 - j) * 16,
          s: line.text,
          code: line.code,
          c: 'label',
          anchor: 'middle',
        })),
      );
    }
    return { kind: 'link', id: `${i}`, from: m.from, to: m.to, dotted: m.reply, marks };
  });
  const heads = actors.map((a, i): Part => {
    const line = a.detail.length ? 24 : head / 2 + 5.2;
    const inset = a.shape === 'part' ? .5 : 0;
    return {
      kind: 'node',
      id: a.id,
      marks: [
        ...(a.shape === 'outside' ? [] : [{
          t: 'rect' as const,
          x: at[i] - boxes[i] / 2 + inset,
          y: inset,
          w: boxes[i] - inset * 2,
          h: head - inset * 2,
          r: a.shape === 'part' ? 0 : Math.min(24, head / 2),
          c: `body ${a.shape}`,
        }]),
        {
          t: 'text',
          x: at[i],
          y: line + (a.detail.length ? 2 : 0),
          s: a.title.text,
          code: a.title.code,
          c: `title ${a.shape}`,
          anchor: 'middle',
        },
        ...a.detail.slice(0, 1).map((d): Mark => ({
          t: 'text',
          x: at[i],
          y: 46,
          s: d.text,
          code: d.code,
          c: `detail ${a.shape}`,
          anchor: 'middle',
        })),
      ],
    };
  });
  return { w: Math.ceil(at.at(-1)! + tail + 1), h, parts: [...lanes, ...links, ...heads] };
}
