/**
 * `@netscript/fresh/ai/sandbox` — hardened two-origin MCP Apps sandbox proxy, server-held
 * invocation grants, and A2UI v1.0 action/approval handlers.
 *
 * Keeps the server-only sandbox and security runtime cleanly separated from the browser-safe
 * `@netscript/fresh/ai` chat projection surface.
 *
 * @module
 */

export { A2UI_PROTOCOL_VERSION } from '@netscript/ai/a2ui';
export type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiAgentFunctionRegistration,
  A2uiCallerBinding,
  A2uiCheckRule,
  A2uiChildList,
  A2uiComponentNode,
  A2uiDataBinding,
  A2uiDynamicBoolean,
  A2uiDynamicString,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiExtensions,
  A2uiFunctionAction,
  A2uiFunctionAllowedCaller,
  A2uiFunctionCall,
  A2uiFunctionError,
  A2uiFunctionResponse,
  A2uiGenericErrorPayload,
  A2uiRendererEventResult,
  A2uiStructuredErrorPayload,
  A2uiTemplateChildList,
  ActionMessage,
  AgentFunctionResponseMessage,
  AgentToRendererMessage,
  CallRendererFunctionMessage,
  CreateSurfaceMessage,
  DeleteSurfaceMessage,
  ErrorMessage,
  RendererFunctionCalls,
  RendererToAgentMessageProcessor,
  UpdateComponentsMessage,
  UpdateDataModelMessage,
} from '@netscript/ai/a2ui';
export type { McpUiResourceCsp, McpUiResourcePermissionsInput } from '@netscript/ai/mcp-apps';

export {
  createMcpAppCallHandler,
  type McpAppCallAttributes,
  type McpAppCallAttributeValue,
  type McpAppCallClientPool,
  type McpAppCallDelegatedClient,
  type McpAppCallHandlerOptions,
  type McpAppCallResourceResult,
  type McpAppCallServerClient,
  type McpAppCallSpan,
  type McpAppCallSpanKind,
  type McpAppCallSpanOptions,
  type McpAppCallToolDescriptor,
  type McpAppCallToolResult,
  type McpAppCallTraceContext,
  type McpAppCallTracer,
  type McpAppResolveClientContext,
} from './mcp-app-call-handler.ts';
export {
  createMcpSandboxHandler,
  type McpSandboxDirectResourceOptions,
  type McpSandboxHandlerOptions,
  type McpSandboxProxyOptions,
  type McpSandboxResolvedResource,
} from './mcp-sandbox-handler.ts';
export {
  canonicalizeForHash,
  computeCanonicalArgsHash,
  DEFAULT_MAX_JSON_BODY_BYTES,
  type SandboxAuthorizeHook,
  type SandboxAuthorizeResult,
  type SandboxCsrfOptions,
  type SandboxPrincipal,
} from './sandbox-handlers/security-guards.ts';
export {
  createInMemoryMcpAppGrantStore,
  type InMemoryMcpAppGrantStoreOptions,
  type McpAppGrantStore,
  type McpAppInvocationGrant,
  type MintMcpAppGrantInput,
  mintMcpAppInvocationGrant,
  signMcpAppGrantToken,
  verifyMcpAppGrantToken,
} from './sandbox-handlers/mcp-app-grants.ts';
export {
  type A2uiActionCapabilityCheck,
  type A2uiApprovalIntent,
  type A2uiApprovalIntentConsumeRequest,
  type A2uiApprovalIntentConsumeResult,
  type A2uiApprovalIntentRejectReason,
  type A2uiApprovalIntentStore,
  type A2uiFunctionCapabilityCheck,
  type A2uiPendingFunctionCallCheck,
  type A2uiPendingFunctionCallRecord,
  type A2uiSurfaceCapabilityLedger,
  type A2uiSurfaceCapabilityRecord,
  type A2uiSurfaceOwnershipCheck,
  createInMemoryA2uiCapabilityLedger,
  createInMemoryApprovalIntentStore,
  mintA2uiApprovalIntent,
  type MintA2uiApprovalIntentInput,
} from './sandbox-handlers/a2ui-capability-ledger.ts';
export {
  type A2uiActionHandlerOptions,
  type A2uiResolvedApprovalRequest,
  createA2uiActionHandler,
} from './sandbox-handlers/a2ui-action-handler.ts';
