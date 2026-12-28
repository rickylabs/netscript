/**
 * Names of elements and attributes.
 *
 * @module
 */

/** Prefix of every element that A2UI defines. */
export const TAG_PREFIX = 'ui-';

/** Elements that stand for a message instead of a component. */
export const DELETE_TAG = 'ui-delete-surface';
export const CALL_TAG = 'ui-call-function';

/** Type of the only script that a document may hold. */
export const JSON_SCRIPT_TYPE = 'application/json';

/** Tells whether a document may hold an element of this name at all. */
export function isElementName(name: string): boolean {
  return name.startsWith(TAG_PREFIX) || ['body', 'link', 'script', 'template'].includes(name);
}

/** Tells whether a tag can hold an attribute of this name. */
export function isAttributeName(name: string): boolean {
  return /^[\p{XID_Start}_][\p{XID_Continue}-]*$/u.test(name);
}

/** Writes a name in kebab case: `posterUrl` becomes `poster-url`. */
export function toKebab(name: string): string {
  return name
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1-$2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1-$2')
    .toLowerCase();
}

/** Turns a name in kebab case into camel case: `want-response` becomes `wantResponse`. */
export function toCamel(name: string): string {
  return name.replace(/-(\p{L})/gu, (_match, letter: string) => letter.toUpperCase());
}

/** Name of the attribute for an action: `on-submit-action`, or `on-changed` for `onChanged`. */
export function actionAttribute(property: string): string {
  const name = toKebab(property);
  return name.startsWith('on-') ? name : `on-${name}`;
}
