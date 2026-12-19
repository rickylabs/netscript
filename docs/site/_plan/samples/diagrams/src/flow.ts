import type { ElkNode } from 'elkjs/types';
import { layout, type Placed } from './layout.ts';
import type { Drawing, Flow, FlowNode, Mark } from './types.ts';
import { choice, plate, route, text, well } from './shapes.ts';
import { measure } from './text.ts';

const TITLE = 15;
const DETAIL = 13;
/** Space a side of a plate takes outside its box. */
const SIDE = 6;

type Point = { x: number; y: number };

const lines = (node: FlowNode) => ({
  title: wrap(node.title, TITLE),
  detail: node.detail.flatMap((line) => wrap(line, DETAIL)),
});

function size(node: FlowNode): { width: number; height: number } {
  if (node.shape === 'start' || node.shape === 'end') return { width: 14, height: 14 };
  const { title, detail } = lines(node);
  const height = title.length * 22 + detail.length * 18 + (detail.length ? 24 : 22);
  const words = Math.max(
    ...title.map((line) => measure(line, TITLE)),
    ...detail.map((line) => measure(line, DETAIL)),
  );
  const ends = node.shape === 'choice' ? height - 12 : 0;
  return { width: Math.max(96, Math.ceil((words + 34 + ends) / 8) * 8), height };
}

/**
 * Smallest size of a group. Arrows enter a vertical group in the middle, so its title needs half
 * the width for itself. ELK reads the pair as (height, width) when the direction is down.
 */
function minimum(title: string, direction: Flow['direction']): string {
  const width = Math.ceil(measure(title, DETAIL));
  return direction === 'DOWN' ? `(0,${width * 2 + 64})` : `(${width + 44},0)`;
}

/** Break a text that is wider than a comfortable box. */
function wrap(text: string, size: number, width = 260): string[] {
  const lines = [''];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (lines.at(-1) && measure(longer, size) > width) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines;
}

function drawNode(node: FlowNode, b: Placed): Mark[] {
  const { x, y, width: w, height: h } = b;
  if (node.shape === 'start') return [{ t: 'rect', x, y, w, h, fill: 'ink' }];
  if (node.shape === 'end') {
    return [
      { t: 'rect', x: x + 0.75, y: y + 0.75, w: w - 1.5, h: h - 1.5, stroke: 'ink' },
      { t: 'rect', x: x + 4, y: y + 4, w: w - 8, h: h - 8, fill: 'ink' },
    ];
  }
  const frame = node.shape === 'store'
    ? well(x, y, w, h)
    : node.shape === 'choice'
    ? choice(x, y, w, h)
    : plate(x, y, w, h, node.strong);
  const middle = x + w / 2;
  const { title, detail } = lines(node);
  const top = y + (h - title.length * 22 - detail.length * 18) / 2;
  const below = top + title.length * 22;
  return [
    ...frame,
    ...title.map((line, i) =>
      text(middle, top + i * 22 + 16, line, TITLE, { bold: true, anchor: 'middle' })
    ),
    ...detail.map((line, i) =>
      text(middle, below + i * 18 + 13, line, DETAIL, { c: 'muted', anchor: 'middle' })
    ),
  ];
}

