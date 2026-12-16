/**
 * @component Input
 * @layer 2
 * @depends theme-seed
 * @description Generic text input with semantic token-driven states.
 */

import type { HTMLInputTypeAttribute, InputHTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  type?: HTMLInputTypeAttribute;
  class?: string;
  error?: boolean;
  readonly [key: `data-${string}`]: string | number | boolean | undefined;
};

/**
 * Renders a token-aware text input.
 */
export function Input(
  { class: className, error = false, ...props }: InputProps,
): VNode {
  const attributes: InputHTMLAttributes<HTMLInputElement> = props.type === undefined
    ? { ...props, type: 'text' }
    : props;
  return (
    <input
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
}
