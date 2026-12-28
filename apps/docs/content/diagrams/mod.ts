/**
 * Draws the Mermaid sources of the docs with NetScript shapes at build time.
 *
 * @module
 */
import { drawFlow } from './flow.ts';
import { drawModel } from './model.ts';
import { drawSequence } from './sequence.ts';
import type { Diagram, Direction, Drawing } from './types.ts';

export { parse } from './parse.ts';
export { brief } from './brief.ts';
export { type Step, takingPart, toSteps } from './list.ts';
export { svgBody } from './svg.ts';
export type { Diagram, Drawing, Mark } from './types.ts';

export interface DrawOptions {
  direction?: Direction;
  detail?: boolean;
  width?: number;
  room?: number;
  placement?: string;
  mirror?: boolean;
}

/** Draw a diagram in one direction, with or without its details. */
export function draw(diagram: Diagram, options: DrawOptions = {}): Promise<Drawing> {
  if (diagram.kind === 'flow') return drawFlow(diagram, options);
  if (diagram.kind === 'model') return drawModel(diagram, options.direction, options.detail);
  return Promise.resolve(drawSequence(diagram, options.width, options.detail));
}

/** The shape of each node, by its id. */
export function shapesOf(diagram: Diagram): Map<string, string> {
  if (diagram.kind === 'flow') {
    return new Map(diagram.nodes.map((n) => [n.id, `${n.shape}${n.group ? ' dg-inside' : ''}`]));
  }
  if (diagram.kind === 'sequence') return new Map(diagram.actors.map((a) => [a.id, a.shape]));
  return new Map(diagram.tables.map((t) => [t.name, 'part']));
}

/** The two ways to place shapes: straight arrows first, or symmetry first. */
const PLACEMENTS = ['NETWORK_SIMPLEX', 'BRANDES_KOEPF'] as const;

/** Draw both placements and keep the one whose arrows turn less. */
async function calm(diagram: Diagram, options: DrawOptions): Promise<Drawing> {
  if (diagram.kind !== 'flow') return draw(diagram, options);
  const drawings: Drawing[] = [];
  for (const placement of PLACEMENTS) drawings.push(await draw(diagram, { ...options, placement }));
  const room = options.width ?? Infinity;
  const cost = (d: Drawing): number => d.cost! + (d.w > room ? 1000 : 0);
  return cost(drawings[1]) <= cost(drawings[0]) ? drawings[1] : drawings[0];
}

/** What to try for a flow, in this order: less and less room for a row, then the other side. */
const WAYS = [
  ...[1, .85, .75, .72, .65, .55].map((room) => ({ room, mirror: false })),
  ...[1, .65].map((room) => ({ room, mirror: true })),
];

/**
 * Draw for a width: the direction of the author first, then the other one. When neither fits, the
 * narrowest drawing is returned and the page shows the list.
 */
export async function fit(
  diagram: Diagram,
  width: number,
  detail = true,
): Promise<{ drawing: Drawing; fits: boolean }> {
  const written = diagram.kind === 'flow' ? diagram.direction : 'RIGHT';
  const other = written === 'RIGHT' ? 'DOWN' : 'RIGHT';
  let narrowest: Drawing | undefined;
  for (const direction of [written, other] as const) {
    // A row that shares its layer with something else has to leave room for it.
    for (const way of diagram.kind === 'flow' ? WAYS : WAYS.slice(0, 1)) {
      const drawing = await calm(diagram, { direction, detail, width, ...way });
      if (drawing.w <= width) return { drawing, fits: true };
      if (!narrowest || drawing.w < narrowest.w) narrowest = drawing;
    }
  }
  return { drawing: narrowest!, fits: false };
}