/** Place a flowchart or a state diagram and return what to draw. */
export async function drawFlow(
  flow: Flow,
  direction: Flow['direction'] = flow.direction,
): Promise<Drawing> {
  const inside = (parent?: string): ElkNode[] => [
    ...flow.groups.filter((g) => g.parent === parent).map((g) => ({
      id: g.id,
      children: inside(g.id),
      layoutOptions: {
        'elk.padding': '[top=46,left=24,bottom=24,right=20]',
        'elk.nodeSize.constraints': 'MINIMUM_SIZE',
        'elk.nodeSize.minimum': minimum(g.title, direction),
      },
    })),
    ...flow.nodes.filter((node) => node.group === parent).map((node) => ({
      id: node.id,
      ...size(node),
    })),
  ];
  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.json.shapeCoords': 'ROOT',
      'elk.json.edgeCoords': 'ROOT',
      'elk.padding': `[top=2,left=${SIDE},bottom=${SIDE},right=2]`,
      'elk.spacing.nodeNode': '28',
      'elk.spacing.edgeNode': '20',
      'elk.spacing.edgeEdge': '14',
      'elk.spacing.edgeLabel': '4',
      // A label sits in a layer of its own, so the gap counts twice on an edge with a label.
      'elk.layered.spacing.nodeNodeBetweenLayers': flow.edges.some((e) => e.label) ? '32' : '52',
      'elk.layered.spacing.edgeNodeBetweenLayers': '20',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.mergeEdges': 'false',
    },
    children: inside(undefined),
    edges: flow.edges.map((edge, i) => ({
      id: `e${i}`,
      sources: [edge.from],
      targets: [edge.to],
      labels: edge.label
        ? [{
          text: edge.label,
          width: Math.ceil(measure(edge.label, DETAIL)) + 10,
          height: 20,
          layoutOptions: { 'elk.edgeLabels.inline': 'true' },
        }]
        : [],
    })),
  };
  const placed = await layout(graph);
  const { boxes } = placed;

  const paths: Point[][] = [];
  const crossed = (x: number, y: number, w: number, h: number) =>
    paths.some((points) =>
      points.slice(1).some((b, i) => {
        const a = points[i];
        return Math.max(a.x, b.x) > x && Math.min(a.x, b.x) < x + w &&
          Math.max(a.y, b.y) > y && Math.min(a.y, b.y) < y + h;
      })
    );
  const raised = (id: string) => {
    const node = flow.nodes.find((candidate) => candidate.id === id);
    return node?.shape === 'step';
  };
  const edges: Mark[] = [];
  const labels: Mark[] = [];
  placed.edges.forEach((placedEdge, i) => {
    const edge = flow.edges[i];
    for (const points of placedEdge.sections) {
      // Keep clear of the sides that a plate shows on its left and below it.
      const clear = (at: Point, id: string, gap: number) => {
        const b = boxes.get(id)!;
        const side = raised(id) ? SIDE : 0;
        if (Math.abs(at.x - b.x) < 1) return { x: b.x - side - gap, y: at.y };
        if (Math.abs(at.x - b.x - b.width) < 1) return { x: at.x + gap, y: at.y };
        if (Math.abs(at.y - b.y) < 1) return { x: at.x, y: b.y - gap };
        return { x: at.x, y: b.y + b.height + side + gap };
      };
      const ends = [
        clear(points[0], edge.from, 0),
        clear(points.at(-1)!, edge.to, edge.arrow ? 2 : 0),
      ];
      const path = [ends[0], ...points.slice(1, -1), ends[1]];
      paths.push(path);
      edges.push(...route(path, edge));
    }
    for (const label of placedEdge.labels) {
      labels.push(
        { t: 'rect', x: label.x, y: label.y, w: label.width, h: label.height, fill: 'canvas' },
        text(label.x + label.width / 2, label.y + 14.5, edge.label, DETAIL, {
          c: 'muted',
          anchor: 'middle',
        }),
      );
    }
  });
  const groups: Mark[] = flow.groups.flatMap((g) => {
    const b = boxes.get(g.id)!;
    // The title starts in the left corner. It moves right until no arrow runs through it.
    const width = measure(g.title, DETAIL);
    let x = b.x + 16;
    while (crossed(x - 6, b.y + 10, width + 12, 22) && x + width + 16 < b.x + b.width) x += 4;
    return [
      { t: 'rect', x: b.x + 0.5, y: b.y + 0.5, w: b.width - 1, h: b.height - 1, stroke: 'edge' },
      text(x, b.y + 25, g.title, DETAIL, { bold: true, c: 'muted' }),
    ];
  });
  const nodes = flow.nodes.flatMap((node) => drawNode(node, boxes.get(node.id)!));
  return {
    w: Math.ceil(placed.width),
    h: Math.ceil(placed.height),
    marks: [...groups, ...edges, ...labels, ...nodes],
  };
}
