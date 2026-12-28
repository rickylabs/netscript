import type { ComponentChildren, VNode } from 'preact';
import { DASH } from '../model/axes/number-texts.ts';

interface HeadingProps {
  readonly id: string;
  readonly title: string;
  readonly description?: ComponentChildren;
  readonly actions?: ComponentChildren;
  /** The button of a live chart. */
  readonly pause?: ComponentChildren;
  readonly figure?: ComponentChildren;
  readonly change?: string;
  readonly note?: ComponentChildren;
  /** There is nothing to show, so an old number must not stand there. */
  readonly blank: boolean;
}

/** The title, the number and the controls above a chart. */
export function Heading(props: HeadingProps): VNode {
  const { id, title, description, actions, pause, figure, change, note, blank } = props;
  return (
    <figcaption data-part='header'>
      <div data-part='titles'>
        <strong id={`${id}t`} data-part='title'>
          <bdi>{title}</bdi>
        </strong>
        {description && (
          <span data-part='description'>
            <bdi>{description}</bdi>
          </span>
        )}
      </div>
      {(actions || pause) && <div data-part='actions'>{actions}{pause}</div>}
      {(figure !== undefined && figure !== false || note) && (
        <p data-part='total'>
          <strong data-part='value'>{blank ? DASH : figure}</strong>
          {change && !blank && <b data-part='change'>{change}</b>}
          {note && <bdi>{note}</bdi>}
        </p>
      )}
    </figcaption>
  );
}
