import type { ComponentChildren, VNode } from 'preact';
import type { NoteProps, RuleProps } from '../../domain/marks.ts';
import type { Position } from '../../domain/rows.ts';
import { variables } from '../../runtime/style.ts';
import type { AxisContext } from '../create-mark.ts';

/** A line through the plot, with its text in a row above it. */
function Upright({ chart: { model, above }, part, x, children }: {
  readonly chart: AxisContext;
  readonly part: 'rule' | 'note';
  readonly x: Position;
  readonly children: ComponentChildren;
}): VNode | null {
  const u = model.toX(x);
  // A position that the axis does not have.
  if (Number.isNaN(u)) return null;
  return (
    <div data-part={part} data-way='x' style={variables({ '--u': u, '--row': above })}>
      <span data-part='text'>{children}</span>
    </div>
  );
}

/** A straight line at a value. The text of a line across the plot stands in the legend. */
export function RuleLine(
  { chart, x, y, label }: RuleProps & { readonly chart: AxisContext },
): VNode | null {
  if (y === undefined) {
    return x === undefined ? null : <Upright chart={chart} part='rule' x={x}>{label}</Upright>;
  }
  const v = chart.model.toY(y);
  // Zero and negative values have no place on a logarithmic scale.
  if (Number.isNaN(v)) return null;
  return <div data-part='rule' data-way='y' style={variables({ '--v': v })} />;
}

/** A text at one position of the horizontal axis. */
export function NoteText(
  { chart, x, children }: NoteProps & { readonly chart: AxisContext },
): VNode | null {
  return <Upright chart={chart} part='note' x={x}>{children as ComponentChildren}</Upright>;
}
