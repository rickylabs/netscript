/** Choices that are drawn as figures, with the mark that flows to the current one. */
import type { RefObject, VNode } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import {
  type ChoiceMark,
  choiceMark,
  type ChoiceMarkOptions,
} from '../../../../apps/docs/landing/client/choice-mark.ts';

export const capital = (text: string): string => text[0].toUpperCase() + text.slice(1);

/** Mark the current choice of a group. The mark moves when `key` changes. */
export function useMark(
  options: ChoiceMarkOptions,
  key: unknown,
): RefObject<HTMLDivElement | null> {
  const host = useRef<HTMLDivElement>(null);
  const mark = useRef<ChoiceMark | undefined>(undefined);
  useEffect(() => {
    if (mark.current) mark.current.place();
    else if (host.current) mark.current = choiceMark(host.current, options);
  }, [key]);
  return host;
}

/** A line of this width below the middle of the checked choice. */
export const lineBelow = (width: number): ChoiceMarkOptions => ({
  height: 3.5,
  current: 'label:has(:checked)',
  spot: ({ x, y, width: wide, height }) => {
    const middle = x + wide / 2;
    return [middle - width / 2, y + height - 3, middle + width / 2, y + height - 3];
  },
});

export const CORNERS = ['sharp', 'small', 'medium', 'large', 'round'] as const;
export const DENSITIES = ['dense', 'compact', 'comfortable', 'chunky', 'airy'] as const;
const RADIUS: Readonly<Record<string, number>> = {
  sharp: 0,
  small: 4,
  medium: 8,
  large: 13,
  round: 20,
};
const SPACE: Readonly<Record<string, number>> = {
  dense: 4,
  compact: 6,
  comfortable: 8,
  chunky: 10,
  airy: 12,
};

export type FigureKind = 'corners' | 'density';

/** A corner with its radius, or three lines of text with their space. */
export function Figure(
  { kind, value, size = 28 }: { kind: FigureKind; value: string; size?: number },
): VNode {
  const radius = RADIUS[value];
  const path = kind === 'corners'
    ? `M5 25V${5 + radius}Q5 5 ${5 + radius} 5H25`
    : [-1, 0, 1].map((row) => `M5 ${14 + row * SPACE[value]}H${row === 1 ? 17 : 23}`).join('');
  return (
    <svg class='figure' width={size} height={size} viewBox='0 0 28 28' aria-hidden='true'>
      <path d={path} />
    </svg>
  );
}

interface SlideProps {
  readonly name: string;
  readonly label: string;
  readonly kind: FigureKind;
  readonly value: string;
  onPick(value: string, dragged: boolean): void;
  /** The next value starts a new step for Undo. */
  onEnd(): void;
}

/** Five figures. A visitor presses one, or slides over them. */
export function Slide({ name, label, kind, value, onPick, onEnd }: SlideProps): VNode {
  const values = kind === 'corners' ? CORNERS : DENSITIES;
  const last = useRef(value);
  last.current = value;
  const host = useMark(lineBelow(24), value);
  const over = ({ buttons, clientX, clientY }: PointerEvent): void => {
    if (!(buttons & 1)) return;
    const input = document.elementFromPoint(clientX, clientY)?.closest('label')
      ?.querySelector('input');
    if (input?.name !== name || input.value === last.current) return;
    last.current = input.value;
    onPick(input.value, true);
  };
  return (
    <div
      class='slide'
      ref={host}
      role='radiogroup'
      aria-label={label}
      onPointerMove={over}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onPointerLeave={onEnd}
    >
      {values.map((id, index) => (
        <label key={id} title={capital(id)}>
          <input
            type='radio'
            name={name}
            value={id}
            checked={value === id}
            aria-label={`${capital(id)}, ${index + 1} of ${values.length}`}
            onChange={() => onPick(id, false)}
          />
          <Figure kind={kind} value={id} />
        </label>
      ))}
    </div>
  );
}
