/**
 * @module @netscript/ai/a2ui/agent
 *
 * A2UI surfaces from an agent loop. {@link withA2uiOutput} wraps an agent for one request, with any
 * inference format, and passes the run through as plain text when the renderer does not support
 * A2UI. This entry has no runtime dependency.
 *
 * @example Choose a format for each screen of an application
 * ```ts
 * import { type A2uiRendererCapabilities, BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { withA2uiOutput } from '@netscript/ai/a2ui/agent';
 * import {
 *   createDirectJsonInferenceFormat,
 *   createExpressInferenceFormat,
 * } from '@netscript/ai/a2ui/express';
 * import type { A2uiInferenceFormatFactory } from '@netscript/ai/a2ui/inference';
 * import type { AgentLoop } from '@netscript/ai/agent';
 *
 * declare const agent: AgentLoop;
 * declare const capabilities: A2uiRendererCapabilities | undefined;
 *
 * const formats: Record<string, A2uiInferenceFormatFactory> = {
 *   chat: createExpressInferenceFormat,
 *   reports: createDirectJsonInferenceFormat,
 * };
 *
 * function agentFor(screen: string): AgentLoop {
 *   const format = Object.hasOwn(formats, screen) ? formats[screen]! : createExpressInferenceFormat;
 *   return withA2uiOutput(agent, { catalogs: [BASIC_CATALOG_DEFINITION], format, capabilities });
 * }
 * ```
 */

export { negotiateA2uiCatalogs } from './application/negotiate.ts';
export type {
  A2uiMacroRunContext,
  A2uiOutputMacros,
  A2uiOutputOptions,
  A2uiOutputRoute,
  A2uiOutputRouteContext,
} from './application/options.ts';
export { withA2uiOutput } from './application/with-a2ui-output.ts';
