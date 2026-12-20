import type { ComponentChildren, VNode } from 'preact';
import { DASH } from '../model/axes/number-texts.ts';
import '../styles/base.sheet.ts';

/** A part of the page that opens without a script and holds a table with the values. */
export function ValueDetails(
  { id, label, children }: {
    readonly id: string;
    readonly label: string;
    readonly children: ComponentChildren;
  },
): VNode {
  return (
    <details data-part='data'>
      <summary>
        <bdi>{label}</bdi>
      </summary>
      <div data-part='scroll' tabIndex={0} role='region' aria-labelledby={`${id}t`}>
        {children}
      </div>
    </details>
  );
}

/** A value of a table. A screen reader gets a word for a missing one. */
export function ValueText(
  { text, missing }: { readonly text: string; readonly missing: string },
): VNode {
  if (text !== DASH) return <bdi>{text}</bdi>;
  return (
    <>
      <span aria-hidden='true'>{DASH}</span>
      <span class='ns-plot-words'>{missing}</span>
    </>
  );
}

/** A table with a name and some values in each row. */
export function ValueRows(
  { heads, rows, missing }: {
    readonly heads: readonly string[];
    readonly rows: readonly {
      readonly key: string;
      readonly name: ComponentChildren;
      readonly cells: readonly string[];
    }[];
    readonly missing: string;
  },
): VNode {
  return (
    <table>
      <thead>
        <tr>
          {heads.map((head, i) => (
            <th key={i} scope='col'>
              <bdi>{head}</bdi>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, name, cells }) => (
          <tr key={key}>
            <th scope='row'>{name}</th>
            {cells.map((text, i) => (
              <td key={i}>
                <ValueText text={text} missing={missing} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
