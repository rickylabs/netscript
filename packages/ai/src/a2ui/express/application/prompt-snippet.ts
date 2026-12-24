/**
 * Deterministic LLM system-prompt snippet generator for A2UI v1.0 (`express` and `direct-json`).
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import {
  describeCatalogs,
  orderCatalogs,
  sharedCatalogNames,
  SIGNATURE_LEGEND,
} from '../../inference/application/catalog-signatures.ts';
import { ExpressCatalogError } from '../domain/errors.ts';
import type { CompileExpressOptions } from './compiler.ts';
import { decompileToExpress } from './decompiler.ts';

/** Options controlling {@link generateA2uiPromptSnippet}. */
export interface A2uiPromptSnippetOptions {
  /** Target inference format (`'express'` default for token efficiency, or `'direct-json'`). */
  readonly format?: 'express' | 'direct-json';
  /** Optional A2UI message examples translated into the target format. */
  readonly examples?: readonly (readonly AgentToRendererMessage[])[];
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

/**
 * Generate a deterministic system-prompt instruction snippet describing active A2UI v1.0
 * catalogs, components, functions, and syntax rules for an LLM.
 */
export function generateA2uiPromptSnippet(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: A2uiPromptSnippetOptions = {},
): string {
  return writeA2uiPrompt(catalogs, options.format ?? 'express', options.examples);
}

/** Writes the snippet of a format for the options that its compiler uses. */
export function writeA2uiPrompt(
  catalogs: readonly A2uiCatalogDefinition[],
  format: 'express' | 'direct-json',
  examples: readonly (readonly AgentToRendererMessage[])[] = [],
  options: CompileExpressOptions = {},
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
    ...describeCatalogs(orderCatalogs(catalogs, options.defaultCatalogId)),
  ];
  if (examples.length > 0) {
    sections.push('\n### Examples');
    for (const example of examples) {
      const rendered = format === 'express'
        ? decompileToExpress(example, catalogs, options)
        : JSON.stringify(example, null, 2);
      sections.push(`<a2ui>\n${rendered}\n</a2ui>`);
    }
  }
  return sections.join('\n');
}
