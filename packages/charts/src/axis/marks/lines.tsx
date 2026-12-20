import type { ComponentChildren, VNode } from 'preact';
import type { NoteProps, RuleProps } from '../../domain/marks.ts';
import type { Position } from '../../domain/rows.ts';
import { variables } from '../../runtime/style.ts';
import type { AxisContext } from '../create-mark.ts';

/** A line through the plot, with its text in a row above it. */
function upright(
  { model, above }: AxisContext,
  part: 'rule' | 'note',
  x: Position | undefined,
  text: ComponentChildren,
): VNode | null {
  const u = model.toX(x ?? NaN);
  // A position that the axis does not have.
  return Number.isNaN(u)
    ? null
    : (
      <div data-part={part} data-way='x' style={variables({ '--u': u, '--row': above })}>
        <span data-part='text'>
          <bdi>{text}</bdi>
        </span>
      </div>
    );
}

/** A straight line at a value. The text of a line across the plot stands in the legend. */
export function RuleLine(
  { chart, x, y, label }: RuleProps & { readonly chart: AxisContext },
): VNode | null {
  if (y === undefined) return upright(chart, 'rule', x, label);
  const v = chart.model.toY(y);
  // Zero and negative values have no place on a logarithmic scale.
  return Number.isNaN(v)
    ? null
    : <div data-part='rule' data-way='y' style={variables({ '--v': v })} />;
}

/** A text at one position of the horizontal axis. */
export function NoteText(
  { chart, x, children }: NoteProps & { readonly chart: AxisContext },
): VNode | null {
  return upright(chart, 'note', x, children as ComponentChildren);
}
