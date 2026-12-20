import type { ComponentChildren, VNode } from 'preact';
import type { ChartModel } from '../../model/chart-model.ts';
import { crestOf } from '../../model/reading.ts';
import { variables } from '../../runtime/style.ts';

interface MarkedProps {
  readonly model: ChartModel;
  readonly row: number;
  /** The row of text above the plot that belongs to this label. */
  readonly above: number;
  readonly children: ComponentChildren;
}

/**
 * A text that belongs to one row. It stands right above the mark when nothing in the plot is
 * higher. Otherwise it stands above the plot, with a thin line down to the mark.
 */
export function Marked({ model, row, above, children }: MarkedProps): VNode {
  const crest = crestOf(model, row);
  return (
    <div
      data-part='marked'
      data-line={above > 0 || crest < model.top || undefined}
      style={variables({ '--u': model.at[row], '--v': crest, '--row': above })}
    >
      <span data-part='text'>{children}</span>
    </div>
  );
}
