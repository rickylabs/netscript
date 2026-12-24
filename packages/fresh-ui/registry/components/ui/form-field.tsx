/**
 * @component FormField
 * @layer 2
 * @depends Label
 * @description Label, control, hint and error of one field.
 */

import type { FieldsetHTMLAttributes, HTMLAttributes, VNode } from 'preact';
import { useId } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';
import { Label } from './label.tsx';

interface FormFieldProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'class'> {
  label: Renderable;
  /**
   * The id of the control, which the label points to. The messages get the ids `<name>-description`,
   * `<name>-error` and `<name>-counter`; name the visible ones in `aria-describedby` of the control.
   */
  name: string;
  required?: boolean;
  error?: string;
  helpText?: string;
  /** Length or limit of the value, such as `0 / 500`, at the end of the help text row. */
  counter?: Renderable;
  /** Horizontal puts the label beside the control, and above it on a narrow screen. */
  orientation?: 'vertical' | 'horizontal';
  class?: string;
  children: Renderable;
}

interface FieldGroupProps
  extends Omit<FieldsetHTMLAttributes<HTMLFieldSetElement>, 'children' | 'class'> {
  /** Names the group for screen readers, too. */
  legend: Renderable;
  description?: Renderable;
  /** What is wrong with the whole group, such as no choice where one is needed. */
  error?: string;
  class?: string;
  children: Renderable;
}

/** The message of a field or a group. The id belongs in `aria-describedby`. */
const ErrorRow = ({ id, text }: { id: string; text: string }): VNode => (
  <div class='ns-field__error-row' data-part='error-row' data-scope='field'>
    <span
      aria-hidden='true'
      class='ns-field__error-icon'
      data-part='error-icon'
      data-scope='field'
    >
      <Icon name='circle-alert' />
    </span>
    <p id={id} class='ns-error-text' data-part='error' data-scope='field'>{text}</p>
  </div>
);

/**
 * Renders a labeled form field wrapper with help and error messaging.
 */
export function FormField({
  label,
  name,
  required = false,
  error,
  helpText,
  counter,
  orientation = 'vertical',
  class: className,
  children,
  ...props
}: FormFieldProps): VNode {
  return (
    <div
      {...props}
      class={cn('ns-field', className)}
      data-part='root'
      data-scope='field'
      data-orientation={orientation}
      data-variant='label'
      data-state={error ? 'invalid' : 'rest'}
    >
      <Label data-part='label' data-scope='field' htmlFor={name} required={required}>{label}</Label>
      <div class='ns-field__control' data-part='control' data-scope='field'>{children}</div>
      {error
        ? <ErrorRow id={`${name}-error`} text={error} />
        : helpText
        ? (
          <p
            id={`${name}-description`}
            class='ns-help-text'
            data-part='description'
            data-scope='field'
          >
            {helpText}
          </p>
        )
        : null}
      {(counter || counter === 0) && (
        <span
          id={`${name}-counter`}
          class='ns-field__counter'
          data-part='counter'
          data-scope='field'
        >
          {counter}
        </span>
      )}
    </div>
  );
}

/**
 * Renders related fields as one native group with a visible legend.
 */
export function FieldGroup(
  {
    legend,
    description,
    error,
    class: className,
    children,
    'aria-describedby': describedBy,
    ...props
  }: FieldGroupProps,
): VNode {
  const id = useId();
  const messages = [description && `${id}-description`, error && `${id}-error`, describedBy]
    .filter(Boolean).join(' ');
  return (
    <fieldset
      {...props}
      aria-describedby={messages || undefined}
      class={cn('ns-field-group', className)}
      data-part='group'
      data-scope='field'
      data-variant='legend'
    >
      <legend class='ns-field-group__legend' data-part='legend' data-scope='field'>{legend}</legend>
      {description
        ? (
          <p
            id={`${id}-description`}
            class='ns-help-text'
            data-part='description'
            data-scope='field'
          >
            {description}
          </p>
        )
        : null}
      {error ? <ErrorRow id={`${id}-error`} text={error} /> : null}
      {children}
    </fieldset>
  );
}

/** Canonical Field name; FormField remains a compatibility export. */
export const Field: typeof FormField = FormField;
