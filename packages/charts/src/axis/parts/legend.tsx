import type { VNode } from 'preact';
import type { Column } from '../../model/point.ts';

/** A name with its sign: a series, the earlier values of one, a line at a value, or a gap. */
interface Key extends Pick<Column, 'key' | 'label' | 'tone' | 'series'> {
  readonly kind: string;
}

/**
 * The names of the series. In an island, each one is a checkbox that hides its series.
 *
 * @param others The names of what is no series, by the kind of their sign: the lines at a value, such
 * as a goal, and the gaps between two lines. Beside them, their text would lie on the data.
 * @param awake Whether the script runs. Before that, a checkbox would do nothing.
 */
export function legend(
  columns: readonly Column[],
  others: Readonly<Record<'rule' | 'between', readonly string[]>>,
  awake: boolean,
  toggle: (key: string) => void,
): VNode | null {
  const keys: readonly Key[] = [
    ...columns.filter(({ unkeyed }) => !unkeyed),
    ...Object.entries(others).flatMap(([kind, labels]) =>
      labels.map((label, i) => ({ key: `${kind} ${i}`, label, tone: 'ink', kind }))
    ),
  ];
  if (keys.length < 2) return null;
  const last = keys.filter(({ series }) => series && !series.off).length < 2;
  return (
    <div data-part='legend'>
      {keys.map(({ key, label, tone, kind, series }) => {
        const Name = series ? 'label' : 'span';
        return (
          <Name
            key={key}
            data-part='key'
            data-tone={tone}
            data-kind={kind}
            data-dash={series?.props.dash || undefined}
          >
            {awake && series && (
              <input
                type='checkbox'
                checked={!series.off}
                onChange={({ currentTarget }) => {
                  // The last series stays, because an empty chart says nothing.
                  if (last && !series.off) currentTarget.checked = true;
                  else toggle(key);
                }}
              />
            )}
            <i data-part='swatch' />
            <bdi>{label}</bdi>
          </Name>
        );
      })}
    </div>
  );
}
