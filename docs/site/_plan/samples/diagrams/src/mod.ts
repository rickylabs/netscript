/**
 * Draws the Mermaid sources of the docs with NetScript shapes at build time.
 *
 * @module
 */
import { drawFlow } from './flow.ts';
import { drawModel } from './model.ts';
import { drawSequence } from './sequence.ts';
import type { Diagram, Drawing } from './types.ts';

export { parse } from './parse.ts';
export { type Step, toSteps } from './list.ts';
export { toSvg } from './svg.ts';
export type { Diagram, Drawing, Mark } from './types.ts';

function draw(diagram: Diagram, direction: 'RIGHT' | 'DOWN', width: number): Promise<Drawing> {
  if (diagram.kind === 'flow') return drawFlow(diagram, direction);
  if (diagram.kind === 'model') return drawModel(diagram, direction);
  return Promise.resolve(drawSequence(diagram, Math.min(width, 744)));
}

/**
 * Draw at full size in the direction the author wrote, or in the other direction if only that fits.
 * Text is never scaled down. The result is undefined when neither direction fits the width.
 */
export async function fit(diagram: Diagram, width: number): Promise<Drawing | undefined> {
  const written = diagram.kind === 'flow' ? diagram.direction : 'RIGHT';
  const other = written === 'RIGHT' ? 'DOWN' : 'RIGHT';
  for (const direction of [written, other] as const) {
    const drawing = await draw(diagram, direction, width);
    if (drawing.w <= width) return drawing;
  }
  return undefined;
}
