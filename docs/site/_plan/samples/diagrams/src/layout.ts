import elk from 'elkjs';
import type { ElkNode, ElkPoint, ElkShape } from 'elkjs/types';

/** A rectangle with a position. */
export interface Placed {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PlacedEdge {
  /** Every section as its points, from start to end. */
  sections: ElkPoint[][];
  labels: Placed[];
}
export interface Layout {
  width: number;
  height: number;
  /** Every node, also the ones inside a group. */
  boxes: Map<string, Placed>;
  edges: PlacedEdge[];
}

const place = (shape: ElkShape): Placed => {
  const { id = '', x, y, width, height } = shape;
  if (x === undefined || y === undefined || width === undefined || height === undefined) {
    throw new Error(`The layout has no position for "${id}".`);
  }
  return { id, x, y, width, height };
};

/** Ask ELK for the positions of a graph. */
export async function layout(graph: ElkNode): Promise<Layout> {
  const root = await new elk.default().layout(graph);
  const boxes = new Map<string, Placed>();
  const collect = (nodes: ElkNode[]): void => {
    for (const node of nodes) {
      boxes.set(node.id, place(node));
      collect(node.children ?? []);
    }
  };
  collect(root.children ?? []);
  return {
    width: root.width ?? 0,
    height: root.height ?? 0,
    boxes,
    edges: (root.edges ?? []).map((edge) => ({
      sections: (edge.sections ?? []).map((s) => [
        s.startPoint,
        ...(s.bendPoints ?? []),
        s.endPoint,
      ]),
      labels: (edge.labels ?? []).map(place),
    })),
  };
}
