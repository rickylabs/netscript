import type { Layout, Placed } from './layout.ts';
import type { Point } from './strand.ts';
import type { Flow, FlowNode } from './types.ts';

/** Layers that rest on each other, and the one part that drives all of them. */
export interface Stack {
  driver: FlowNode;
  /** The groups, from the first to the last. */
  layers: string[];
}

/** Read a flow as a stack. Most flows are none. */
export function stackOf(flow: Flow): Stack | undefined {
  const outside = flow.nodes.filter((node) => !node.group);
  if (outside.length !== 1 || flow.groups.length < 2 || flow.groups.some((g) => g.parent)) {
    return undefined;
  }
  const [driver] = outside;
  const arms = flow.edges.filter((edge) => edge.from === driver.id);
  const down = flow.edges.filter((edge) => edge.from !== driver.id);
  const layers = flow.groups.map((group) => group.id);
  const chained = down.length === layers.length - 1 &&
    down.every((edge, i) => edge.from === layers[i] && edge.to === layers[i + 1]);
  const driven = arms.length === layers.length &&
    layers.every((id) => arms.some((edge) => edge.to === id));
  const isStack = chained && driven && flow.edges.every((edge) => !edge.label.text);
  return isStack ? { driver, layers } : undefined;
}

const BETWEEN = 52;
/** The room for the arms between the driver and the layers. */
const ARMS = 72;
/** From the layers to the line beside them, when the driver stands on top. */
const BESIDE = 46;
/** On top, the driver reaches this far past its line. */
const PAST = 38;

/** The room that the driver leaves for the layers. */
export const stackRoom = (width: number, driver: number, beside: boolean): number =>
  beside ? width - driver - ARMS - 2 : width - Math.min(PAST, driver / 2) - BESIDE - 2;

/** Put the layers into one column. The driver stands beside its middle, or on top on a phone. */
export function placeStack(
  flow: Flow,
  { driver, layers }: Stack,
  sizes: ReadonlyMap<string, { width: number; height: number }>,
  beside: boolean,
): Layout {
  const boxes = new Map<string, Placed>();
  const own = sizes.get(driver.id)!;
  const wide = sizes.get(layers[0])!.width;
  const left = beside ? own.width + ARMS + 1 : 1;
  let y = beside ? 1 : own.height + 40;
  for (const id of layers) {
    const { width, height } = sizes.get(id)!;
    boxes.set(id, { id, x: left, y, width, height });
    y += height + BETWEEN;
  }
  const bottom = y - BETWEEN;
  const line = beside ? own.width + 1 + ARMS / 2 : left + wide + BESIDE;
  const at = beside
    ? { x: 1, y: Math.round((bottom - own.height) / 2) }
    : { x: line + Math.min(PAST, own.width / 2) - own.width, y: 1 };
  boxes.set(driver.id, { id: driver.id, ...at, ...own });
  const middle = (id: string): number => boxes.get(id)!.y + boxes.get(id)!.height / 2;
  const edges = flow.edges.map((edge) => {
    const target = boxes.get(edge.to)!;
    let points: Point[];
    if (edge.from !== driver.id) {
      const x = left + wide / 2;
      points = [{ x, y: boxes.get(edge.from)!.y + boxes.get(edge.from)!.height }, {
        x,
        y: target.y,
      }];
    } else if (beside) {
      const from = { x: own.width + 1, y: at.y + own.height / 2 };
      // The arm that is nearly level goes straight.
      const to = Math.abs(middle(edge.to) - from.y) < 24 ? from.y : middle(edge.to);
      const bend = to === from.y ? [] : [{ x: line, y: from.y }, { x: line, y: to }];
      points = [from, ...bend, { x: left, y: to }];
    } else {
      const to = middle(edge.to);
      points = [{ x: line, y: own.height + 1 }, { x: line, y: to }, { x: left + wide, y: to }];
    }
    return { sections: [points], labels: [] };
  });
  const width = beside ? left + wide + 1 : line + Math.min(PAST, own.width / 2) + 1;
  return { width, height: bottom + 1, boxes, edges };
}
