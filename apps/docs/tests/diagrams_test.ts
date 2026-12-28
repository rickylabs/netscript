import { assert, assertEquals, assertThrows } from '@std/assert';
import { type Drawing, fit, type Mark, parse, toSteps } from '../content/diagrams/mod.ts';
import { figureHtml } from '../content/diagrams/view/figure.ts';

const example = (name: string) =>
  Deno.readTextFile(new URL(`./examples/${name}.mmd`, import.meta.url)).then(parse);
const NAMES = ['invitation-job', 'choose', 'invite-member', 'job-states', 'auth-tables'];
const WIDTHS = [1100, 712, 358];

/** The marks of a drawing at their place in it. */
const marks = (d: Drawing): Mark[] =>
  d.parts.flatMap(({ marks, at }) =>
    marks.map((m) => !at || m.t === 'path' ? m : { ...m, x: m.x + at.x, y: m.y + at.y })
  );
const texts = (d: Drawing) => marks(d).filter((m): m is Mark & { t: 'text' } => m.t === 'text');
/** The outline of each part. */
const surfaces = (d: Drawing) =>
  d.parts.filter((part) => part.kind === 'node').flatMap((part) => {
    const [box] = marks({ ...d, parts: [part] }).filter((m): m is Mark & { t: 'rect' } =>
      m.t === 'rect'
    );
    return box ? [box] : [];
  });

Deno.test('a flowchart keeps its shapes, groups, labels and the strong node', async () => {
  const diagram = await example('invitation-job');
  assert(diagram.kind === 'flow');
  const shapes = Object.fromEntries(diagram.nodes.map((n) => [n.id, n.shape]));
  assertEquals(shapes, {
    web: 'part',
    api: 'part',
    queue: 'store',
    worker: 'part',
    mail: 'part',
    dead: 'store',
  });
  assertEquals(diagram.nodes.filter((n) => n.strong).map((n) => n.id), ['worker']);
  assertEquals(diagram.nodes.find((n) => n.id === 'worker')?.group, 'process');
  assertEquals(diagram.edges.at(-1), {
    from: 'worker',
    to: 'dead',
    label: { text: 'after the last retry', code: false },
    dotted: true,
    arrow: true,
  });
});

Deno.test('every way to write an arrow is read', () => {
  const diagram = parse(`flowchart LR
    a --> b -->|one| c -.-> d -. two .-> e -- three --> f
    f -.four.- g
    g --- h -.->|five| a`);
  assert(diagram.kind === 'flow');
  assertEquals(
    diagram.edges.map((e) => [e.label.text, e.dotted, e.arrow]),
    [
      ['', false, true],
      ['one', false, true],
      ['', true, true],
      ['two', true, true],
      ['three', false, true],
      ['four', true, false],
      ['', false, false],
      ['five', true, true],
    ],
  );
});

Deno.test('an error names the line that could not be read', () => {
  assertThrows(() => parse('gantt'), SyntaxError, 'Unsupported diagram type "gantt"');
  assertThrows(() => parse('flowchart LR\n  a ==> b'), SyntaxError, 'Expected an arrow at "==> b"');
});

Deno.test('a drawing that fits stays inside its width, and its text inside the drawing', async () => {
  for (const name of NAMES) {
    for (const width of WIDTHS) {
      const { drawing, fits } = await fit(await example(name), width);
      assert(!fits || drawing.w <= width, `${name} at ${width}: ${drawing.w}`);
      assert(fits || width === 358, `${name} at ${width}`);
      for (const t of texts(drawing)) {
        assert(t.x >= 0 && t.x <= drawing.w && t.y > 0 && t.y < drawing.h, `${name}: ${t.s}`);
      }
    }
  }
});

Deno.test('parts do not overlap', async () => {
  for (const name of NAMES) {
    for (const width of WIDTHS) {
      const boxes = surfaces((await fit(await example(name), width)).drawing);
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) {
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y ||
            b.y + b.h <= a.y;
          assert(apart, `${name} at ${width}`);
        }
      }
    }
  }
});

Deno.test('the list holds every step and where it leads', async () => {
  const steps = toSteps(await example('choose'));
  assertEquals(steps.map((s) => s.title.text), [
    'Does the caller need the result?',
    'Contract operation',
    'Several steps, a timer or an undo?',
    'Saga',
    'What starts it?',
    'Job',
    'Trigger',
  ]);
  assertEquals(steps[0].next.map((n) => `${n.label.text} → ${n.to.text}`), [
    'Yes → Contract operation',
    'No → Several steps, a timer or an undo?',
  ]);
  const messages = toSteps(await example('invite-member'));
  assertEquals(messages.at(-1)?.title.text, '409 ALREADY_MEMBER');
});

Deno.test('a drawing has no raw colour and escapes its words', async () => {
  const html = await figureHtml(
    parse('flowchart LR\n  accTitle: Types\n  a["Map&lt;K, V&gt;"] --> b'),
  );
  assert(html.includes('Map&lt;K, V&gt;'));
  assert(!/#[0-9a-f]{3,6}|style=/i.test(html), 'a raw colour');
});
