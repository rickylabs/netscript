/**
 * `Share` shows what a whole is made of, in one of nine forms.
 *
 * @example
 * ```tsx
 * import { Share } from '@netscript/charts/share';
 *
 * interface Source {
 *   source: string;
 *   members: number;
 * }
 *
 * export const Sources = (props: { sources: Source[] }) => (
 *   <Share title='Members by source' data={props.sources} name='source' value='members' />
 * );
 * ```
 *
 * @module
 */
import { ChartFigure, RowName } from '../figure/chart-figure.tsx';
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName as NameOfRow } from '../domain/rows.ts';
import { DASH } from '../model/axes/number-texts.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import { readFigureRows, sharesOf, sumOf } from '../model/figure-rows.ts';
import { cellsOf, circlesOf, tilesOf } from '../model/parts.ts';
import { useForm } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/share.sheet.ts';

/**
 * The properties of {@link Share}.
 *
 * @example
 * ```ts
 * import type { ShareProps } from '@netscript/charts/share';
 *
 * interface Source {
 *   source: string;
 *   members: number;
 * }
 * const chart: ShareProps<Source> = {
 *   title: 'Members by source',
 *   data: [{ source: 'Invitation', members: 42 }, { source: 'Directory', members: 18 }],
 *   name: 'source',
 *   value: 'members',
 *   unit: 'members',
 *   form: 'bar',
 * };
 * ```
 */
