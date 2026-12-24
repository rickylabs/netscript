import { type Layout, layout } from './layout.ts';
import { strand } from './strand.ts';
import { measure } from './text.ts';
import type { Column, Direction, Drawing, Link, Mark, Model, Part } from './types.ts';

const HEAD = 42;
const ROW = 30;
const PAD = 18;

/** Where the types start in every table: to the right of the longest column name. */
const typeColumn = (tables: readonly { columns: Column[] }[]): number =>
  PAD + Math.max(0, ...tables.flatMap((t) => t.columns).map((c) => measure(c.name, 13, true))) + 22;

/** Tables with their columns. The ends of a relation say how many rows it joins. */
export async function drawModel(
  model: Model,
  direction: Direction = 'RIGHT',
  detail = true,
): Promise<Drawing> {
  const across = direction === 'RIGHT';
  const shown = model.tables.map((t) => ({ ...t, columns: detail ? t.columns : [] }));
  const types = typeColumn(shown);
  const widths = shown.map((t) =>
    Math.ceil(Math.max(
      measure(t.name, 15) + PAD * 2,
      t.columns.length
        ? types + Math.max(...t.columns.map((c) => measure(c.type, 13, true))) +
          (t.columns.some((c) => c.key) ? 58 : PAD)
        : 0,
    ))
  );
  // Tables that are about as wide as each other are equally wide.
  const widest = Math.max(...widths);
  widths.forEach((w, i) => {
    if (w > widest * .8) widths[i] = widest;
  });
  const portsOf = (l: Link): [string, string] => [`${l.from}/out`, `${l.to}/in`];
  // A relation joins the row of a key with the row that repeats it.
  const rowAt = (name: string, end: 'out' | 'in'): number => {
    const { columns } = shown.find((t) => t.name === name)!;
    const row = columns.findIndex((c) => c.key === (end === 'out' ? 'PK' : 'FK'));
    return row < 0 ? HEAD / 2 : HEAD + (row + .5) * ROW;
  };
  // The gap holds the text at both ends of a relation, and the bend of the line between them.
  const ends = model.links.map((l) => [measure(l.fromEnd, 13), measure(l.toEnd, 13)]);
  const bend = Math.max(0, ...ends.map(([from]) => from)) + 24;
  // What the relation says stands under its last part.
  const says = Math.max(0, ...model.links.map((l) => detail ? measure(l.label, 13.5) + 24 : 0));
  const gap = across ? bend + Math.max(says, ...ends.map(([, to]) => to + 36)) : 76;
  const height = (t: { columns: Column[] }): number => HEAD + t.columns.length * ROW;
  const star = across ? undefined : starOf(model);
  const placed = star
    ? below(model, star, shown.map(height), Math.max(...widths), rowAt)
    : await layout({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.padding': '[top=1,left=1,bottom=1,right=1]',
        'elk.spacing.nodeNode': '28',
        'elk.layered.spacing.nodeNodeBetweenLayers': `${gap}`,
        'elk.layered.spacing.edgeNodeBetweenLayers': `${across ? bend : 34}`,
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      },
      children: shown.map((t, i) => ({
        id: t.name,
        width: widths[i],
        height: height(t),
        ports: (['out', 'in'] as const).filter((end) =>
          model.links.some((l) => (end === 'out' ? l.from : l.to) === t.name)
        ).map((end) => ({
          id: `${t.name}/${end}`,
          width: 0,
          height: 0,
          ...(across ? { x: end === 'out' ? widths[i] : 0, y: rowAt(t.name, end) } : {}),
        })),
        ...(across ? { layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } } : {}),
      })),
      edges: model.links.map((l, i) => ({
        id: `e${i}`,
        sources: [portsOf(l)[0]],
        targets: [portsOf(l)[1]],
      })),
    });
  const links = placed.edges.map((edge, i): Part => {
    const points = edge.sections[0];
    const [start, end] = [points[0], points.at(-1)!];
    const { from, to, fromEnd, toEnd, label } = model.links[i];
    return {
      kind: 'link',
      id: `${i}`,
      from,
      to,
      marks: [
        ...strand(points),
        ...(model.links.findIndex((l) => l.from === from && l.fromEnd === fromEnd) === i
          ? [{
            t: 'text' as const,
            x: start.x + (star ? -8 : 10),
            y: start.y + (across || star ? -8 : 24),
            s: fromEnd,
            c: 'label',
            ...(star ? { anchor: 'end' as const } : {}),
          }]
          : []),
        {
          t: 'text',
          x: star ? end.x - 8 : end.x - (across ? 10 : -10),
          y: end.y - (across || star ? 8 : 10),
          s: toEnd,
          c: 'label',
          ...(across || star ? { anchor: 'end' as const } : {}),
        },
        ...(detail && label && (across || star)
          ? [{
            t: 'text' as const,
            // On a phone the words stand over the table that the relation reaches.
            x: star ? INDENT : end.x - 12,
            y: star ? placed.boxes.get(to)!.y - 12 : end.y + 21,
            s: label,
            c: 'label',
            ...(star ? {} : { anchor: 'end' as const }),
          }]
          : []),
      ],
    };
  });
  const tables = shown.map((t): Part => {
    const b = placed.boxes.get(t.name)!;
    const marks: Mark[] = [
      { t: 'rect', x: b.x + .5, y: b.y + .5, w: b.width - 1, h: b.height - 1, c: 'body part' },
      { t: 'text', x: b.x + PAD, y: b.y + 27, s: t.name, c: 'title part' },
    ];
    t.columns.forEach((c, j) => {
      const y = b.y + HEAD + j * ROW + ROW / 2 + 4.6;
      marks.push(
        { t: 'path', c: 'rule', d: `M${b.x + 1} ${b.y + HEAD + j * ROW}H${b.x + b.width - 1}` },
        { t: 'text', x: b.x + PAD, y, s: c.name, code: true, c: 'field' },
        { t: 'text', x: b.x + types, y, s: c.type, code: true, c: 'type' },
        ...(c.key
          ? [{ t: 'text', x: b.x + b.width - PAD, y, s: c.key, c: 'key', anchor: 'end' } as const]
          : []),
      );
    });
    return { kind: 'node', id: t.name, marks };
  });
  return { w: Math.ceil(placed.width), h: Math.ceil(placed.height), parts: [...links, ...tables] };
}

