/**
 * `@netscript/fresh-ui/mcp-apps` — Hardened two-origin MCP Apps (`io.modelcontextprotocol/ui`,
 * `2026-01-26`) Preact host wrapping `@modelcontextprotocol/ext-apps@2.0.4/app-bridge`,
 * A2UI MCP Catalog `McpApp` component binding with fail-closed host-policy intersection,
 * and Tier 3 opt-in `<HtmlWidgetFrame>`.
 *
 * @module
 */

export type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiCheckRule,
  A2uiComponentNode,
  A2uiDataBinding,
  A2uiDataScope,
  A2uiDynamicBoolean,
  A2uiDynamicString,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiFunctionAction,
  A2uiFunctionCall,
  A2uiSurfaceState,
  LinkPolicyDecision,
  LinkPolicyEvaluationInput,
  LinkProvenanceSource,
  LinkRejectionReason,
  OriginCheckedLinkPolicy,
} from '@netscript/ai/a2ui';
export type {
  McpUiDisplayMode,
  McpUiResourceCsp,
  McpUiResourcePermissions,
  McpUiResourcePermissionsInput,
} from '@netscript/ai/mcp-apps';
export {
  MCP_UI_STYLE_VARIABLE_KEYS,
  type McpUiHostStylesBundle,
  type McpUiPresetStyles,
  type McpUiStyleVariableKey,
  type McpUiStyleVariables,
  TOKEN_SCHEMES,
  type TokenScheme,
} from '../../token-config.ts';
export type {
  A2uiCheckEvaluation,
  A2uiComponentRegistryEntry,
  A2uiComponentRenderer,
  A2uiReadonlySignal,
  A2uiRenderChild,
  A2uiRenderChildren,
  A2uiRenderContext,
  A2uiRenderNode,
} from '../a2ui/domain/registry-types.ts';

export {
  type EffectiveMcpAppGrant,
  HTML_WIDGET_DEFAULT_MAX_BYTES,
  type HtmlWidgetFrameProps,
  MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS,
  type McpAppBridgeStatus,
  type McpAppDeclarativeRequest,
  type McpAppDownloadFileRequest,
  type McpAppFrameProps,
  type McpAppGrantDecision,
  type McpAppGrantDenialCode,
  type McpAppHostPolicy,
  type McpAppToolCallRequest,
  type McpAppToolCallResult,
} from './domain/types.ts';

export {
  buildHtmlWidgetSrcdoc,
  HTML_WIDGET_ZERO_NETWORK_CSP,
  type HtmlWidgetSrcdocResult,
} from './domain/html-widget-srcdoc.ts';

export {
  intersectMcpUiCsp,
  intersectMcpUiPermissions,
  resolveEffectiveMcpAppGrant,
  type TwoOriginValidationResult,
  validateTwoOriginSandboxUrl,
} from './domain/policy-intersection.ts';

export {
  type HostMessageEventTarget,
  type McpAppBridgeJsonRpcErrorResponse,
  type McpAppBridgeJsonRpcMessage,
  type McpAppBridgeJsonRpcNotification,
  type McpAppBridgeJsonRpcRequest,
  type McpAppBridgeJsonRpcResultResponse,
  OriginCheckedPostMessageTransport,
  type OriginCheckedTransportOptions,
  type PostMessageWindowTarget,
  type TransportRejectionEvent,
} from './adapters/origin-checked-transport.ts';

export {
  computeMcpAppFrameAttributes,
  MCP_APP_INNER_GUEST_SANDBOX,
  MCP_APP_OUTER_PROXY_SANDBOX,
  McpAppFrame,
  type McpAppFrameIframeAttributes,
} from './presentation/McpAppFrame.tsx';

export { HtmlWidgetFrame } from './presentation/HtmlWidgetFrame.tsx';
export { createMcpAppComponent } from './presentation/create-mcp-app-component.tsx';
