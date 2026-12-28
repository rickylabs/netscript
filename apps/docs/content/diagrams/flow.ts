import type { ElkNode, ElkPort } from 'elkjs/types';
import { layout, type Placed } from './layout.ts';
import { placeStack, stackOf, stackRoom } from './stack.ts';
import { type Area, skin } from './skin.ts';
import { GAP, type Point, straighten, strand } from './strand.ts';
import { lineWidth, SIZES, wrap } from './text.ts';
import type { Direction, Drawing, Flow, FlowEdge, FlowNode, Line, Mark, Part } from './types.ts';

export interface FlowOptions {
  direction?: Direction;
  /** Without details the drawing keeps the names, the groups and the arrows. */
  detail?: boolean;
  /** The room for a drawing that goes down. Loose parts of a group fill their row up to it. */
  width?: number;
  /** The part of `width` that a row inside a group may fill. */
  room?: number;
  placement?: string;
  /** Dotted arrows leave at the left of the solid ones, not at the right. */
  mirror?: boolean;
  /** The groups that get a corner for their name, because arrows come in where it would stand. */
  corners?: ReadonlyMap<string, Corner>;
}

/** The side of the corner, and the room that it takes. */
interface Corner {
  side: 'left' | 'right';
  room: number;
  name: Line[];
}

const TITLE_LINE = 20;
const DETAIL_LINE = 18;
/** A round body does not get rounder than this, so tall bodies keep their words inside. */
const ROUND = 24;
const GROUP_ROUND = 30;
const GROUP_HEAD = 46;
/** The room around the parts of a group and between them. A phone has less of both. */
interface Tight {
  pad: number;
  gap: number;
}
const WIDE: Tight = { pad: 22, gap: 12 };
const NARROW: Tight = { pad: 16, gap: 8 };
const SIGNAL = 5;
/** On a phone the words beside an arrow stand on several short lines. */
const BESIDE_ARROW = 112;
const LABEL_LINE = 18;
/** From the name of a group in a corner to the next arrow. */
const BESIDE_NAME = 36;

interface Label {
  title: Line[];
  detail: Line[];
  width: number;
  height: number;
}

const titleWidth = (title: readonly Line[]): number =>
  Math.max(...title.map((line) => lineWidth(line, SIZES.title)));

function label(node: FlowNode, detail: boolean, narrow: boolean): Label {
  const room = narrow ? 170 : 210;
  const title = wrap(node.title, SIZES.title, room);
  const more = detail ? node.detail.flatMap((line) => wrap(line, SIZES.detail, room + 20)) : [];
  const width = Math.max(
    ...title.map((line) => lineWidth(line, SIZES.title)),
    ...more.map((line) => lineWidth(line, SIZES.detail)),
  );
  return {
    title,
    detail: more,
    width: Math.max(width, node.strong ? titleWidth(title) + (SIGNAL * 2 + 9) * 2 : 0),
    height: title.length * TITLE_LINE + more.length * DETAIL_LINE + (more.length ? 2 : 0),
  };
}

const isPoint = (node: FlowNode): boolean => node.shape === 'start' || node.shape === 'end';

function size(node: FlowNode, l: Label, narrow: boolean): { width: number; height: number } {
  if (isPoint(node)) return { width: 18, height: 18 };
  const tall = l.title.length + l.detail.length > 1;
  if (node.shape === 'outside') return { width: Math.ceil(l.width) + 12, height: l.height + 8 };
  const side = (node.shape === 'part' ? 18 : node.shape === 'choice' ? 26 : 22) - (narrow ? 5 : 0);
  return {
    width: Math.max(narrow ? 56 : 72, Math.ceil(l.width + side * 2)),
    height: l.height + (tall ? 22 : 24),
  };
}

const radius = (node: FlowNode | undefined, height: number): number =>
  !node || node.shape === 'part' || node.shape === 'outside' ? 0 : Math.min(ROUND, height / 2);

