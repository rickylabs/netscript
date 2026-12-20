/**
 * Marks for charts that are made with `createChart`.
 *
 * - `Between` fills the gap between two lines.
 * - `Groups` names groups of rows under the axis.
 * - `Strip` draws a second measure as small bars.
 * - `Brush` shows the whole axis in small and chooses the visible part.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 * import { Brush } from '@netscript/charts/marks';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 * const Sent = createChart<Day>();
 *
 * export const Chart = (props: { days: Day[] }) => (
 *   <Sent.Root data={props.days} x='day' title='Invitations'>
 *     <Sent.Area y='invitations' label='Sent' />
 *     <Brush<Day> y='invitations' />
 *   </Sent.Root>
 * );
 * ```
 *
 * @module
 */
export type { BetweenProps, BrushProps, GroupsProps, StripProps } from '../../domain/marks.ts';
export type { NumberColumn } from '../../domain/rows.ts';
export { Between } from './between.tsx';
export { Brush } from './brush.tsx';
export { Groups } from './groups.tsx';
export { Strip } from './strip.tsx';
