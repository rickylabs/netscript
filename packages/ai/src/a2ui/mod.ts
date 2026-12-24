/**
 * @module @netscript/ai/a2ui
 *
 * Zero-runtime-dependency, browser-safe **A2UI v1.0** protocol core for NetScript (RFC 0014):
 *
 * - Normative A2UI `"1.0"` wire types and hand-written `StandardSchemaV1` validators (all 6
 *   agent-to-renderer and 4 renderer-to-agent arms, single surface `catalogId` + `@catalogId`
 *   overrides, capabilities).
 * - Stateful {@link createA2uiSurfaceStore} supporting delayed `root` arrival, forward child
 *   references, RFC 6901 escaped JSON Pointers (`~0`, `~1`), nested template scopes, and explicit
 *   `null` deletion.
 * - Official Basic Catalog v1.0 (18 component schemas + 14 standard functions with ReDoS safety,
 *   `allowedCallers`, and `requiresUserActivation`).
 * - {@link createOriginCheckedLinkPolicy}, {@link assertNoUnredactedSecrets}, and
 *   {@link createRendererToAgentProcessor} / {@link createRendererFunctionCalls}.
 *
 * @example Create a surface store, evaluate bindings, and apply explicit null deletion
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, createA2uiSurfaceStore } from '@netscript/ai/a2ui';
 *
 * const store = createA2uiSurfaceStore();
 * store.processMessage({
 *   version: '1.0',
 *   createSurface: {
 *     surfaceId: 'status-1',
 *     catalogId: A2UI_BASIC_CATALOG_ID,
 *     components: [{ id: 'root', component: 'Text', text: { '@path': '/label' }, variant: 'body' }],
 *     dataModel: { label: 'Healthy', transient: 'remove-me' },
 *   },
 * });
 * store.processMessage({
 *   version: '1.0',
 *   updateDataModel: { surfaceId: 'status-1', path: '/transient', value: null },
 * });
 * store.evaluateDynamicValue('status-1', { '@path': '/label' }); // "Healthy"
 * ```
 */

export {
  A2UI_BASIC_CATALOG_ID,
  A2UI_EXTENSION_URI,
  A2UI_PROTOCOL_VERSION,
  A2UI_RESERVED_EXTENSION_PREFIX,
  isValidUax31Identifier,
  UAX31_IDENTIFIER_PATTERN,
} from './domain/types.ts';
export type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiAgentCapabilities,
  A2uiCatalogDefinition,
  A2uiCheckRule,
  A2uiChildList,
  A2uiComponentNode,
  A2uiComponentSchema,
  A2uiDataBinding,
  A2uiDynamicBoolean,
  A2uiDynamicNumber,
  A2uiDynamicString,
  A2uiDynamicStringList,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiExtensions,
  A2uiFunctionAction,
  A2uiFunctionAllowedCaller,
  A2uiFunctionCall,
  A2uiFunctionError,
  A2uiFunctionResponse,
  A2uiFunctionReturnType,
  A2uiFunctionSchema,
  A2uiRendererCapabilities,
  A2uiTemplateChildList,
  A2uiValidationResult,
} from './domain/types.ts';
export type {
  A2uiGenericErrorPayload,
  A2uiStructuredErrorPayload,
  ActionMessage,
  AgentFunctionResponseMessage,
  AgentToRendererMessage,
  CallAgentFunctionMessage,
  CallRendererFunctionMessage,
  CreateSurfaceMessage,
  DeleteSurfaceMessage,
  ErrorMessage,
  RendererFunctionResponseMessage,
  RendererToAgentMessage,
  UpdateComponentsMessage,
  UpdateDataModelMessage,
} from './domain/messages.ts';
export type { A2uiValidationIssue } from './domain/schema/primitives.ts';
export {
  agentCapabilitiesSchema,
  readRendererCapabilities,
  rendererCapabilitiesSchema,
} from './domain/capabilities-schema.ts';
export {
  agentToRendererMessageSchema,
  parseAgentToRendererMessage,
} from './domain/agent-message-schema.ts';
export {
  parseRendererToAgentMessage,
  rendererToAgentMessageSchema,
} from './domain/renderer-message-schema.ts';
export {
  type A2uiDataScope,
  decodeJsonPointerSegment,
  encodeJsonPointerSegment,
  parseJsonPointer,
  resolveJsonPointer,
} from './domain/json-pointer.ts';
export { applyDataModelUpdate } from './domain/schema/data-model.ts';
export {
  assertNoUnredactedSecrets,
  type ConcreteRedactedSecretHandle,
  createOriginCheckedLinkPolicy,
  isRedactedSecretHandle,
  type LinkPolicyDecision,
  type LinkPolicyEvaluationInput,
  type LinkProvenanceSource,
  type LinkRejectionReason,
  type OriginCheckedLinkPolicy,
  type OriginCheckedLinkPolicyOptions,
  type SecretGuardOptions,
  type StructuralRedactedSecretHandle,
} from './domain/security.ts';
export {
  BASIC_CATALOG_COMPONENTS,
  BASIC_CATALOG_DEFINITION,
  BASIC_CATALOG_FUNCTIONS,
} from './domain/basic-catalog.ts';
export {
  type A2uiFunctionEvalContext,
  type BasicCatalogFunctionRuntime,
  type BasicCatalogFunctionRuntimeOptions,
  createBasicCatalogFunctionRuntime,
} from './domain/basic-functions.ts';
export {
  type A2uiCatalogFunctionHandler,
  type A2uiProcessResult,
  type A2uiSurfaceState,
  type A2uiSurfaceStore,
  type A2uiSurfaceStoreListener,
  type A2uiSurfaceStoreOptions,
  createA2uiSurfaceStore,
} from './application/surface-store.ts';
export {
  type A2uiAgentFunctionRegistration,
  type A2uiCallerBinding,
  A2uiFunctionCallError,
  type A2uiRendererEventResult,
  createRendererFunctionCalls,
  createRendererToAgentProcessor,
  type RendererFunctionCalls,
  type RendererFunctionCallsOptions,
  type RendererToAgentMessageProcessor,
  type RendererToAgentProcessorOptions,
} from './application/renderer-to-agent.ts';