function drawNode(node: FlowNode, l: Label, b: Placed): Mark[] {
  const { x, y, width: w, height: h } = b;
  const middle = { x: x + w / 2, y: y + h / 2 };
  if (node.shape === 'start') return [{ t: 'dot', ...middle, r: 7, c: 'body' }];
  if (node.shape === 'end') {
    return [{ t: 'dot', ...middle, r: 7.75, c: 'ring' }, { t: 'dot', ...middle, r: 4, c: 'body' }];
  }
  const inset = node.shape === 'part' ? .5 : node.shape === 'choice' ? 1 : 0;
  const marks: Mark[] = node.shape === 'outside' ? [] : [{
    t: 'rect',
    x: x + inset,
    y: y + inset,
    w: w - inset * 2,
    h: h - inset * 2,
    r: Math.max(0, radius(node, h) - inset),
    c: 'body',
  }];
  const top = middle.y - l.height / 2;
  if (node.strong) {
    marks.push({
      t: 'dot',
      x: middle.x - titleWidth(l.title) / 2 - SIGNAL - 9,
      y: top + TITLE_LINE / 2 + .5,
      r: SIGNAL,
      c: 'signal',
    });
  }
  l.title.forEach(({ text, code }, i) =>
    marks.push({
      t: 'text',
      x: middle.x,
      y: top + i * TITLE_LINE + 15.2,
      s: text,
      code,
      c: 'title',
      anchor: 'middle',
    })
  );
  const below = top + l.title.length * TITLE_LINE + 2;
  l.detail.forEach(({ text, code }, i) =>
    marks.push({
      t: 'text',
      x: middle.x,
      y: below + i * DETAIL_LINE + 13.2,
      s: text,
      code,
      c: 'detail',
      anchor: 'middle',
    })
  );
  return marks;
}

/** A group whose parts have no arrow of their own. They stand in rows, or in a column. */
interface Pack {
  width: number;
  height: number;
  boxes: Map<string, Placed>;
}

function pack(
  nodes: readonly FlowNode[],
  sizes: Map<string, { width: number; height: number }>,
  title: number,
  direction: Direction,
  room: number,
  { pad, gap }: Tight,
  least = 0,
): Pack {
  const boxes = new Map<string, Placed>();
  const inner = room - pad * 2;
  if (direction === 'RIGHT') {
    const width = Math.max(title, ...nodes.map((node) => sizes.get(node.id)!.width));
    let y = GROUP_HEAD;
    for (const node of nodes) {
      const { height } = sizes.get(node.id)!;
      boxes.set(node.id, { id: node.id, x: pad, y, width, height });
      y += height + gap;
    }
    return { width: width + pad * 2, height: y - gap + pad, boxes };
  }
  const rows = inRows(nodes, sizes, inner, gap);
  const lengths = rows.map((row) =>
    row.reduce((sum, node) => sum + sizes.get(node.id)!.width, gap * (row.length - 1))
  );
  const wide = Math.max(title, ...lengths, least - pad * 2);
  let y = GROUP_HEAD;
  rows.forEach((row, i) => {
    const height = Math.max(...row.map((node) => sizes.get(node.id)!.height));
    const spare = (wide - lengths[i]) / row.length;
    let x = pad;
    for (const node of row) {
      const width = sizes.get(node.id)!.width + spare;
      boxes.set(node.id, { id: node.id, x, y, width, height });
      x += width + gap;
    }
    y += height + gap;
  });
  return { width: wide + pad * 2, height: y - gap + pad, boxes };
}

/** As few rows as fit, and of those the rows that are closest in length. */
function inRows(
  nodes: readonly FlowNode[],
  sizes: Map<string, { width: number; height: number }>,
  room: number,
  gap: number,
): FlowNode[][] {
  const best: { rows: FlowNode[][]; cost: number }[] = [{ rows: [], cost: 0 }];
  for (let end = 1; end <= nodes.length; end++) {
    let used = -gap;
    for (let from = end - 1; from >= 0; from--) {
      used += sizes.get(nodes[from].id)!.width + gap;
      if (used > room && from < end - 1) break;
      const before = best[from];
      const cost = before.cost + 1e7 + (room - used) ** 2;
      if (!best[end] || cost < best[end].cost) {
        best[end] = { rows: [...before.rows, nodes.slice(from, end)], cost };
      }
    }
  }
  return best[nodes.length].rows;
}

/** Move a point from the box around a shape to the outline of the shape. */
function onOutline(point: Point, b: Placed, r: number): Point {
  const inset = (along: number, length: number): number => {
    const corner = Math.min(along, length - along);
    return corner >= r ? 0 : r - Math.sqrt(r * r - (r - Math.max(0, corner)) ** 2);
  };
  const [x, y] = [point.x - b.x, point.y - b.y];
  if (x < 1) return { x: b.x + inset(y, b.height), y: point.y };
  if (x > b.width - 1) return { x: b.x + b.width - inset(y, b.height), y: point.y };
  if (y < 1) return { x: point.x, y: b.y + inset(x, b.width) };
  return { x: point.x, y: b.y + b.height - inset(x, b.width) };
}

/** How far a round side falls back at `half` from the point where a strand leaves it. */
function sag(at: Point, b: Placed, r: number, half: number): number {
  const beside = Math.abs(at.x - b.x) < 1 || Math.abs(at.x - b.x - b.width) < 1;
  const [along, side] = beside ? [at.y - b.y, b.height] : [at.x - b.x, b.width];
  const corner = Math.min(along, side - along) - half;
  return corner >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - corner) ** 2));
}

