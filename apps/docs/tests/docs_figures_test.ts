/** The figures of the documentation say what their Mermaid sources say, at every width. */
import { assert, assertEquals } from '@std/assert';
import {
  type Diagram,
  type Drawing,
  fit,
  parse,
  takingPart,
  toSteps,
} from '../content/diagrams/mod.ts';
import { STEPS } from '../content/diagrams/view/figure.ts';
import { findDrift } from '../../../docs/site/_diagrams/render.ts';

const SOURCES = new URL('../../../docs/site/_diagrams/', import.meta.url);

const squeeze = (text: string): string => text.replace(/\s+/g, '');
const drawnText = ({ parts }: Drawing): string =>
  squeeze(parts.flatMap((p) => p.marks.flatMap((m) => m.t === 'text' ? [m.s] : [])).join(' '));
const listText = (diagram: Diagram): string =>
  squeeze(
    [
      ...takingPart(diagram).flatMap((a) => [a.title, ...a.detail]),
      ...toSteps(diagram).flatMap((s) => [
        s.title,
        ...s.detail,
        ...(s.group ? [s.group] : []),
        ...[...s.next, ...s.groupNext].flatMap((n) => [n.to, n.label]),
      ]),
    ].map((line) => line.text).join(' '),
  );

/** Every word that the source gives a reader. */
function wordsOf(diagram: Diagram): string[] {
  if (diagram.kind === 'model') {
    return [
      ...diagram.tables.flatMap((t) => [
        t.name,
        ...t.columns.flatMap((c) => [c.name, c.type, c.key]),
      ]),
      ...diagram.links.map((l) => l.label),
    ];
  }
  const lines = diagram.kind === 'sequence'
    ? [
      ...diagram.actors.flatMap((a) => [a.title, ...a.detail]),
      ...diagram.messages.map((m) => m.label),
    ]
    : [
      ...diagram.nodes.flatMap((n) => [n.title, ...n.detail]),
      ...diagram.groups.map((g) => g.title),
      ...diagram.edges.map((e) => e.label),
    ];
  return lines.map((line) => line.text);
}

const arrowsOf = (diagram: Diagram): string[] =>
  (diagram.kind === 'flow'
    ? diagram.edges
    : diagram.kind === 'sequence'
    ? diagram.messages
    : diagram.links).map((e) => `${e.from} > ${e.to}`).sort();
const drawnArrows = ({ parts }: Drawing): string[] =>
  parts.filter((p) => p.kind === 'link').map((p) => `${p.from} > ${p.to}`).sort();

/** A long name can continue on the next line, so its pieces count as well. */
const holds = (text: string, word: string): boolean =>
  text.includes(squeeze(word)) ||
  squeeze(word).match(/.{1,6}/g)!.every((piece) => text.includes(piece));

for await (const { name } of Deno.readDir(SOURCES)) {
  if (!name.endsWith('.mmd')) continue;
  Deno.test(`${name}: the drawings and the list say the same as the source`, async () => {
    const source = await Deno.readTextFile(new URL(name, SOURCES));
    const diagram = parse(source);
    const body = source.split('\n').filter((line) => !/^\s*(?:acc|%%)/i.test(line)).join('\n');
    const arrows = arrowsOf(diagram);
    assertEquals(arrows.length, body.match(/-->>|->>|\.->|-->|\|\|--/g)?.length);
    for (const width of [712, 358]) {
      const { drawing, fits } = await fit(diagram, width);
      assert(fits || width === 358, 'fits the column of an article');
      assertEquals(drawnArrows(drawing), arrows, `arrows at ${width}`);
      const text = drawnText(drawing);
      for (const word of wordsOf(diagram)) assert(holds(text, word), `"${word}" at ${width}`);
    }
    const list = listText(diagram);
    for (const word of wordsOf(diagram)) {
      assert(list.includes(squeeze(word)), `"${word}" in the list`);
    }
    if (diagram.kind !== 'flow') return;
    // A dotted arrow says what it means, in its own words or in the legend.
    for (const { from, to, dotted, label } of diagram.edges) {
      assert(!dotted || label.text || diagram.meaning.dotted, `the meaning of ${from} > ${to}`);
    }
    const start = diagram.nodes.find((n) => n.shape === 'start')?.id;
    const listed = toSteps(diagram).flatMap((s) => [...s.next, ...s.groupNext]).length;
    assertEquals(
      listed,
      diagram.edges.filter((e) => e.from !== start).length,
      'arrows of the list',
    );
  });
}

Deno.test('the committed figures are what the sources give', async () => {
  assertEquals(await findDrift(), []);
});

Deno.test('a column of any width shows one drawing or the list', async () => {
  const css = await Deno.readTextFile(new URL('../styles/figures.css', SOURCES));
  const widths = [
    ...css.matchAll(/@container figure \(min-width: (\d+)px\) \{\s*\.ns-diagram \.from-(\d+) \{/g),
  ];
  assertEquals(widths.map((m) => Number(m[1])), STEPS, 'in ascending order');
  assertEquals(widths.map((m) => m[1]), widths.map((m) => m[2]));
});

Deno.test('no published page draws a figure with characters', async () => {
  const site = new URL('../../../docs/site/', import.meta.url);
  const drawn: string[] = [];
  const read = async (folder: URL): Promise<void> => {
    for await (const { name, isDirectory } of Deno.readDir(folder)) {
      if (name.startsWith('_') || name === 'node_modules') continue;
      if (isDirectory) await read(new URL(`${name}/`, folder));
      else if (name.endsWith('.md')) {
        const lines = (await Deno.readTextFile(new URL(name, folder))).split('\n');
        lines.forEach((line, i) => {
          if (/[┌┐╔╗▶◀▼▲]/u.test(line)) drawn.push(`${name}:${i + 1}`);
        });
      }
    }
  };
  await read(site);
  assertEquals(drawn, [], 'Draw it in docs/site/_diagrams and place it with comp.diagram.');
});
