/**
 * @module @netscript/ai/a2ui/decision
 *
 * A2UI screens that an application has built, for a model to choose. The model names a screen and
 * its values, and never writes a layout.
 *
 * There are two ways to use them. {@link createDecisionInferenceFormat} lets a language model write
 * a short block with the name of a screen. {@link createA2uiDecisionRouter} asks a decision model
 * closed questions and needs no language model at all. This entry has no runtime dependency and
 * runs in a browser.
 *
 * @example Compile a block that names a screen
 * ```ts
 * import { BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { createDecisionInferenceFormat, defineA2uiScreen } from '@netscript/ai/a2ui/decision';
 *
 * const orderStatus = defineA2uiScreen({
 *   id: 'order-status',
 *   description: 'The state of one order.',
 *   slots: { number: { type: 'text', required: true } },
 *   components: [{ id: 'root', component: 'Text', text: { '@path': '/number' } }],
 * });
 *
 * const format = createDecisionInferenceFormat({ screens: [orderStatus] })([
 *   BASIC_CATALOG_DEFINITION,
 * ]);
 * format.compile('{"screen":"order-status","slots":{"number":"8492"}}').length; // 1
 * ```
 */

export type { A2uiScreen, A2uiScreenDefinition } from './domain/screen.ts';
export type {
  A2uiListSlot,
  A2uiSlot,
  A2uiSlotField,
  A2uiSlots,
  A2uiSlotValue,
  A2uiSlotValues,
} from './domain/slots.ts';
export type {
  A2uiDecisionAnswer,
  A2uiDecisionModel,
  A2uiDecisionOption,
  A2uiDecisionQuestion,
  A2uiDecisionRequest,
} from './ports/decision-model.ts';
export { defineA2uiScreen } from './application/define-screen.ts';
export {
  type A2uiDecisionFormatOptions,
  createDecisionInferenceFormat,
} from './application/decision-format.ts';
export {
  type A2uiDecisionFallbackReason,
  type A2uiDecisionOutcome,
  type A2uiDecisionRouter,
  type A2uiDecisionRouteRequest,
  type A2uiDecisionRouterOptions,
  createA2uiDecisionRouter,
} from './application/router.ts';