const toward = (from: Point, to: Point, by: number): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: from.x + (to.x - from.x) / length * by, y: from.y + (to.y - from.y) / length * by };
};

/** Place a flowchart or a state diagram and return what to draw. */
export async function drawFlow(flow: Flow, options: FlowOptions = {}): Promise<Drawing> {
  // Parts without an arrow between them go below each other on a phone.
  const parts = (options.width ?? 836) < 480 ? separate(flow) : [flow];
  if (parts.length === 1) return drawConnected(flow, options);
  const drawings: Drawing[] = [];
  for (const part of parts) drawings.push(await drawConnected(part, options));
  const w = Math.max(...drawings.map((d) => d.w));
  let y = 0;
  let link = 0;
  const all: Part[] = [];
  for (const [i, d] of drawings.entries()) {
    all.push(...d.parts.map((p) => ({
      ...p,
      id: p.kind === 'link' ? `${link + Number(p.id)}` : p.id,
      at: { x: Math.round((w - d.w) / 2), y },
    })));
    link += parts[i].edges.length;
    y += d.h + 26;
  }
  const cost = drawings.reduce((sum, d) => sum + d.cost!, 0);
  return { w, h: y - 26, parts: all, cost };
}

/** The parts of a flow that no arrow connects. */
function separate(flow: Flow): Flow[] {
  const root = new Map<string, string>();
  const find = (id: string): string => {
    const up = root.get(id) ?? id;
    return up === id ? id : find(up);
  };
  const join = (a: string, b?: string): void => void (b && root.set(find(a), find(b)));
  for (const node of flow.nodes) join(node.id, node.group);
  for (const group of flow.groups) join(group.id, group.parent);
  for (const edge of flow.edges) join(edge.from, edge.to);
  const names = new Set([...flow.nodes, ...flow.groups].map((part) => find(part.id)));
  return [...names].map((name) => ({
    ...flow,
    nodes: flow.nodes.filter((node) => find(node.id) === name),
    groups: flow.groups.filter((group) => find(group.id) === name),
    edges: flow.edges.filter((edge) => find(edge.from) === name),
  }));
}

