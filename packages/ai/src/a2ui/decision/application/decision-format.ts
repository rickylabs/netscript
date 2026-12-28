/**
 * Inference format in which a model names a screen and gives the values that it shows.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { assertClosedCatalogMessages } from '../../inference/application/assert-messages.ts';
import { stripMarkdownFences } from '../../inference/application/markdown-fences.ts';
import { A2uiInferenceError } from '../../inference/domain/errors.ts';
import {
  type A2uiInferenceFormat,
  type A2uiInferenceFormatFactory,
  stripBlockTags,
} from '../../inference/domain/format.ts';
import {
  createJsonBlockScanner,
  isCompleteJsonBlock,
  parseJsonBlock,
} from '../../inference/domain/json-block.ts';
import { type A2uiScreen, isScreenAvailable } from '../domain/screen.ts';
import { type A2uiSlot, type A2uiSlotField, DEFAULT_MAX_ITEMS } from '../domain/slots.ts';
import {
  compileScreenBlock,
  decompileScreens,
  indexScreens,
  type ScreenIndex,
} from './screen-notation.ts';

/** Options of {@link createDecisionInferenceFormat}. */
export interface A2uiDecisionFormatOptions {
  /** The screens that a model can choose. */
  readonly screens: readonly A2uiScreen[];
}

const RULES = [
  '## A2UI v1.0 Output Format (Screens)',
  'To show a screen, write one JSON object between `<a2ui>` and `</a2ui>`, without a code fence. ' +
  'Text outside the tags is shown as text. Use only the screens and slots listed below, and only ' +
  'values that you know.',
  '- `{"screen":"…","slots":{…}}` shows a screen. Leave out an optional slot without a value. ' +
  '`"surfaceId":"…"` gives the screen a name of its own, for example to show it twice.',
  '- `"update":true` changes the given slots of a screen that is already there. `null` empties an ' +
  'optional slot.',
  '- `{"surfaceId":"…","delete":true}` removes a screen.',
] as const;

function describeField(field: A2uiSlotField): string {
  if (field.type === 'choice') {
    return field.options.map((option) => JSON.stringify(option)).join('|');
  }
  if (field.type !== 'number') return field.type;
  const limits = [
    field.min === undefined ? '' : ` from ${field.min}`,
    field.max === undefined ? '' : ` to ${field.max}`,
  ];
  return `number${limits.join('')}`;
}

function describeSlot(name: string, slot: A2uiSlot): string {
  const type = slot.type === 'list'
    ? `list of {${
      Object.entries(slot.fields).map(([key, field]) => `${key}: ${describeField(field)}`).join(
        ', ',
      )
    }}, at most ${slot.maxItems ?? DEFAULT_MAX_ITEMS}`
    : describeField(slot);
  const description = slot.description ? `. ${slot.description}` : '';
  return `  - ${name}${slot.required ? '' : '?'}: ${type}${description}`;
}

function writePrompt(
  screens: ScreenIndex,
  examples: readonly (readonly AgentToRendererMessage[])[],
): string {
  // Without a screen there is nothing to teach, and the model answers with text.
  if (screens.size === 0) return '';
  const lines: string[] = [...RULES, '\n### Screens (`?` marks an optional slot)'];
  for (const { id, description, slots } of screens.values()) {
    lines.push(
      `- ${id}: ${description}`,
      ...Object.entries(slots).map(([name, slot]) => describeSlot(name, slot)),
    );
  }
  if (examples.length > 0) lines.push('\n### Examples');
  for (const example of examples) lines.push(`<a2ui>\n${writeBlock(example, screens)}\n</a2ui>`);
  return lines.join('\n');
}

function writeBlock(messages: readonly AgentToRendererMessage[], screens: ScreenIndex): string {
  const entries = decompileScreens(messages, screens);
  return JSON.stringify(entries.length === 1 ? entries[0] : entries);
}

function compileSource(source: string, screens: ScreenIndex): readonly AgentToRendererMessage[] {
  const json = parseJsonBlock(stripMarkdownFences(stripBlockTags(source)));
  if (!json.ok) {
    throw new A2uiInferenceError('parse', 'The block is not valid JSON.', {
      code: 'A2UI_DECISION_PARSE_ERROR',
      ...json.position,
    });
  }
  return compileScreenBlock(json.value, screens);
}

/**
 * Creates the format in which a model chooses one of your screens.
 *
 * The prompt lists the screens instead of a catalog, so it stays short, and the model writes values
 * and no layout. A screen whose catalogs are not all active is left out.
 *
 * @example Let a model answer with a screen
 * ```ts
 * import { BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { createDecisionInferenceFormat, defineA2uiScreen } from '@netscript/ai/a2ui/decision';
 *
 * const greeting = defineA2uiScreen({
 *   id: 'greeting',
 *   description: 'Greets a person by name.',
 *   slots: { name: { type: 'text', required: true } },
 *   components: [{ id: 'root', component: 'Text', text: { '@path': '/name' } }],
 * });
 *
 * const format = createDecisionInferenceFormat({ screens: [greeting] })([BASIC_CATALOG_DEFINITION]);
 * format.compile('{"screen":"greeting","slots":{"name":"Ada"}}').length; // 1
 * ```
 */
export function createDecisionInferenceFormat(
  { screens }: A2uiDecisionFormatOptions,
): A2uiInferenceFormatFactory {
  const all = indexScreens(screens);
  return (catalogs: readonly A2uiCatalogDefinition[]): A2uiInferenceFormat => {
    const available: ScreenIndex = new Map(
      [...all].filter(([, screen]) => isScreenAvailable(screen, catalogs)),
    );
    return {
      name: 'decision-model',
      catalogs,
      compile(source) {
        const messages = compileSource(source, available);
        assertClosedCatalogMessages(messages, catalogs);
        return messages;
      },
      promptSnippet: (examples = []) => writePrompt(available, examples),
      decompile: (messages) => writeBlock(messages, available),
      isComplete: isCompleteJsonBlock,
      createBlockScanner: createJsonBlockScanner,
    };
  };
}
