import { assert, assertEquals, assertThrows } from '@std/assert';
import { type Drawing, fit, type Mark, parse, toSteps, toSvg } from '../content/diagrams/mod.ts';
import { measure } from '../content/diagrams/text.ts';

const example = (name: string) =>
  Deno.readTextFile(new URL(`./examples/${name}.mmd`, import.meta.url)).then(parse);
const NAMES = ['invitation-job', 'choose', 'invite-member', 'job-states', 'auth-tables'];
const WIDTHS = [1128, 744, 358];

const texts = (d: Drawing) => d.marks.filter((m): m is Mark & { t: 'text' } => m.t === 'text');
const surfaces = (d: Drawing) =>
  d.marks.filter((m): m is Mark & { t: 'rect' } =>
    m.t === 'rect' && (m.fill === 'plate' || m.fill === 'well')
  );

Deno.test('a flowchart keeps its shapes, groups, labels and the strong node', async () => {
  const diagram = await example('invitation-job');
  assert(diagram.kind === 'flow');
  const shapes = Object.fromEntries(diagram.nodes.map((n) => [n.id, n.shape]));
  assertEquals(shapes, {
    web: 'step',
    api: 'step',
    queue: 'store',
    worker: 'step',
    mail: 'step',
    dead: 'store',
  });
  assertEquals(diagram.nodes.filter((n) => n.strong).map((n) => n.id), ['worker']);
  assertEquals(diagram.nodes.find((n) => n.id === 'worker')?.group, 'process');
  assertEquals(diagram.edges.at(-1), {
    from: 'worker',
    to: 'dead',
    label: 'after the last retry',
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
    diagram.edges.map((e) => [e.label, e.dotted, e.arrow]),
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

Deno.test('a drawing never exceeds the width it was made for', async () => {
  for (const name of NAMES) {
    for (const width of WIDTHS) {
      const drawing = await fit(await example(name), width);
      if (drawing) assert(drawing.w <= width, `${name} at ${width}: ${drawing.w}`);
    }
  }
});

Deno.test('every example has a drawing at 1128 and 744 pixels', async () => {
  for (const name of NAMES) {
    for (const width of [1128, 744]) {
      assert(await fit(await example(name), width), `${name} at ${width}`);
    }
  }
});

Deno.test('text is at least 12 pixels and stays inside the drawing', async () => {
  for (const name of NAMES) {
    const drawing = (await fit(await example(name), 1128))!;
    for (const t of texts(drawing)) {
      assert(t.size >= 12, `${name}: ${t.s}`);
      const width = measure(t.s, t.size, t.mono);
      const left = t.x - (t.anchor === 'end' ? width : t.anchor === 'middle' ? width / 2 : 0);
      assert(left >= -1 && left + width <= drawing.w + 1, `${name}: ${t.s}`);
      assert(t.y > 0 && t.y < drawing.h, `${name}: ${t.s}`);
    }
  }
});

Deno.test('surfaces do not overlap', async () => {
  for (const name of NAMES) {
    for (const width of [1128, 744]) {
      const boxes = surfaces((await fit(await example(name), width))!);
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
  assertEquals(steps.map((s) => s.title), [
    'Does the caller need the result?',
    'Contract operation',
    'Several steps, a timer or an undo?',
    'Saga',
    'What starts it?',
    'Job',
    'Trigger',
  ]);
  assertEquals(steps[0].next.map((n) => `${n.label} → ${n.to}`), [
    'Yes → Contract operation',
    'No → Several steps, a timer or an undo?',
  ]);
  const messages = toSteps(await example('invite-member'));
  assertEquals(messages.at(-1)?.title, '409 ALREADY_MEMBER');
  assertEquals(messages.at(-1)?.detail, ['members → Web app']);
});

Deno.test('colours are tokens and labels are escaped', async () => {
  const diagram = parse('flowchart LR\n  a["Map&lt;K, V&gt;"] --> b');
  const svg = toSvg((await fit(diagram, 744))!, 'Types & "values"');
  assert(svg.includes('Map&lt;K, V&gt;'));
  assert(svg.includes('aria-label="Types &amp; &quot;values&quot;"'));
  assert(!/#[0-9a-f]{3,6}/i.test(svg), 'a raw colour');
});

Deno.test('the diagrams of the current docs can all be drawn', async () => {
  const folder = new URL('../../../docs/site/_diagrams/', import.meta.url);
  let count = 0;
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.name.endsWith('.mmd')) continue;
    const diagram = parse(await Deno.readTextFile(new URL(entry.name, folder)));
    assert(await fit(diagram, 1128), entry.name);
    count++;
  }
  assert(count > 0);
});
