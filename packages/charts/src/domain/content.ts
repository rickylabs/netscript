/**
 * Everything that Preact can show: an element, a text, a number or a list of them.
 *
 * @example
 * ```ts
 * import type { ChartContent } from '@netscript/charts';
 *
 * const description: ChartContent = 'Sent each day';
 * ```
 */
export type ChartContent = object | string | number | bigint | boolean | null | undefined;

/**
 * The style of a mark, for the `style` attribute of its element.
 *
 * @example
 * ```tsx
 * import { createMark, type MarkStyle } from '@netscript/charts';
 *
 * export const Release = createMark<{ at: Date }>('release', ({ chart, at }) => {
 *   const style: MarkStyle = { ...chart.place(at), borderInlineStart: '1px solid' };
 *   return <i style={style} />;
 * });
 * ```
 */
export type MarkStyle = Readonly<Record<string, string | number | undefined>>;
