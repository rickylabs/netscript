import type { VNode } from 'preact';
import type { NoteProps, RuleProps } from '../../domain/marks.ts';
import { partOf, startIsHigher } from '../../model/reading.ts';
import { variables } from '../../runtime/style.ts';
import type { AxisContext } from '../create-mark.ts';

/** A straight line with a text. The text stands where the marks leave more room. */
export function RuleLine(
  { chart: { model }, x, y, label }: RuleProps & { readonly chart: AxisContext },
): VNode | null {
  const u = x === undefined ? undefined : model.toX(x);
  const v = y === undefined ? undefined : model.toY(y);
  // A position that the axis does not have, or zero on a logarithmic scale.
  if (Number.isNaN(u) || Number.isNaN(v)) return null;
  return (
    <div
      data-part='rule'
      data-way={y === undefined ? 'x' : 'y'}
      data-end={y !== undefined && startIsHigher(model, y) || undefined}
      data-late={u !== undefined && partOf(model, u) > 0.6 || undefined}
      style={variables({ '--u': u, '--v': v })}
    >
      <span>{label}</span>
    </div>
  );
}

/** A text at one position of the horizontal axis. */
export function NoteText(
  { chart: { model }, x, children }: NoteProps & { readonly chart: AxisContext },
): VNode | null {
  const u = model.toX(x);
  // A position that the axis does not have.
  if (Number.isNaN(u)) return null;
  return <div data-part='note' style={variables({ '--u': u })}>{children}</div>;
}
