/**
 * Checkable & interactive form input bindings for A2UI Basic Catalog v1.0.
 *
 * @module
 */

import { h } from 'preact';
import { A2UI_BASIC_CATALOG_ID } from '@netscript/ai/a2ui';
import type {
  A2uiComponentRegistryEntry,
  A2uiComponentRenderer,
} from '../domain/registry-types.ts';
import {
  asA2uiAction,
  extractAccessibilityProps,
  readCheckRules,
  readNumberValue,
  readTextValue,
  renderCheckMessages,
  weightStyle,
} from './render-helpers.ts';

const dp = (s: string, p: string, x?: Record<string, unknown>) => ({
  'data-scope': s,
  'data-part': p,
  ...x,
});
const BTN_VARIANTS: Readonly<Record<string, string>> = {
  primary: 'primary',
  borderless: 'ghost',
  ghost: 'ghost',
  destructive: 'destructive',
  danger: 'destructive',
  secondary: 'secondary',
};

const renderButton: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' && Object.hasOwn(BTN_VARIANTS, props.variant)
    ? BTN_VARIANTS[props.variant]!
    : 'outline';
  const action = asA2uiAction(props.action);
  const chk = ctx.evaluateChecks(readCheckRules(ctx.node));
  return h(
    'div',
    { class: 'ns-a2ui-button-wrap', style: weightStyle(props.weight) },
    h(
      'button',
      {
        type: 'button',
        class: 'ns-btn ns-a2ui-button',
        ...dp('button', 'root', {
          'data-a2ui-component': 'Button',
          'data-variant': variant,
          'data-size': 'md',
          'data-state': chk.valid ? 'rest' : 'disabled',
        }),
        disabled: !chk.valid,
        onClick: (e: Event) => {
          if (chk.valid) void ctx.dispatchAction(action, e);
        },
        ...extractAccessibilityProps(ctx),
      },
      h('span', dp('button', 'label'), ctx.renderChild(props.child)),
    ),
    renderCheckMessages(chk.messages, ctx.node.id),
  );
};

const renderTextField: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const value = readTextValue(ctx.readDynamicValue(props.value));
  const placeholder = readTextValue(ctx.readDynamicValue(props.placeholder)) || undefined;
  const variant = typeof props.variant === 'string' ? props.variant : 'shortText';
  const chk = ctx.evaluateChecks(readCheckRules(ctx.node));
  const id = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const onInput = (e: Event): void => {
    const el = e.currentTarget as HTMLInputElement | HTMLTextAreaElement | null;
    if (el) ctx.writeBoundValue(props.value, el.value);
  };
  const invalid = !chk.valid ? 'true' : undefined;
  const control = variant === 'longText'
    ? h('textarea', {
      id,
      class: 'ns-textarea ns-a2ui-textfield__input',
      ...dp('textarea', 'root'),
      value,
      placeholder,
      'aria-invalid': invalid,
      onInput,
      ...extractAccessibilityProps(ctx),
    })
    : h('input', {
      id,
      type: variant === 'obscured' ? 'password' : variant === 'number' ? 'number' : 'text',
      class: 'ns-input ns-a2ui-textfield__input',
      ...dp('input', 'root', { 'data-size': 'md' }),
      value,
      placeholder,
      'aria-invalid': invalid,
      onInput,
      ...extractAccessibilityProps(ctx),
    });
  return h(
    'div',
    {
      class: 'ns-field ns-a2ui-textfield',
      ...dp('form-field', 'root', { 'data-a2ui-component': 'TextField', 'data-variant': variant }),
      style: weightStyle(props.weight),
    },
    label ? h('label', { for: id, class: 'ns-label', ...dp('label', 'root') }, label) : null,
    control,
    renderCheckMessages(chk.messages, id),
  );
};

const renderCheckBox: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const checked = Boolean(ctx.readDynamicValue(props.value));
  const chk = ctx.evaluateChecks(readCheckRules(ctx.node));
  const id = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  return h(
    'div',
    {
      class: 'ns-a2ui-checkbox',
      'data-a2ui-component': 'CheckBox',
      style: weightStyle(props.weight),
    },
    h(
      'label',
      {
        for: id,
        class: 'ns-choice ns-a2ui-checkbox__label',
        ...dp('checkbox', 'root', {
          'data-checked': checked ? 'true' : 'false',
          'data-invalid': !chk.valid ? 'true' : undefined,
        }),
      },
      h(
        'span',
        { class: 'ns-choice__control' },
        h('input', {
          id,
          type: 'checkbox',
          class: 'ns-checkbox',
          ...dp('checkbox', 'control'),
          checked,
          'aria-invalid': !chk.valid ? 'true' : undefined,
          onChange: (e: Event) => {
            const el = e.currentTarget as HTMLInputElement | null;
            if (el) ctx.writeBoundValue(props.value, el.checked);
          },
          ...extractAccessibilityProps(ctx),
        }),
        h('span', {
          class: 'ns-checkbox__indicator',
          ...dp('checkbox', 'indicator', { 'aria-hidden': 'true' }),
        }, '✓'),
      ),
      h('span', { class: 'ns-choice__body' }, h('span', { class: 'ns-choice__label' }, label)),
    ),
    renderCheckMessages(chk.messages, id),
  );
};