async function drawConnected(flow: Flow, options: FlowOptions = {}): Promise<Drawing> {
  const {
    direction = flow.direction,
    detail = true,
    width = 836,
    room: share = 1,
    placement = 'NETWORK_SIMPLEX',
    mirror = false,
    corners = new Map<string, Corner>(),
  } = options;
  const narrow = width < 480;
  const tight = narrow ? NARROW : WIDE;
  const down = direction === 'DOWN';
  const head = (id: string): number =>
    GROUP_HEAD + ((corners.get(id)?.name.length ?? 1) - 1) * LABEL_LINE;
  const padding = (id: string): string => {
    const { side = 'left', room = 0 } = corners.get(id) ?? {};
    const [left, right] = side === 'left' ? [room, 0] : [0, room];
    return `[top=${head(id)},left=${tight.pad + left},bottom=${tight.pad},right=${
      tight.pad + right
    }]`;
  };
  const labels = new Map(
    flow.nodes.map((node) => [node.id, label(node, detail, narrow || share < .7)]),
  );
  const sizes = new Map(
    flow.nodes.map((node) => [node.id, size(node, labels.get(node.id)!, narrow)]),
  );
  const texts = flow.edges.map(({ label }) =>
    !detail || !label.text ? [] : narrow && down ? wrap(label, SIZES.label, BESIDE_ARROW) : [label]
  );
  const linked = new Set(flow.edges.flatMap((edge) => [edge.from, edge.to]));
  const stack = down ? stackOf(flow) : undefined;
  const beside = width >= 560;
  const packs = new Map<string, Pack>();
  const remake = new Map<string, (least?: number) => Pack>();
  for (const group of flow.groups) {
    const nodes = flow.nodes.filter((node) => node.group === group.id);
    const loose = nodes.length > 0 && !nodes.some((node) => linked.has(node.id)) &&
      !flow.groups.some((g) => g.parent === group.id);
    const room = stack
      ? stackRoom(width, sizes.get(stack.driver.id)!.width, beside)
      : width * share - (group.parent ? tight.pad * 2 : 0);
    if (!loose) continue;
    // The table of widths knows nothing of pairs of letters, so a long name gets some more room.
    const title = lineWidth(group.title, SIZES.group) * 1.025;
    const make = (least = 0) => pack(nodes, sizes, title, direction, room, tight, least);
    packs.set(group.id, make());
    remake.set(group.id, make);
  }
  // Groups that follow each other are layers, so they are equally wide.
  const layers = down
    ? flow.edges.filter((edge) => packs.has(edge.from) && packs.has(edge.to) && !edge.dotted)
      .flatMap((edge) => [edge.from, edge.to])
    : [];
  const widest = Math.max(0, ...layers.map((id) => packs.get(id)!.width));
  for (const id of new Set(layers)) packs.set(id, remake.get(id)!(widest));

  // Arrows of one kind share the point where they leave or reach a shape, so they grow together.
  // The solid ones use the middle of the side, so shapes in a row of arrows stand in line.
  const back = backEdges(flow);
  const inOrder = back.size === 0;
  const way = (edge: FlowEdge): Way => back.has(edge) ? 'back' : edge.dotted ? 'dotted' : 'solid';
  const ports = (id: string, box?: { width: number; height: number }): Partial<ElkNode> => {
    const kinds = new Set(
      flow.edges.flatMap((edge) => [
        ...(edge.from === id ? [port(id, 'out', way(edge))] : []),
        ...(edge.to === id ? [port(id, 'in', way(edge))] : []),
      ]),
    );
    const list = [...kinds].map((id): ElkPort => ({ id, width: 0, height: 0 }));
    if (!box || !inOrder) return { ports: list };
    for (const p of list) {
      const end = p.id.includes('/in') ? 'in' : 'out';
      const alone = !p.id.endsWith('/dotted') || !kinds.has(port(id, end, 'solid'));
      const side = down ? box.width : box.height;
      const along = side / 2 + (alone ? 0 : side / (mirror ? -4 : 4));
      const across = end === 'in' ? 0 : down ? box.height : box.width;
      Object.assign(p, down ? { x: along, y: across } : { x: across, y: along });
    }
    return { ports: list, layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } };
  };
  const spacing = {
    'elk.spacing.nodeNode': narrow || share < .7 ? '18' : '26',
    'elk.spacing.edgeNode': narrow ? '16' : '22',
    'elk.spacing.edgeEdge': narrow ? '14' : '18',
    'elk.spacing.edgeLabel': '3',
    // The line of an arrow runs along the side of its label, so this is also its distance to a shape.
    'elk.spacing.labelNode': narrow ? '12' : '20',
    // Every arrow has a label, some of them empty, so all arrows get the same room. A label sits
    // in a layer of its own, so the gap counts twice.
    'elk.layered.spacing.nodeNodeBetweenLayers': down ? '20' : '18',
    'elk.layered.spacing.edgeNodeBetweenLayers': '22',
    'elk.layered.spacing.edgeEdgeBetweenLayers': '18',
    'elk.layered.edgeLabels.sideSelection': down ? 'ALWAYS_DOWN' : 'ALWAYS_UP',
  };
  // ELK reads the pair as (height, width) when the direction is down.
  const minimum = (title: Line): string => {
    const least = Math.ceil(lineWidth(title, SIZES.group)) + tight.pad * 2;
    return down ? `(0,${least})` : `(${least},0)`;
  };
  const inside = (parent?: string): ElkNode[] => [
    ...flow.groups.filter((g) => g.parent === parent).map((g): ElkNode => {
      const packed = packs.get(g.id);
      if (packed) {
        return { id: g.id, width: packed.width, height: packed.height, ...ports(g.id, packed) };
      }
      return {
        id: g.id,
        ...ports(g.id),
        children: inside(g.id),
        layoutOptions: {
          ...spacing,
          'elk.padding': padding(g.id),
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': minimum(g.title),
        },
      };
    }),
    ...flow.nodes.filter((node) => node.group === parent).map((node) => ({
      id: node.id,
      ...sizes.get(node.id)!,
      ...ports(node.id, sizes.get(node.id)),
    })),
  ];
  const placed = stack
    ? placeStack(flow, stack, new Map([...sizes, ...packs]), beside)
    : await layout({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.json.shapeCoords': 'ROOT',
        'elk.json.edgeCoords': 'ROOT',
        'elk.padding': '[top=1,left=1,bottom=1,right=1]',
        ...spacing,
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        // An arrow that leads back leads back in the drawing too. Groups come before the shapes, so
        // their order says nothing.
        ...(back.size && !flow.groups.length
          ? { 'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER' }
          : {}),
        'elk.layered.nodePlacement.strategy': placement,
        'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
        'elk.layered.nodePlacement.favorStraightEdges': 'true',
      },
      children: inside(),
      edges: flow.edges.map((edge, i) => ({
        id: `e${i}`,
        sources: [port(edge.from, 'out', way(edge))],
        targets: [port(edge.to, 'in', way(edge))],
        layoutOptions: {
          'elk.layered.priority.direction': back.has(edge) ? '0' : '10',
          'elk.layered.priority.straightness': edge.dotted ? '1' : '10',
          'elk.layered.priority.shortness': edge.dotted ? '1' : '10',
        },
        labels: [
          texts[i].length
            ? {
              text: edge.label.text,
              width: Math.ceil(Math.max(...texts[i].map((line) => lineWidth(line, SIZES.label)))) +
                (down ? 14 : 12),
              height: texts[i].length * LABEL_LINE + 2,
            }
            : { text: ' ', width: 8, height: 8 },
        ],
      })),
    });
  const { boxes } = placed;
  for (const [id, packed] of packs) {
    const outer = boxes.get(id)!;
    for (const box of packed.boxes.values()) {
      boxes.set(box.id, { ...box, x: box.x + outer.x, y: box.y + outer.y });
    }
  }

  if (!stack) centre(flow, placed);
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const rounding = (id: string): number =>
    byId.has(id) ? radius(byId.get(id), boxes.get(id)!.height) : GROUP_ROUND;
  const obstacles = (edge: FlowEdge): Placed[] =>
    [...boxes.values()].filter((b) => byId.has(b.id) && b.id !== edge.from && b.id !== edge.to);
  const routes = placed.edges.map((placedEdge) => placedEdge.sections.flat());
  flow.edges.forEach((edge, i) => {
    if (texts[i].length) return;
    const others = routes.filter((_, k) => k !== i);
    routes[i] = level(calmer(routes[i], obstacles(edge), others), obstacles(edge), others);
    if (!byId.has(edge.to)) {
      routes[i] = plumb(routes[i], boxes.get(edge.to)!, obstacles(edge), others);
    }
  });
  const paths: Point[][] = [];
  /** Does another dotted arrow of the same part run straight over this corner? */
  const passed = (i: number, start: Point, corner: Point): boolean =>
    routes[i].length > 2 && flow.edges.some((other, k) => {
      if (k === i || !other.dotted || other.from !== flow.edges[i].from) return false;
      const [a, b] = routes[k];
      const x = Math.abs(a.x - start.x) < 1 && a.x === b.x && corner.x === a.x;
      const y = Math.abs(a.y - start.y) < 1 && a.y === b.y && corner.y === a.y;
      return x
        ? (b.y - corner.y) * (corner.y - a.y) > 0
        : y && (b.x - corner.x) * (corner.x - a.x) > 0;
    });
  const links = placed.edges.map((placedEdge, i): Part => {
    const edge = flow.edges[i];
    const points = routes[i];
    const start = onOutline(points[0], boxes.get(edge.from)!, rounding(edge.from));
    const end = onOutline(points.at(-1)!, boxes.get(edge.to)!, rounding(edge.to));
    const last = edge.arrow ? toward(end, points.at(-2)!, GAP) : end;
    const path = straighten([start, ...points.slice(1, -1), last]);
    paths.push(path);
    const body = byId.get(edge.from);
    const root = rootOf(body);
    // A dotted branch starts one dot beside the arrow it leaves. The way to it, `trunk`, shows only when the branch is lit alone.
    const off = edge.dotted && passed(i, start, path[1]);
    const fall = root ? sag(start, boxes.get(edge.from)!, rounding(edge.from), root) : 0;
    const word = body?.shape === 'outside';
    const trunk = off
      ? strand([start, path[1]], { dotted: true, sag: fall, apart: word }).map((mark) => ({
        ...mark,
        c: 'dots trunk',
      }))
      : [];
    // A joint shows where the ways part. Without it two ways look as if they cross.
    const joint: Mark[] = off ? [{ t: 'dot', x: path[1].x, y: path[1].y, r: 4, c: 'end' }] : [];
    const marks = strand(off ? path.slice(1) : path, {
      arrow: edge.arrow,
      dotted: edge.dotted,
      root,
      end: rootOf(byId.get(edge.to)),
      inside: root && body?.shape !== 'store' ? 4 : 0,
      sag: fall,
      apart: off || word,
    });
    for (const box of texts[i].length ? placedEdge.labels : []) {
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const leg = path.slice(1).findIndex((q, k) =>
        q.x === path[k].x && (q.y - middle.y) * (path[k].y - middle.y) <= 0
      );
      const x = down && leg >= 0 ? path[leg].x : undefined;
      const left = x !== undefined && middle.x < x;
      texts[i].forEach(({ text, code }, row) =>
        marks.push({
          t: 'text',
          s: text,
          code,
          c: 'label',
          x: x === undefined ? middle.x : left ? x - 9 : x + 9,
          y: box.y + row * LABEL_LINE + 14.6,
          ...(x === undefined
            ? { anchor: 'middle' as const }
            : left
            ? { anchor: 'end' as const }
            : {}),
        })
      );
    }
    return {
      kind: 'link',
      id: `${i}`,
      from: edge.from,
      to: edge.to,
      dotted: edge.dotted,
      marks: [...trunk, ...marks, ...joint],
    };
  });

  // A name between two arrows reads like the words of an arrow. It gets a corner of its own.
  const crowded = flow.groups.flatMap((g): [string, Corner][] => {
    const b = boxes.get(g.id)!;
    if (corners.has(g.id) || packs.has(g.id)) return [];
    const first = b.x + tight.pad;
    if (freePlace(b, lineWidth(g.title, SIZES.group), paths, tight.pad, first, [18]) === first) {
      return [];
    }
    const corner = cornerFor(b, paths, tight.pad, g.title);
    return corner ? [[g.id, corner]] : [];
  });
  if (crowded.length) {
    return drawConnected(flow, { ...options, corners: new Map([...corners, ...crowded]) });
  }

  const groups = flow.groups.map((g): Part => {
    const b = boxes.get(g.id)!;
    const corner = corners.get(g.id);
    const name = corner?.name ?? [g.title];
    const wide = Math.max(...name.map((line) => lineWidth(line, SIZES.group)));
    // The name stands over the first row, also when that row starts far from the side.
    const row = [...boxes.values()].filter((box) =>
      byId.get(box.id)?.group === g.id && box.y < b.y + head(g.id) + 30
    );
    const over = Math.min(...row.map((box) => box.x));
    const first = b.x + tight.pad;
    const x = corner
      ? corner.side === 'left' ? first : b.x + b.width - tight.pad - wide
      : (over - first > 72 && over < b.x + b.width
        ? freePlace(b, wide, paths, tight.pad, over)
        : undefined) ?? freePlace(b, wide, paths, tight.pad, first) ?? first;
    const around = (
      p: { x: number; y: number; width: number; height: number },
      by: number,
    ): Area => ({
      left: Math.max(b.x, p.x - by),
      top: Math.max(b.y, p.y - by),
      right: Math.min(b.x + b.width, p.x + p.width + by),
      bottom: Math.min(b.y + b.height, p.y + p.height + by),
    });
    const within = (id: string): boolean => {
      const parent = byId.get(id)?.group ?? flow.groups.find((other) => other.id === id)?.parent;
      return parent === g.id || (parent !== undefined && within(parent));
    };
    const areas = [
      ...[...boxes.values()].filter((box) => within(box.id)).map((box) => around(box, tight.pad)),
      around({ ...(corner ? b : { x, width: wide }), y: b.y, height: head(g.id) }, tight.pad),
    ];
    flow.edges.forEach((edge, i) => {
      const [from, to] = [within(edge.from), within(edge.to)];
      // An arrow of a part runs over the skin, never along its edge.
      if (from || to) {
        paths[i].slice(1).forEach((q, k) => {
          const p = paths[i][k];
          const [left, top] = [Math.min(p.x, q.x), Math.min(p.y, q.y)];
          const area = around({
            x: left,
            y: top,
            width: Math.abs(p.x - q.x),
            height: Math.abs(p.y - q.y),
          }, 18);
          if (area.right > area.left && area.bottom > area.top) areas.push(area);
        });
      }
      if (from && to && texts[i].length) {
        areas.push(...placed.edges[i].labels.map((box) => around(box, 14)));
      }
      // Where an arrow leaves or reaches the group itself, the skin comes to meet it.
      const end = edge.from === g.id
        ? routes[i][0]
        : edge.to === g.id
        ? routes[i].at(-1)!
        : undefined;
      if (end) areas.push(around({ ...end, width: 0, height: 0 }, 48));
    });
    return {
      kind: 'group',
      id: g.id,
      marks: [
        { t: 'path', d: skin(areas), c: g.parent ? 'region inner' : 'region' },
        ...name.map((line, i): Mark => (
          { t: 'text', x, y: b.y + 29 + i * LABEL_LINE, s: line.text, code: line.code, c: 'group' }
        )),
      ],
    };
  });
  const nodes = flow.nodes.map((node): Part => ({
    kind: 'node',
    id: node.id,
    marks: drawNode(node, labels.get(node.id)!, boxes.get(node.id)!),
  }));
  const cost = paths.reduce((sum, path, i) => {
    const turns = (path.length - 2) ** 2 * (flow.edges[i].dotted ? 1 : 2);
    return sum + turns +
      obstacles(flow.edges[i]).filter((box) => passes(path, box, 10)).length * 10;
  }, 0);
  return {
    w: Math.ceil(placed.width),
    h: Math.ceil(placed.height),
    cost,
    parts: [...groups, ...links, ...nodes],
  };
}

