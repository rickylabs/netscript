import type { ComponentChildren, VNode } from 'preact';
import type { ChartModel } from '../../model/chart-model.ts';
import { crestOf } from '../../model/reading.ts';
import { variables } from '../../runtime/style.ts';

/**
 * A text that belongs to one row. It stands right above the mark when nothing in the plot is
 * higher. Otherwise it stands above the plot, with a thin line down to the mark.
 *
 * @param above The row of text above the plot that belongs to this label.
 */
export function marked(
  model: ChartModel,
  row: number,
  above: number,
  children: ComponentChildren,
): VNode {
  const crest = crestOf(model, row);
  return (
    <div
      key={model.keys[row]}
      data-part='marked'
      data-line={above > 0 || crest < model.top || undefined}
      style={variables({ '--u': model.at[row], '--v': crest, '--row': above })}
    >
      <span data-part='text'>{children}</span>
    </div>
  );
}
