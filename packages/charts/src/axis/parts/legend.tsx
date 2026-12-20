import type { VNode } from 'preact';
import type { RuleProps } from '../../domain/marks.ts';
import type { Column } from '../../model/point.ts';

interface LegendProps {
  readonly columns: readonly Column[];
  /** The lines at a value, such as a goal. Beside the line, their text would lie on the data. */
  readonly rules: readonly RuleProps[];
  /** Whether the script runs. Before that, a checkbox would do nothing. */
  readonly awake: boolean;
  readonly toggle: (key: string) => void;
}

/** The names of the series. In an island, each one is a checkbox that hides its series. */
export function Legend({ columns, rules, awake, toggle }: LegendProps): VNode | null {
  const named = columns.filter(({ below }) => !below);
  if (named.length + rules.length < 2) return null;
  const last = named.filter(({ series }) => series && !series.off).length < 2;
  return (
    <div data-part='legend'>
      {named.map(({ key, label, tone, kind, series }) => {
        const Key = series ? 'label' : 'span';
        return (
          <Key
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
            {label}
          </Key>
        );
      })}
      {rules.map(({ label }, i) => (
        <span key={`rule ${i}`} data-part='key' data-tone='ink' data-kind='rule'>
          <i data-part='swatch' />
          {label}
        </span>
      ))}
    </div>
  );
}