/** The arrows that lead back to where the flow has been. */
function backEdges(flow: Flow): Set<FlowEdge> {
  const back = new Set<FlowEdge>();
  const open = new Set<string>();
  const done = new Set<string>();
  const groupOf = (id: string): string | undefined =>
    flow.nodes.find((node) => node.id === id)?.group;
  const visit = (id: string): void => {
    if (done.has(id)) return;
    open.add(id);
    const group = groupOf(id);
    for (const edge of flow.edges) {
      if (edge.from !== id && (!group || edge.from !== group)) continue;
      const members = flow.nodes.filter((node) => node.group === edge.to).map((node) => node.id);
      if (open.has(edge.to) || members.some((member) => open.has(member))) back.add(edge);
      else [edge.to, ...members].forEach(visit);
    }
    open.delete(id);
    done.add(id);
  };
  const targets = new Set(flow.edges.map((edge) => edge.to));
  const all = [...flow.nodes, ...flow.groups].map((part) => part.id);
  all.filter((id) => !targets.has(id)).forEach(visit);
  all.forEach(visit);
  return back;
}

/** Arrows of one way share the point where they leave or reach a shape. */
type Way = 'solid' | 'dotted' | 'back';
const port = (id: string, end: 'in' | 'out', way: Way): string =>
  `${id}/${end}${way === 'solid' ? '' : `/${way}`}`;

