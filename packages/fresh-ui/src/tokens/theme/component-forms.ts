/**
 * Component forms change presentation while keeping the same component and its semantics.
 * The keys are the theme code settings and the suffixes of the data-form-* attributes.
 * An absent setting leaves the component in its preset style.
 *
 * @module
 */

/** Available forms in display and serialization order. */
export const COMPONENT_FORMS = {
  buttons: ['line', 'raised', 'soft', 'lip', 'outline', 'cell', 'under', 'keys'],
  fields: ['box', 'raised', 'sunk', 'inside', 'rows', 'under', 'notch'],
  checks: ['box', 'tint', 'inset', 'round', 'cross', 'pen', 'bracket'],
  switches: ['pill', 'square', 'rocker', 'check', 'segment', 'hair', 'lamp'],
  choices: ['rows', 'cards', 'joined', 'tiles', 'table', 'words', 'invert'],
  tabs: ['box', 'line', 'folder', 'pills', 'cells', 'words', 'keys'],
  badges: ['soft', 'outline', 'dot', 'tag', 'icon', 'bar', 'italic', 'bracket'],
  menus: ['ink', 'inset', 'band', 'tiles', 'sheet', 'index', 'caret'],
  dialogs: ['plain', 'footer', 'band', 'center', 'split', 'page', 'frame'],
  messages: ['dark', 'card', 'block', 'tint', 'bar', 'rule', 'log'],
  paging: ['plain', 'boxes', 'joined', 'round', 'field', 'folio', 'keys'],
  meters: ['thin', 'round', 'thick', 'fat', 'ruler', 'hair', 'blocks'],
  steps: ['bars', 'circles', 'arrows', 'pips', 'cells', 'numerals', 'marks'],
  dates: ['squares', 'range', 'grid', 'rounds', 'load', 'type', 'bars'],
  avatars: ['plain', 'round', 'solid', 'tone', 'serif', 'none'],
  empty: ['text', 'stack', 'dashed', 'disc', 'rows', 'line', 'prompt'],
  focus: ['offset', 'ring', 'edge', 'halo', 'inset', 'line', 'dash'],
} as const;

/** A component group with a choice of forms. */
export type FormName = keyof typeof COMPONENT_FORMS;

/** One optional choice per component group. */
export type ComponentForms = {
  readonly [Name in FormName]?: typeof COMPONENT_FORMS[Name][number];
};

/** Component groups in theme code order. */
export const FORM_NAMES: readonly FormName[] = Object.keys(COMPONENT_FORMS) as FormName[];

/** Rules for the theme code and the JSON document. */
export const FORM_RULES: readonly {
  readonly name: FormName;
  readonly values: readonly string[];
}[] = FORM_NAMES.map((name) => ({ name, values: COMPONENT_FORMS[name] }));

/** Select the forms of an app. Reject unknown values before looking up any stylesheet. */
export function componentForms(settings: ComponentForms): ComponentForms {
  return Object.fromEntries(FORM_RULES.flatMap(({ name, values }) => {
    const value = settings[name];
    if (value === undefined) return [];
    if (!values.includes(value)) {
      throw new Error(`Invalid --${name} "${value}". Choose one of ${values.join(', ')}.`);
    }
    return [[name, value]];
  }));
}
