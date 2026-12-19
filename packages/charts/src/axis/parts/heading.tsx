import type { ComponentChildren, VNode } from 'preact';
import type { ChartStatus } from '../../domain/root.ts';
import type { ChartMessages } from '../../domain/messages.ts';
import { DASH } from '../../model/axes/texts.ts';

interface HeadingProps {
  readonly id: string;
  readonly title: string;
  readonly description?: ComponentChildren;
  readonly actions?: ComponentChildren;
  readonly figure?: ComponentChildren;
  readonly change?: string;
  readonly note?: ComponentChildren;
  /** There is nothing to show, so an old number must not stand there. */
  readonly blank: boolean;
}

/** The title, the number and the controls above a chart. */
export function Heading(props: HeadingProps): VNode {
  const { id, title, description, actions, figure, change, note, blank } = props;
  return (
    <figcaption data-part='header'>
      <div data-part='titles'>
        <strong id={`${id}t`} data-part='title'>{title}</strong>
        {description && <span data-part='description'>{description}</span>}
      </div>
      {actions && <div data-part='actions'>{actions}</div>}
      {(figure !== undefined || note) && (
        <p data-part='total'>
          <strong data-part='value'>{blank ? DASH : figure}</strong>
          {change && !blank && <b data-part='change'>{change}</b>}
          {note && <span>{note}</span>}
        </p>
      )}
    </figcaption>
  );
}

/** Says what a chart without complete data is waiting for. */
export function Status({ status, messages, children }: {
  readonly status: ChartStatus;
  readonly messages: ChartMessages;
  readonly children?: ComponentChildren;
}): VNode | null {
  if (status === 'ready') return null;
  return (
    <div data-part='message' role={status === 'unavailable' ? 'alert' : 'status'}>
      {children ?? messages[status]}
    </div>
  );
}
