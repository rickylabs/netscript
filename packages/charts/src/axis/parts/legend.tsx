import type { VNode } from 'preact';
import type { Series } from '../../model/chart-model.ts';
import { inBrowser } from '../../runtime/environment.ts';

interface LegendProps {
  readonly series: readonly Series[];
  /** Whether the script runs. Before that, a checkbox would do nothing. */
  readonly awake: boolean;
  readonly toggle: (key: string) => void;
}

/** The names of the series. In an island, each one is a checkbox that hides its series. */
export function Legend({ series, awake, toggle }: LegendProps): VNode | null {
  const earlier = series.flatMap(({ key, props }) =>
    props.before ? [{ ...props.before, key }] : []
  );
  if (series.length < 2 && !earlier.length) return null;
  const shown = series.filter(({ off }) => !off).length;
  return (
    <div data-part='legend'>
      {series.map(({ key, label, tone, kind, off, props }) => (
        <label
          key={key}
          data-part='key'
          data-tone={tone}
          data-kind={kind}
          data-dash={props.dash || undefined}
        >
          {awake && (
            <input
              type='checkbox'
              checked={!off}
              onChange={inBrowser(({ currentTarget }) => {
                // The last series stays, because an empty chart says nothing.
                if (!off && shown === 1) currentTarget.checked = true;
                else toggle(key);
              })}
            />
          )}
          <i data-part='swatch' />
          {label}
        </label>
      ))}
      {earlier.map(({ key, label }) => (
        <span key={key} data-part='key' data-tone='quiet' data-kind='line'>
          <i data-part='swatch' />
          {label}
        </span>
      ))}
    </div>
  );
}
