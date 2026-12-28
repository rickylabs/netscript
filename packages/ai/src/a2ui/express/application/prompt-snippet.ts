/**
 * Deterministic LLM system-prompt snippet generator for A2UI v1.0 (`express` and `direct-json`).
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import {
  describeCatalogs,
  orderCatalogs,
  sharedCatalogNames,
  SIGNATURE_LEGEND,
} from '../../inference/application/catalog-signatures.ts';
import { ExpressCatalogError } from '../domain/errors.ts';

/** What a prompt says about a format. */
export interface A2uiPrompt {
  /** The format that the prompt teaches. */
  readonly format: 'express' | 'direct-json';
  /** The catalog that the compiler looks a name up in first. */
  readonly defaultCatalogId?: string;
  /** Messages to show as examples. */
  readonly examples?: readonly (readonly AgentToRendererMessage[])[];
  /** Writes an example in the format. */
  readonly write: (messages: readonly AgentToRendererMessage[]) => string;
}

const EXPRESS_RULES = [
  '## A2UI v1.0 Output Format (Express)',
  'Write a user interface between `<a2ui>` and `</a2ui>`, without a code fence. Text outside the ' +
  'tags is shown as text. Use only the components and functions listed below.',
  '- Assign the top component to `root`. Nest the others or give them a name: ' +
  '`root = Parent([first, Other("Text")])`.',
  '- Arguments follow the order of the signatures. Skip an optional one with `_`, or write its ' +
  'name: `size="small"`.',
  '- Strings have double quotes: `"…"`, or `"""…"""` over several lines. Escapes are `\\n`, `\\"` ' +
  'and `\\\\`, and `r"…"` has none. Lists are `[…]` and maps `{key: value}`.',
  '- `$/user/name` reads the data model, and `$/user/name = "Ada"` on a line of its own fills it.',
  '- `_template($/items, row)` repeats the component `row` for every item. Inside it, `$name` ' +
  'reads the item, `$` is the item itself, and `@index()` is its position.',
  '- An action is `Event("save", {id: $/id})`, which the server handles, or a function call.',
  '- `?required("Enter a name")` after the arguments of a component that takes checks validates ' +
  'its value. The last string is the message.',
  '- `surface("orders")` before `root` names a new screen. `surface("orders", update=true)` ' +
  'changes an existing one, and `deleteSurface("orders")` removes it.',
] as const;

const DIRECT_JSON_RULES = [
  '## A2UI v1.0 Output Format (Direct JSON)',
  'Write a user interface as one JSON array of messages between `<a2ui>` and `</a2ui>`, without a ' +
  'code fence. Text outside the tags is shown as text. Use only the components and functions ' +
  'listed below.',
  '- New screen: `{"version":"1.0","createSurface":{"surfaceId":"orders","catalogId":"…",' +
  '"components":[…],"dataModel":{…}}}`.',
  '- Change: `{"version":"1.0","updateComponents":{"surfaceId":"orders","components":[…]}}` or ' +
  '`{"version":"1.0","updateDataModel":{"surfaceId":"orders","path":"/user/name","value":"Ada"}}`.',
  '- Removal: `{"version":"1.0","deleteSurface":{"surfaceId":"orders"}}`.',
  '- A component is `{"id":"title","component":"Name",…}` with its properties beside these keys. ' +
  'The top one has the ID `root`. Children are named by ID.',
  '- `{"@path":"/user/name"}` reads the data model.',
  '- `{"componentId":"row","path":"/items"}` in place of a list of child IDs repeats `row` for ' +
  'every item. Inside it, a path without a leading `/` reads the item.',
  '- `{"@call":"name","args":{…}}` calls a function.',
  '- An action is `{"event":{"name":"save","context":{…}}}` or `{"functionCall":{"@call":…}}`.',
  '- A component that takes checks has `"@checks":[{"condition":{"@call":…},"message":"…"}]`.',
] as const;

/** Tells the model how to choose between catalogs. One catalog needs no such rule. */
function catalogRules(
  catalogs: readonly A2uiCatalogDefinition[],
  format: 'express' | 'direct-json',
): readonly string[] {
  if (catalogs.length < 2) return [];
  const shared = sharedCatalogNames(catalogs);
  const names = shared.length > 0
    ? ` Several catalogs declare ${shared.map((name) => `\`${name}\``).join(', ')}.`
    : '';
  return format === 'express'
    ? [
      `- A name belongs to the first catalog that declares it.${names} Name another catalog with ` +
      '`catalogId="…"` in the call, or with `{catalogId: "…"}` in a check.',
    ]
    : [
      '- A component or a function call that is not from the catalog of its screen names its own ' +
      `with \`"@catalogId"\` or \`"catalogId"\`.${names}`,
    ];
}

/** Writes the part of a system prompt that teaches a format and its catalogs. */
export function writeA2uiPrompt(
  catalogs: readonly A2uiCatalogDefinition[],
  { format, defaultCatalogId, examples = [], write }: A2uiPrompt,
): string {
  if (catalogs.length === 0) {
    throw new ExpressCatalogError(
      'At least one catalog is required for generateA2uiPromptSnippet.',
    );
  }
  const sections: string[] = [
    ...(format === 'express' ? EXPRESS_RULES : DIRECT_JSON_RULES),
    ...catalogRules(catalogs, format),
    SIGNATURE_LEGEND,
    ...describeCatalogs(orderCatalogs(catalogs, defaultCatalogId)),
  ];
  if (examples.length > 0) {
    sections.push('\n### Examples');
    for (const example of examples) sections.push(`<a2ui>\n${write(example)}\n</a2ui>`);
  }
  return sections.join('\n');
}