/** A strand grows out of a body. It only touches a sheet, a group, a question or a word. */
const rootOf = (node?: FlowNode): number =>
  node?.shape === 'start' ? 4 : node?.shape === 'run' || node?.shape === 'store' ? 9 : 0;

/** Whether a path comes closer to a shape than `room`. */
const passes = (path: readonly Point[], b: Placed, room: number): boolean =>
  path.slice(1).some((q, i) => {
    const p = path[i];
    return Math.min(p.x, q.x) < b.x + b.width + room && Math.max(p.x, q.x) > b.x - room &&
      Math.min(p.y, q.y) < b.y + b.height + room && Math.max(p.y, q.y) > b.y - room;
  });

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Whether an arrow can take a way: clear of the shapes and of the arrows it does not share an end with. */
function isFree(
  path: readonly Point[],
  boxes: readonly Placed[],
  others: readonly Point[][],
): boolean {
  const near = (p: Point, q: Point, u: Point, v: Point): boolean =>
    Math.min(p.x, q.x) < Math.max(u.x, v.x) + 12 && Math.max(p.x, q.x) > Math.min(u.x, v.x) - 12 &&
    Math.min(p.y, q.y) < Math.max(u.y, v.y) + 12 && Math.max(p.y, q.y) > Math.min(u.y, v.y) - 12;
  const strangers = others.filter((other) =>
    !same(other[0], path[0]) && !same(other.at(-1)!, path.at(-1)!)
  );
  return path.slice(1).every((q, i) =>
    !boxes.some((b) => near(path[i], q, b, { x: b.x + b.width, y: b.y + b.height })) &&
    !strangers.some((other) => other.slice(1).some((v, k) => near(path[i], q, other[k], v)))
  );
}