export interface ShareProps<Row> extends ChartProps {
  /** The parts. They keep their order. */
  readonly data: readonly Row[];
  /** The name of a part: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /** The size of a part: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** What the total counts, such as `members`. */
  readonly unit?: string;
  /** Replaces the total, for example with the exact sum from a database. */
  readonly total?: string;
  /** Where the name of a part leads. */
  readonly href?: (row: Row) => string | undefined;
  /**
   * The colour of a part, so that it stays the same when the order of the parts changes. Without
   * it, the first part has the first colour of the theme.
   */
  readonly tone?: (row: Row) => Tone | undefined;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'share'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'share'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.share = [
  'ring',
  'arc',
  'bar',
  'thin',
  'blocks',
  'waffle',
  'columns',
  'bubbles',
  'map',
];
/** The forms whose marks are neither bars nor blocks. */
const SHAPES: Partial<Record<FormOf<'share'>, string>> = {
  ring: 'arc',
  arc: 'arc',
  waffle: 'cells',
  bubbles: 'tint',
  map: 'tint',
};
/** The cells of the form `waffle`, and the shape of the form `map`. */
const CELLS = 200;
const RATIO = 1.9;
/** The theme has eight colors. */
const TONES = 8;
/** The longest total that stands in the middle of a ring. */
const LONGEST = 9;

/** The colour by place, for a part without its own. */
const toneAt = (row: number) => row < TONES ? row + 1 : 'quiet';

/**
 * Show the parts of a whole. Below the drawing, a list has every value and its part of the sum.
 *
 * @example
 * ```tsx
 * import { Share } from '@netscript/charts/share';
 *
 * interface Plan {
 *   plan: string;
 *   paid: number;
 *   refunded: number;
 * }
 *
 * export const Revenue = (props: { plans: Plan[] }) => (
 *   <Share
 *     title='Revenue by plan'
 *     data={props.plans}
 *     name='plan'
 *     value={(row) => row.paid - row.refunded}
 *     format={{ style: 'currency', currency: 'CHF' }}
 *     href={(row) => `/plans/${row.plan}`}
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Share<Row>(props: ShareProps<Row>): ChartContent {
  const { title, data, unit, href } = props;
  const form = useForm('share', FORMS, props.form, props.suggest);
  const texts = useTexts(props);
  const { names, keys, raw, values } = readFigureRows(data, props.name, props.value);
  useProblems(
    title,
    () => [unreadableText('value', raw, values), negativeText('value', values)],
    [data],
  );
  const shares = sharesOf(values);
  const toneOf = (i: number) => props.tone?.(data[i]) ?? toneAt(i);
  const most = Math.max(...shares, 0);
  const sum = sumOf(values);
  const shape = SHAPES[form];
  const round = form === 'ring' || form === 'arc';
  const full = props.total ?? texts.full(sum);
  const middle = props.total === undefined && full.length > LONGEST ? texts.short(sum) : full;
  // The language data of a server writes 1B and the one of a browser 1bn. Both count as two letters.
  const letters = middle.replace(/(\d) ?\p{L}{1,2}\b/u, '$1bn').length;

  const cells = form === 'waffle' ? cellsOf(shares, CELLS) : undefined;
  const packed = form === 'bubbles' ? circlesOf(shares) : undefined;
  const tiles = form === 'map' ? tilesOf(shares, RATIO) : undefined;
  // A part below 1%, and one that leaves less than 1%, keeps its own digits. The percentages of the
  // other parts are whole numbers that add up to what these parts are together.
  const isExact = (share: number) => Math.min(share, 1 - share) < 0.01;
  const rounded = shares.map((share) => isExact(share) ? 0 : 100 * share);
  const together = Math.round(sumOf(rounded)) || 1;
  const percents = cellsOf(rounded.map((percent) => percent / together), together);
  const partOf = (i: number) => {
    if (!most || (values[i] ?? -1) < 0) return DASH;
    return texts.percent(isExact(shares[i]) ? shares[i] : percents[i] / 100);
  };
  /** The numbers that a part needs in its form. */
  const styleOf = (i: number) => {
    const circle = packed?.circles[i];
    const tile = tiles?.[i];
    const before = cells ? sumOf(cells.slice(0, i)) : sumOf(shares.slice(0, i));
    return variables({
      '--from': before,
      '--q': cells ? cells[i] : shares[i],
      '--m': form === 'columns' ? (most ? shares[i] / most : 0) : undefined,
      '--x': circle ? circle.x / packed!.width : tile?.x,
      '--y': circle ? circle.y / packed!.height : tile?.y,
      '--w': circle ? 2 * circle.r / packed!.width : tile?.w,
      '--h': tile?.h,
    });
  };
  return (
    <ChartFigure
      {...props}
      chart='share'
      form={form}
      empty={values.every((value) => value === null)}
      content={[names, raw]}
      figure={props.figure ?? (round ? undefined : full)}
      note={props.note ?? (round ? undefined : unit)}
    >
      {(blank) => (
        <>
          <div
            data-part='whole'
            aria-hidden='true'
            style={variables({
              '--count': data.length,
              '--ratio': packed && packed.width / packed.height,
            })}
          >
            {!most && round && (
              <i data-part='track' data-shape='arc' style={variables({ '--from': 0, '--q': 1 })} />
            )}
            {shares.map((share, i) =>
              // A part without an area has its place only in a row of columns.
              ((cells ? cells[i] > 0 : share > 0) || form === 'columns') && (
                <span
                  key={keys[i]}
                  data-part='part'
                  data-i={i}
                  data-tone={toneOf(i)}
                  style={styleOf(i)}
                >
                  {share > 0 && (
                    <i
                      data-shape={shape}
                      data-fill={shape ? undefined : form === 'columns' ? 'up' : 'block'}
                    />
                  )}
                  {form === 'map' && (
                    <b>
                      <bdi>{names[i]}</bdi>
                    </b>
                  )}
                  {(packed || tiles || form === 'columns') && (
                    <em>
                      <bdi>{partOf(i)}</bdi>
                    </em>
                  )}
                </span>
              )
            )}
            {round && (
              <p data-part='centre' style={variables({ '--letters': letters })}>
                <strong>{blank ? DASH : middle}</strong>
                {unit && <bdi>{unit}</bdi>}
              </p>
            )}
          </div>
          <ul data-part='items'>
            {data.map((row, i) => (
              <li key={keys[i]} data-i={i} data-tone={toneOf(i)}>
                <i data-part='swatch' />
                <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
                <b>{texts.full(raw[i])}</b>
                <em>{partOf(i)}</em>
              </li>
            ))}
          </ul>
        </>
      )}
    </ChartFigure>
  );
}
