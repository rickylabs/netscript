/**
 * @component Input
 * @layer 2
 * @depends theme-seed
 * @description Generic text input with semantic token-driven states.
 */

import type { HTMLInputTypeAttribute, InputHTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  type?: HTMLInputTypeAttribute;
  class?: string;
  error?: boolean;
  /** Decorative icon inside the field, before the text. */
  iconStart?: Renderable;
  /** Decorative icon inside the field, after the text. */
  iconEnd?: Renderable;
  readonly [key: `data-${string}`]: string | number | boolean | undefined;
};

const present = (icon: Renderable): boolean => Boolean(icon);

/**
 * Renders a token-aware text input. Only an input with an icon gets a wrapper.
 */
export function Input(
  { class: className, error = false, iconStart, iconEnd, ...props }: InputProps,
): VNode {
  const attributes: InputHTMLAttributes<HTMLInputElement> = props.type === undefined
    ? { ...props, type: 'text' }
    : props;
  const control = (
    <input
      aria-invalid={error || undefined}
      {...attributes}
      class={cn('ns-input', className)}
      data-invalid={error ? 'true' : undefined}
      data-state={error ? 'invalid' : props.disabled ? 'disabled' : 'rest'}
      data-part='root'
      data-scope='input'
      data-content={props.value !== undefined || props.defaultValue !== undefined
        ? 'value'
        : 'placeholder'}
      data-size='md'
    />
  );
  if (!present(iconStart) && !present(iconEnd)) return control;
  return (
    <span class='ns-input-frame' data-part='frame' data-scope='input'>
      {present(iconStart) && (
        <span
          aria-hidden='true'
          class='ns-input-frame__icon'
          data-part='icon-start'
          data-scope='input'
        >
          {iconStart}
        </span>
      )}
      {control}
      {present(iconEnd) && (
        <span
          aria-hidden='true'
          class='ns-input-frame__icon'
          data-part='icon-end'
          data-scope='input'
        >
          {iconEnd}
        </span>
      )}
    </span>
  );
}
