import { layersOf, type ModelMark, propsOf } from './series.ts';

/** The rows of text above a plot, counted from the plot. */
export interface TextRows {
  /** The row of the value that the chart marks before anyone points at it. */
  readonly marked: number;
  /** The row of each mark. Only notes and rules at a position of the horizontal axis use theirs. */
  readonly marks: readonly number[];
  readonly count: number;
}

/** Whether the text of a mark stands above the plot. A rule at a value has it in the legend. */
function standsAbove(mark: ModelMark): boolean {
  const [rule] = propsOf([mark], 'rule');
  return mark.kind === 'note' || rule !== undefined && rule.y === undefined;
}

/**
 * Give every text at a position of the horizontal axis a row of its own above the plot. So none of
 * them lies on the data or on another one, at any width.
 *
 * The rows depend on the marks and not on the data, so a chart keeps its height in every state.
 */
export function textRows(marks: readonly ModelMark[], rest: boolean): TextRows {
  // The values above the bars reach out of the plot.
  const marked = layersOf(marks).some(({ props }) => props.values) ? 1 : 0;
  const texts = marks.filter(standsAbove);
  const count = marked + (rest ? 1 : 0) + texts.length;
  return {
    marked,
    // A later text covers the line of an earlier one, so the first text stands highest.
    marks: marks.map((mark) => count - 1 - texts.indexOf(mark)),
    count,
  };
}