const renderChoicePicker: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const rawSel = ctx.readDynamicValue(props.value);
  const selected = new Set<string>(
    Array.isArray(rawSel) ? rawSel.filter((x): x is string => typeof x === 'string') : [],
  );
  const options = Array.isArray(props.options)
    ? (props.options as readonly { readonly label?: unknown; readonly value?: unknown }[])
    : [];
  const multiple = props.variant !== 'mutuallyExclusive';
  const chk = ctx.evaluateChecks(readCheckRules(ctx.node));
  const id = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const toggle = (v: string): void => {
    if (!multiple) {
      ctx.writeBoundValue(props.value, [v]);
      return;
    }
    const next = new Set(selected);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    ctx.writeBoundValue(props.value, [...next]);
  };
  return h(
    'fieldset',
    {
      class: 'ns-a2ui-choice-picker',
      'data-a2ui-component': 'ChoicePicker',
      'data-variant': multiple ? 'multipleSelection' : 'mutuallyExclusive',
      style: weightStyle(props.weight),
      ...extractAccessibilityProps(ctx),
    },
    label ? h('legend', { class: 'ns-label' }, label) : null,
    options.map((opt, idx) => {
      const val = readTextValue(opt.value);
      return h(
        'label',
        { key: val || idx, class: 'ns-a2ui-choice-picker__option' },
        h('input', {
          type: multiple ? 'checkbox' : 'radio',
          name: id,
          value: val,
          checked: selected.has(val),
          onChange: () => toggle(val),
        }),
        h('span', null, readTextValue(ctx.readDynamicValue(opt.label)) || val),
      );
    }),
    renderCheckMessages(chk.messages, id),
  );
};

const renderSlider: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const min = readNumberValue(props.min, 0);
  const max = readNumberValue(props.max, 100);
  const value = readNumberValue(ctx.readDynamicValue(props.value), min);
  const step = typeof props.steps === 'number' && props.steps > 0
    ? (max - min) / props.steps
    : undefined;
  const chk = ctx.evaluateChecks(readCheckRules(ctx.node));
  const id = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  return h(
    'div',
    {
      class: 'ns-field ns-a2ui-slider',
      ...dp('form-field', 'root', { 'data-a2ui-component': 'Slider' }),
      style: weightStyle(props.weight),
    },
    h(
      'div',
      { class: 'ns-a2ui-slider__head' },
      label ? h('label', { for: id, class: 'ns-label', ...dp('label', 'root') }, label) : null,
      h('output', { for: id, class: 'ns-a2ui-slider__value' }, String(value)),
    ),
    h('input', {
      id,
      type: 'range',
      class: 'ns-a2ui-slider__input',
      min,
      max,
      step,
      value,
      'aria-invalid': !chk.valid ? 'true' : undefined,
      onInput: (e: Event) => {
        const el = e.currentTarget as HTMLInputElement | null;
        if (el) ctx.writeBoundValue(props.value, Number(el.value));
      },
      ...extractAccessibilityProps(ctx),
    }),
    renderCheckMessages(chk.messages, id),
  );
};

const renderDateTimeInput: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const value = readTextValue(ctx.readDynamicValue(props.value));
  const enableDate = props.enableDate !== false;
  const enableTime = props.enableTime === true;
  const chk = ctx.evaluateChecks(readCheckRules(ctx.node));
  const id = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  return h(
    'div',
    {
      class: 'ns-field ns-a2ui-datetime',
      ...dp('form-field', 'root', { 'data-a2ui-component': 'DateTimeInput' }),
      style: weightStyle(props.weight),
    },
    label ? h('label', { for: id, class: 'ns-label', ...dp('label', 'root') }, label) : null,
    h('input', {
      id,
      type: enableDate && enableTime ? 'datetime-local' : enableTime ? 'time' : 'date',
      class: 'ns-input',
      ...dp('input', 'root', { 'data-size': 'md' }),
      value,
      min: typeof props.min === 'string' ? props.min : undefined,
      max: typeof props.max === 'string' ? props.max : undefined,
      'aria-invalid': !chk.valid ? 'true' : undefined,
      onInput: (e: Event) => {
        const el = e.currentTarget as HTMLInputElement | null;
        if (el) ctx.writeBoundValue(props.value, el.value);
      },
      ...extractAccessibilityProps(ctx),
    }),
    renderCheckMessages(chk.messages, id),
  );
};

/** Registry entries for the 6 interactive/checkable Basic Catalog v1.0 components. */
export const BASIC_INPUT_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] = Object.freeze([
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Button', renderer: renderButton },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'TextField', renderer: renderTextField },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'CheckBox', renderer: renderCheckBox },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'ChoicePicker', renderer: renderChoicePicker },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Slider', renderer: renderSlider },
  {
    catalogId: A2UI_BASIC_CATALOG_ID,
    componentName: 'DateTimeInput',
    renderer: renderDateTimeInput,
  },
]);