/** An arrow that goes across twice goes across once, when the way is free. */
function calmer(path: Point[], boxes: readonly Placed[], others: readonly Point[][]): Point[] {
  for (let i = 1; i + 4 < path.length; i++) {
    const [a, b, c, d] = path.slice(i, i + 4);
    const across = a.y === b.y && b.x === c.x && c.y === d.y && (b.x - a.x) * (d.x - c.x) > 0;
    if (!across) continue;
    for (const y of [a.y, d.y]) {
      const next = [...path.slice(0, i), { x: a.x, y }, { x: d.x, y }, ...path.slice(i + 4)];
      if (isFree(next, boxes, others)) return next;
    }
  }
  return path;
}

/** An arrow that ends at a group may end anywhere on its edge. It drops straight instead of making a small step. */
function plumb(
  path: Point[],
  group: Placed,
  boxes: readonly Placed[],
  others: readonly Point[][],
): Point[] {
  const end = path.at(-1)!;
  const step = path.length === 4 && path[0].x === path[1].x && path[1].y === path[2].y &&
    Math.abs(end.x - path[0].x) <= 24;
  const [left, right] = [group.x + GROUP_ROUND, group.x + group.width - GROUP_ROUND];
  if (
    !step || path[0].x < left || path[0].x > right ||
    others.some((other) => same(other.at(-1)!, end))
  ) return path;
  const next = [path[0], { x: path[0].x, y: end.y }];
  return isFree(next, boxes, others) ? next : path;
}

