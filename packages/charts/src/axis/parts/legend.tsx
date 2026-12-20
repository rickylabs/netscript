import type { VNode } from 'preact';
import type { RuleProps } from '../../domain/marks.ts';
import type { Column } from '../../model/point.ts';

/** A name with its sign: a series, the earlier values of one, or a line at a value. */
interface Key extends Pick<Column, 'key' | 'label' | 'tone' | 'series'> {
  readonly kind: string;
}

/**
 * The names of the series. In an island, each one is a checkbox that hides its series.
 *
 * @param rules The lines at a value, such as a goal. Beside the line, their text would lie on the
 * data.
 * @param awake Whether the script runs. Before that, a checkbox would do nothing.
 */
export function legend(
  columns: readonly Column[],
  rules: readonly RuleProps[],
  awake: boolean,
  toggle: (key: string) => void,
): VNode | null {
  const keys: readonly Key[] = [
    ...columns.filter(({ unkeyed }) => !unkeyed),
    ...rules.map(({ label }, i) => ({ key: `rule ${i}`, label, tone: 'ink', kind: 'rule' })),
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
