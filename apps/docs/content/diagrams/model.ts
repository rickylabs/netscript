import { layout } from './layout.ts';
import type { Column, Drawing, Mark, Model } from './types.ts';
import { line, plate, route, text } from './shapes.ts';
import { measure } from './text.ts';

const HEAD = 40;
const ROW = 26;

/** Where the types start: to the right of the longest column name. */
const columnX = (columns: Column[]): number =>
  16 + Math.max(0, ...columns.map((c) => measure(c.name, 13, true))) + 24;

/** Tables with their columns. The ends of a relation say how many rows it joins. */
export async function drawModel(model: Model, direction = 'RIGHT'): Promise<Drawing> {
  const widths = model.tables.map((t) =>
    Math.ceil(
      Math.max(
        measure(t.name, 15) + 40,
        columnX(t.columns) + Math.max(...t.columns.map((c) => measure(c.type, 13, true))) + 54,
      ) / 8,
    ) * 8
  );
  // The gap holds the text at both ends of a relation, and the bend of the line between them.
  const ends = model.links.map((l) => [measure(l.fromEnd, 13), measure(l.toEnd, 13)]);
  const bend = Math.max(...ends.map(([from]) => from)) + 18;
  const gap = direction === 'RIGHT' ? bend + Math.max(...ends.map(([, to]) => to)) + 30 : 72;
  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': '[top=2,left=6,bottom=8,right=2]',
      'elk.spacing.nodeNode': '36',
      'elk.layered.spacing.nodeNodeBetweenLayers': `${gap}`,
      'elk.layered.spacing.edgeNodeBetweenLayers': `${direction === 'RIGHT' ? bend : 30}`,
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    },
    children: model.tables.map((t, i) => ({
      id: t.name,
      width: widths[i],
      height: HEAD + t.columns.length * ROW + 10,
    })),
    edges: model.links.map((l, i) => ({ id: `e${i}`, sources: [l.from], targets: [l.to] })),
  };
  const placed = await layout(graph);
  const marks: Mark[] = [];
  placed.edges.forEach((edge, i) => {
    const points = edge.sections[0];
    const start = points[0];
    const end = points[points.length - 1];
    const across = direction === 'RIGHT';
    const stop = across ? { x: end.x - 6, y: end.y } : end;
    const begin = across ? start : { x: start.x, y: start.y + 6 };
    marks.push(...route([begin, ...points.slice(1, -1), stop], { c: 'muted' }));
    const { fromEnd, toEnd } = model.links[i];
    marks.push(
      text(begin.x + 8, begin.y + (across ? -7 : 16), fromEnd, 13, { c: 'muted' }),
      text(stop.x - (across ? 6 : -8), stop.y - 7, toEnd, 13, {
        c: 'muted',
        anchor: across ? 'end' : 'start',
      }),
    );
  });
  model.tables.forEach((t) => {
    const b = placed.boxes.get(t.name)!;
    marks.push(
      ...plate(b.x, b.y, b.width, b.height),
      text(b.x + 16, b.y + 26, t.name, 15, { bold: true }),
      line(`M${b.x + 1} ${b.y + HEAD}H${b.x + b.width - 1}`, 'line', 1),
    );
    t.columns.forEach((c, j) => {
      const y = b.y + HEAD + 5 + j * ROW + 17;
      marks.push(
        text(b.x + 16, y, c.name, 13, { mono: true }),
        text(b.x + columnX(t.columns), y, c.type, 13, { mono: true, c: 'muted' }),
        ...(c.key ? [text(b.x + b.width - 16, y, c.key, 12, { bold: true, anchor: 'end' })] : []),
      );
    });
  });
  return { w: Math.ceil(placed.width), h: Math.ceil(placed.height), marks };
}