/** The one table that every relation starts from. */
function starOf(model: Model): string | undefined {
  const from = new Set(model.links.map((link) => link.from));
  const to = new Set(model.links.map((link) => link.to));
  const [root] = from;
  const all = from.size === 1 && !to.has(root) && to.size === model.tables.length - 1;
  return all && model.links.length === to.size ? root : undefined;
}

/** The room beside the tables for the line and the words at its ends. */
const INDENT = 58;

/** Between two tables, with the words of a relation. */
const BELOW = 48;

/** The tables below each other. The relations run down beside them. */
function below(
  model: Model,
  root: string,
  heights: number[],
  width: number,
  rowAt: (name: string, end: 'out' | 'in') => number,
): Layout {
  const boxes: Layout['boxes'] = new Map();
  let y = 1;
  for (
    const { name } of [
      model.tables.find((t) => t.name === root)!,
      ...model.tables.filter((t) => t.name !== root),
    ]
  ) {
    const height = heights[model.tables.findIndex((t) => t.name === name)];
    boxes.set(name, { id: name, x: INDENT, y, width, height });
    y += height + BELOW;
  }
  const start = { x: INDENT, y: boxes.get(root)!.y + rowAt(root, 'out') };
  return {
    width: INDENT + width + 1,
    height: y - BELOW + 1,
    boxes,
    edges: model.links.map((link) => {
      const end = { x: INDENT, y: boxes.get(link.to)!.y + rowAt(link.to, 'in') };
      return { sections: [[start, { x: 4, y: start.y }, { x: 4, y: end.y }, end]], labels: [] };
    }),
  };
}
