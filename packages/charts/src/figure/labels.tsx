import type { VNode } from 'preact';
import type { PlacedLabel } from '../model/label-places.ts';
import { variables } from '../runtime/style.ts';

/** Names along the edge of a drawing. The ones at both ends stay inside of it. */
export function Along({ labels }: { readonly labels: readonly PlacedLabel[] }): VNode {
  return (
    <div data-part='along' aria-hidden='true'>
      {labels.map(({ text, at, minor, strong }) => (
        <span
          key={at}
          data-minor={minor || undefined}
          data-strong={strong || undefined}
          style={variables({ '--x': at })}
        >
          <bdi>{text}</bdi>
        </span>
      ))}
    </div>
  );
}

/** The lines and the numbers of a scale above a list of rows. */
export function Levels({ labels }: { readonly labels: readonly PlacedLabel[] }): VNode {
  return (
    <div data-part='levels' aria-hidden='true'>
      {labels.map(({ at }) => <i key={at} style={variables({ '--x': at })} />)}
      <Along labels={labels} />
    </div>
  );
}
