import type { FormName } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';

/** Select the real example from the Components screen. Keep the keyboard in the builder. */
const EXAMPLE: Readonly<Record<FormName, string>> = {
  buttons: ".ns-card__footer .ns-btn[data-variant='outline']",
  fields: '.ns-field',
  checks: ".ns-choice[data-scope='checkbox']",
  switches: ".ns-choice[data-scope='switch']",
  choices: '.ns-radio-group',
  tabs: '.ns-toggle-group',
  badges: '.ns-badge',
  menus: '.shop-still-menu .ns-menu-items__content',
  dialogs: '.ns-alert-dialog',
  messages: '.ns-inline-notice',
  paging: '.ns-pagination',
  meters: '.ns-progress',
  steps: '.ns-stepper',
  dates: '.ns-calendar',
  avatars: '.ns-avatar',
  empty: '.ns-empty-state',
  focus: '.shop-states .ns-btn',
};

export function example(page: Document, name: string): HTMLElement | null {
  if (!Object.hasOwn(EXAMPLE, name)) return null;
  return page.querySelector('.shop-grid .shop-widget ' + EXAMPLE[name as FormName]);
}
