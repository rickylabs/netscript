/**
 * Checkable & interactive form input bindings for A2UI Basic Catalog v1.0
 * (`Button`, `TextField`, `CheckBox`, `ChoicePicker`, `Slider`, `DateTimeInput`).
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

const renderButton: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' ? props.variant : 'default';
  const action = asA2uiAction(props.action);
  const checkResult = ctx.evaluateChecks(readCheckRules(ctx.node));
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    { class: 'ns-a2ui-button-wrap', style: weightStyle(props.weight) },
    h(
      'button',
      {
        type: 'button',
        class: 'ns-button ns-a2ui-button',
        'data-a2ui-component': 'Button',
        'data-variant': variant,
        disabled: !checkResult.valid,
        onClick: (event: Event) => {
          if (checkResult.valid) {
            void ctx.dispatchAction(action, event);
          }
        },
        ...aria,
      },
      ctx.renderChild(props.child),
    ),
    renderCheckMessages(checkResult.messages, ctx.node.id),
  );
};

const renderTextField: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const value = readTextValue(ctx.readDynamicValue(props.value));
  const placeholder = readTextValue(ctx.readDynamicValue(props.placeholder));
  const variant = typeof props.variant === 'string' ? props.variant : 'shortText';
  const checkResult = ctx.evaluateChecks(readCheckRules(ctx.node));
  const inputId = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const aria = extractAccessibilityProps(ctx);
  const onInput = (event: Event): void => {
    const target = event.currentTarget as HTMLInputElement | HTMLTextAreaElement | null;
    if (target) ctx.writeBoundValue(props.value, target.value);
  };
  const inputType = variant === 'obscured' ? 'password' : variant === 'number' ? 'number' : 'text';
  const control = variant === 'longText'
    ? h('textarea', {
      id: inputId,
      class: 'ns-textarea ns-a2ui-textfield__input',
      value,
      placeholder: placeholder || undefined,
      'aria-invalid': !checkResult.valid ? 'true' : undefined,
      onInput,
      ...aria,
    })
    : h('input', {
      id: inputId,
      type: inputType,
      class: 'ns-input ns-a2ui-textfield__input',
      value,
      placeholder: placeholder || undefined,
      'aria-invalid': !checkResult.valid ? 'true' : undefined,
      onInput,
      ...aria,
    });
  return h(
    'div',
    {
      class: 'ns-field ns-a2ui-textfield',
      'data-a2ui-component': 'TextField',
      'data-variant': variant,
      style: weightStyle(props.weight),
    },
    label ? h('label', { for: inputId, class: 'ns-label' }, label) : null,
    control,
    renderCheckMessages(checkResult.messages, inputId),
  );
};

const renderCheckBox: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const checked = Boolean(ctx.readDynamicValue(props.value));
  const checkResult = ctx.evaluateChecks(readCheckRules(ctx.node));
  const inputId = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-a2ui-checkbox',
      'data-a2ui-component': 'CheckBox',
      style: weightStyle(props.weight),
    },
    h(
      'label',
      { for: inputId, class: 'ns-a2ui-checkbox__label' },
      h('input', {
        id: inputId,
        type: 'checkbox',
        checked,
        'aria-invalid': !checkResult.valid ? 'true' : undefined,
        onChange: (event: Event) => {
          const target = event.currentTarget as HTMLInputElement | null;
          if (target) ctx.writeBoundValue(props.value, target.checked);
        },
        ...aria,
      }),
      h('span', null, label),
    ),
    renderCheckMessages(checkResult.messages, inputId),
  );
};

const renderChoicePicker: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const rawSelected = ctx.readDynamicValue(props.value);
  const selected = new Set<string>(
    Array.isArray(rawSelected) ? rawSelected.filter((x): x is string => typeof x === 'string') : [],
  );
  const options = Array.isArray(props.options)
    ? (props.options as readonly { readonly label?: unknown; readonly value?: unknown }[])
    : [];
  const multiple = props.variant !== 'mutuallyExclusive';
  const checkResult = ctx.evaluateChecks(readCheckRules(ctx.node));
  const inputId = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const aria = extractAccessibilityProps(ctx);

  const toggle = (optionValue: string): void => {
    if (multiple) {
      const next = new Set(selected);
      if (next.has(optionValue)) next.delete(optionValue);
      else next.add(optionValue);
      ctx.writeBoundValue(props.value, [...next]);
    } else {
      ctx.writeBoundValue(props.value, [optionValue]);
    }
  };

  return h(
    'fieldset',
    {
      class: 'ns-a2ui-choice-picker',
      'data-a2ui-component': 'ChoicePicker',
      'data-variant': multiple ? 'multipleSelection' : 'mutuallyExclusive',
      style: weightStyle(props.weight),
      ...aria,
    },
    label ? h('legend', { class: 'ns-label' }, label) : null,
    options.map((opt, index) => {
      const optVal = readTextValue(opt.value);
      const optLabel = readTextValue(ctx.readDynamicValue(opt.label)) || optVal;
      const checked = selected.has(optVal);
      return h(
        'label',
        { key: optVal || index, class: 'ns-a2ui-choice-picker__option' },
        h('input', {
          type: multiple ? 'checkbox' : 'radio',
          name: inputId,
          value: optVal,
          checked,
          onChange: () => toggle(optVal),
        }),
        h('span', null, optLabel),
      );
    }),
    renderCheckMessages(checkResult.messages, inputId),
  );
};

const renderSlider: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const min = readNumberValue(props.min, 0);
  const max = readNumberValue(props.max, 100);
  const value = readNumberValue(ctx.readDynamicValue(props.value), min);
  const steps = typeof props.steps === 'number' && props.steps > 0
    ? (max - min) / props.steps
    : undefined;
  const checkResult = ctx.evaluateChecks(readCheckRules(ctx.node));
  const inputId = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-a2ui-slider',
      'data-a2ui-component': 'Slider',
      style: weightStyle(props.weight),
    },
    label ? h('label', { for: inputId, class: 'ns-label' }, label) : null,
    h('input', {
      id: inputId,
      type: 'range',
      min,
      max,
      step: steps,
      value,
      'aria-invalid': !checkResult.valid ? 'true' : undefined,
      onInput: (event: Event) => {
        const target = event.currentTarget as HTMLInputElement | null;
        if (target) ctx.writeBoundValue(props.value, Number(target.value));
      },
      ...aria,
    }),
    renderCheckMessages(checkResult.messages, inputId),
  );
};

const renderDateTimeInput: A2uiComponentRenderer = (props, ctx) => {
  const label = readTextValue(ctx.readDynamicValue(props.label));
  const value = readTextValue(ctx.readDynamicValue(props.value));
  const enableDate = props.enableDate !== false;
  const enableTime = props.enableTime === true;
  const inputType = enableDate && enableTime ? 'datetime-local' : enableTime ? 'time' : 'date';
  const checkResult = ctx.evaluateChecks(readCheckRules(ctx.node));
  const inputId = `ns-a2ui-${ctx.surfaceId}-${ctx.node.id}`;
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-a2ui-datetime',
      'data-a2ui-component': 'DateTimeInput',
      style: weightStyle(props.weight),
    },
    label ? h('label', { for: inputId, class: 'ns-label' }, label) : null,
    h('input', {
      id: inputId,
      type: inputType,
      class: 'ns-input',
      value,
      min: typeof props.min === 'string' ? props.min : undefined,
      max: typeof props.max === 'string' ? props.max : undefined,
      'aria-invalid': !checkResult.valid ? 'true' : undefined,
      onInput: (event: Event) => {
        const target = event.currentTarget as HTMLInputElement | null;
        if (target) ctx.writeBoundValue(props.value, target.value);
      },
      ...aria,
    }),
    renderCheckMessages(checkResult.messages, inputId),
  );
};

/** Registry entries for the 6 interactive/checkable Basic Catalog v1.0 components. */
export const BASIC_INPUT_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] = Object.freeze([
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Button', renderer: renderButton },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'TextField', renderer: renderTextField },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'CheckBox', renderer: renderCheckBox },
  {
    catalogId: A2UI_BASIC_CATALOG_ID,
    componentName: 'ChoicePicker',
    renderer: renderChoicePicker,
  },
  { catalogId: A2UI_BASIC_CATALOG_ID, componentName: 'Slider', renderer: renderSlider },
  {
    catalogId: A2UI_BASIC_CATALOG_ID,
    componentName: 'DateTimeInput',
    renderer: renderDateTimeInput,
  },
]);
