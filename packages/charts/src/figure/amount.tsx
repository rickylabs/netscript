import type { ComponentChildren } from 'preact';
import { readNumber } from '../domain/rows.ts';
import { numberFormat } from '../model/axes/formats.ts';
import type { FigureTexts } from '../runtime/use-texts.ts';

/** The numbers of a drawing that has little room for them. */
export interface Amounts {
  /** The complete number when it has room, and a short one otherwise. */
  text(raw: unknown): string;
  /** Whether a number is shown with fewer digits than it has. */
  isShort(raw: unknown): boolean;
  /** The text for the page. A screen reader gets every digit. */
  show(raw: unknown): ComponentChildren;
}

/** Write the numbers of a drawing with up to `most` characters. */
export function amountsOf(texts: FigureTexts, most: number): Amounts {
  const isShort = (raw: unknown) => texts.full(raw).length > most;
  const text = (raw: unknown) => {
    if (!isShort(raw)) return texts.full(raw);
    const value = Number(readNumber(raw));
    const short = texts.short(value);
    // Above a trillion, the short form has all digits again.
    return short.length <= Math.max(most, 9) ? short : numberFormat(texts.locale, {
      notation: 'scientific',
      maximumFractionDigits: 1,
    }).format(value);
  };
  return {
    text,
    isShort,
    show: (raw) =>
      isShort(raw)
        ? (
          <>
            <span aria-hidden='true'>{text(raw)}</span>
            <span class='ns-plot-words'>{texts.full(raw)}</span>
          </>
        )
        : text(raw),
  };
}