/** An arrow turns where its sibling from the same place turns, when the way is free. */
function level(path: Point[], boxes: readonly Placed[], others: readonly Point[][]): Point[] {
  const turns = (p: readonly Point[]): boolean =>
    p.length === 4 && p[1].y === p[2].y && p[0].x === p[1].x;
  if (!turns(path)) return path;
  const near = (y: number): number => Math.abs(y - path[0].y);
  const y = others.filter((other) => turns(other) && same(other[0], path[0])).map((other) =>
    other[1].y
  )
    .reduce((best, y) => near(y) < near(best) ? y : best, path[1].y);
  const next = [path[0], { ...path[1], y }, { ...path[2], y }, path[3]];
  return y !== path[1].y && isFree(next, boxes, others) ? next : path;
}

/** Put a shape with one straight arrow from a group under the middle of that group. */
function centre(flow: Flow, placed: Awaited<ReturnType<typeof layout>>): void {
  const { boxes, edges } = placed;
  flow.edges.forEach((edge, i) => {
    const points = edges[i].sections.flat();
    if (points.length !== 2 || points[0].x !== points[1].x) return;
    for (const [end, other] of [[edge.to, edge.from], [edge.from, edge.to]]) {
      const node = flow.nodes.find((n) => n.id === end && !n.group);
      const degree = flow.edges.filter((e) => e.from === end || e.to === end).length;
      if (!node || degree !== 1 || !flow.groups.some((g) => g.id === other && !g.parent)) continue;
      const [box, group] = [boxes.get(end)!, boxes.get(other)!];
      const by = group.x + group.width / 2 - points[0].x;
      const [left, right] = [box.x + by - 24, box.x + box.width + by + 24];
      const inTheWay = [...boxes.values()].some((b) =>
        b.id !== end && b.x < right && b.x + b.width > left && b.y < box.y + box.height &&
        b.y + b.height > box.y
      ) || edges.some((e, j) =>
        j !== i && e.sections.flat().some((p) =>
          p.x > left && p.x < right && p.y > box.y - 40 && p.y < box.y + box.height + 40
        )
      );
      if (inTheWay || left < -24 || right > placed.width + 24) {
        continue;
      }
      box.x += by;
      for (const p of points) {
        p.x += by;
      }
      for (const l of edges[i].labels) {
        l.x += by;
      }
      return;
    }
  });
}

/** The corner at the top of a group that needs less room to stand clear of the arrows. */
function cornerFor(
  b: Placed,
  paths: readonly Point[][],
  pad: number,
  title: Line,
): Corner | undefined {
  const crossing = paths.flatMap((points) =>
    points.slice(1).filter((q, i) =>
      q.x === points[i].x && q.x > b.x && q.x < b.x + b.width &&
      Math.min(q.y, points[i].y) < b.y + GROUP_HEAD && Math.max(q.y, points[i].y) > b.y
    ).map((q) => q.x)
  );
  if (!crossing.length) return;
  const more = (name: readonly Line[], has: number): number =>
    Math.max(
      0,
      pad + Math.max(...name.map((line) => lineWidth(line, SIZES.group))) + BESIDE_NAME - has,
    );
  const [left, right] = [Math.min(...crossing) - b.x, b.x + b.width - Math.max(...crossing)];
  const one = [title];
  if (more(one, left) <= 36) return { side: 'left', room: more(one, left), name: one };
  const two = inTwo(title);
  return more(two, left) <= more(two, right) + 24
    ? { side: 'left', room: more(two, left), name: two }
    : { side: 'right', room: more(two, right), name: two };
}

/** A name on two lines of about the same length. */
function inTwo(title: Line): Line[] {
  const words = title.text.split(' ');
  const ways = words.slice(1).map((_, i) =>
    [words.slice(0, i + 1), words.slice(i + 1)].map((part) => ({ ...title, text: part.join(' ') }))
  );
  const wide = (lines: Line[]): number =>
    Math.max(...lines.map((line) => lineWidth(line, SIZES.group)));
  return ways.reduce((best, way) => wide(way) < wide(best) ? way : best, ways[0] ?? [title]);
}

/** Where the title of a group starts. It moves right from `first` until no arrow runs through it. */
function freePlace(
  b: Placed,
  wide: number,
  paths: readonly Point[][],
  pad: number,
  first: number,
  rooms: readonly number[] = [18, 13, 9],
): number | undefined {
  const crossed = (x: number, room: number): boolean =>
    paths.some((points) =>
      points.slice(1).some((q, i) => {
        const p = points[i];
        return Math.max(p.x, q.x) > x - room && Math.min(p.x, q.x) < x + wide + room &&
          Math.max(p.y, q.y) > b.y + 12 && Math.min(p.y, q.y) < b.y + 36;
      })
    );
  for (const room of rooms) {
    for (let x = first; x + wide + pad <= b.x + b.width; x += 2) if (!crossed(x, room)) return x;
  }
  return undefined;
}
