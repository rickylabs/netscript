/**
 * @component Quantity
 * @layer 2
 * @depends theme-seed, cn, button
 * @description Number with a button for one less and one for one more, as a form field or as a form
 * action.
 */
import type { HTMLAttributes, VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';
import { Button } from './button.tsx';

/** A number between two limits. */
export interface QuantityProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children' | 'role' | 'id'> {
  /** Says what is counted, such as the name of the product. */
  label: string;
  /** Name of the form field. */
  name?: string;
  /** Id of the number field, for a label outside. */
  id?: string;
  /** The number at the start. The field follows a new value. */
  value?: number;
  min?: number;
  max?: number;
  /**
   * `field` is a number field that the form sends with its other fields. Its two buttons appear once
   * the component runs in the browser. With `submit`, each button sends the form with the new
   * number, so it needs no JavaScript. Give it a form of its own: Enter in another field of the form
   * would press its first button.
   */
  mode?: 'field' | 'submit';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  /** Name of the first button, before the label. */
  decreaseLabel?: string;
  /** Name of the second button, before the label. */
  increaseLabel?: string;
  /** Receives each new number of the mode `field`. */
  onValueChange?: (value: number) => void;
  class?: string;
}

/**
 * Render a quantity.
 * @example
 * ```tsx
 * <form method='post' action='/cart'>
 *   <Quantity mode='submit' label='Halo pendant light' name='quantity' value={2} max={9} />
 * </form>
 * ```
 */
export function Quantity({
  label,
  name = 'quantity',
  id,
  value = 1,
  min = 1,
  max,
  mode = 'field',
  size = 'md',
  disabled = false,
  decreaseLabel = 'Remove one',
  increaseLabel = 'Add one',
  onValueChange,
  class: className,
  ...props
}: QuantityProps): VNode {
  const input = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState(value);
  const [given, setGiven] = useState(value);
  if (!Object.is(value, given)) {
    setGiven(value);
    setCurrent(value);
  }
  const [ready, setReady] = useState(mode === 'submit');
  useEffect(() => setReady(true), []);

  const change = (next: number) => {
    if (Number.isNaN(next)) return;
    setCurrent(next);
    onValueChange?.(next);
  };
  const step = (by: 1 | -1) => {
    const field = input.current;
    if (!field) return;
    by > 0 ? field.stepUp() : field.stepDown();
    change(field.valueAsNumber);
  };
  const button = (by: 1 | -1) => {
    const shown = mode === 'submit' ? value : current;
    const end = by > 0 ? max !== undefined && shown >= max : shown <= min;
    return (
      <Button
        type={mode === 'submit' ? 'submit' : 'button'}
        variant='ghost'
        size='icon'
        name={mode === 'submit' ? name : undefined}
        value={mode === 'submit' ? value + by : undefined}
        // A button that the visitor just pressed keeps the focus, so it is not disabled natively.
        disabled={disabled || (mode === 'submit' && end)}
        aria-disabled={end || disabled ? 'true' : undefined}
        aria-label={`${by > 0 ? increaseLabel : decreaseLabel}: ${label}`}
        onClick={mode === 'submit' || end ? undefined : () => step(by)}
      >
        <Icon name={by > 0 ? 'plus' : 'minus'} />
      </Button>
    );
  };

  return (
    <div
      {...props}
      class={cn('ns-quantity', className)}
      role='group'
      aria-label={label}
      data-scope='quantity'
      data-part='root'
      data-mode={mode}
      data-size={size}
      data-disabled={disabled ? 'true' : undefined}
    >
      {ready && button(-1)}
      {mode === 'submit' ? <span data-scope='quantity' data-part='value'>{value}</span> : (
        <input
          ref={input}
          id={id}
          type='number'
          inputMode='numeric'
          name={name}
          value={current}
          min={min}
          max={max}
          required
          disabled={disabled}
          aria-label={id ? undefined : label}
          onInput={(event) => change(event.currentTarget.valueAsNumber)}
          data-scope='quantity'
          data-part='value'
        />
      )}
      {ready && button(1)}
    </div>
  );
}
