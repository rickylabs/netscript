import type { VNode } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { ChartContent } from '../../domain/content.ts';
import { type AxisMessages, fill } from '../../domain/messages.ts';
import type { ReadoutPoint } from '../../domain/root.ts';
import type { LooseRow } from '../../domain/rows.ts';
import type { ChartModel } from '../../model/chart-model.ts';
import { partOf, topOf } from '../../model/reading.ts';
import { variables } from '../../runtime/style.ts';

/** The values of a position, as the package shows them. */
function Values({ point, messages }: {
  readonly point: ReadoutPoint<LooseRow>;
  readonly messages: AxisMessages;
}): VNode {
  const { label, rows, since, pinned } = point;
  return (
    <>
      <strong>{label}</strong>
      <dl>
        {rows.map((row, i) => (
          <div key={i} data-tone={row.tone || undefined} data-total={!row.tone || undefined}>
            <dt data-kind={row.kind || undefined}>
              {row.tone && <i data-part='swatch' />}
              <span>{row.label}</span>
            </dt>
            <dd>
              {row.text}
              {since && <small>{row.change}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {pinned && (
        <span data-part='hint'>
          {since ? fill(messages.changeSince, { date: since.label }) : messages.pinned}
        </span>
      )}
    </>
  );
}

interface ReadoutProps {
  readonly model: ChartModel;
  readonly messages: AxisMessages;
  readonly row: number;
  readonly point: ReadoutPoint<LooseRow> | undefined;
  /** A reader points at a value or has pinned one. */
  readonly held: boolean;
  /** The app draws the values itself. */
  readonly custom?: (point: ReadoutPoint<LooseRow>) => ChartContent;
}

/** The box with the values beside the position that a reader looks at. */
export function Readout(
  { model, messages, row, point, held, custom }: ReadoutProps,
): VNode {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const { current } = box;
    // The top layer lets the box leave the chart. Only anchor positioning can place it there.
    if (!current || !CSS.supports('position-area: top')) return;
    current.popover = 'manual';
    current.togglePopover(held);
  }, [held]);
  return (
    <div
      ref={box}
      data-part='readout'
      data-open={point ? '' : undefined}
      data-rest={point && !held || undefined}
      data-side={point && partOf(model, model.at[row]) > 0.5 ? 'start' : 'end'}
      aria-hidden='true'
      style={point && variables({ '--u': model.at[row], '--v': topOf(model, row) })}
    >
      {point && (custom ? custom(point) : <Values point={point} messages={messages} />)}
    </div>
  );
}
