/**
 * Public contracts for `@netscript/fresh-ui/mcp-apps`: two-origin `<McpAppFrame>`,
 * fail-closed declarative A2UI `McpApp` host-policy grants, and opt-in Tier 3 `<HtmlWidgetFrame>`.
 *
 * @module
 */

import type { OriginCheckedLinkPolicy } from '@netscript/ai/a2ui';
import type {
  McpUiDisplayMode,
  McpUiResourceCsp,
  McpUiResourcePermissions,
  McpUiResourcePermissionsInput,
} from '@netscript/ai/mcp-apps';
import type { A2uiRenderChildren } from '../../a2ui/domain/registry-types.ts';
import type { McpUiHostStylesBundle, TokenScheme } from '../../../token-config.ts';

/** Default maximum concurrent in-flight JSON-RPC requests accepted from a guest MCP App. */
export const MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS = 32;

/** Default maximum UTF-8 byte size for opt-in Tier 3 `<HtmlWidgetFrame>` documents (32 KiB). */
export const HTML_WIDGET_DEFAULT_MAX_BYTES = 32_768;

/** Lifecycle state reported by {@link McpAppFrame}. */
export type McpAppBridgeStatus =
  | 'waiting-resource'
  | 'mounting'
  | 'proxy-ready'
  | 'initialized'
  | 'error'
  | 'blocked';

/** Tool call input/result shape bridged between a host app and a guest MCP App. */
export interface McpAppToolCallRequest {
  /** Requested MCP tool name. */
  readonly name: string;
  /** Structured arguments supplied by the guest app. */
  readonly arguments?: Readonly<Record<string, unknown>>;
}

/** Normalized MCP tool call result returned to a guest MCP App. */
export interface McpAppToolCallResult {
  /** Standard MCP content blocks. */
  readonly content: readonly Readonly<Record<string, unknown>>[];
  /** Optional typed structured content payload. */
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  /** Optional error flag. */
  readonly isError?: boolean;
}

/** Download request submitted by a guest via `ui/download-file`. */
export interface McpAppDownloadFileRequest {
  /** Requested resource payloads from the guest. */
  readonly contents: readonly Readonly<Record<string, unknown>>[];
}

/** Props accepted by {@link McpAppFrame}. */
export interface McpAppFrameProps {
  /**
   * Dedicated, cookieless two-origin sandbox proxy URL strictly distinct from
   * `window.location.origin` (e.g. `https://sandbox.acme.example/mcp-sandbox`).
   * Fails closed if omitted, invalid, or same-origin with the host page.
   */
  readonly sandboxProxyUrl: string;
  /**
   * Server-fetched HTML document for the MCP App (`text/html;profile=mcp-app`).
   * While `undefined`, `<McpAppFrame>` renders an SSR-safe, never-blank fallback card.
   */
  readonly resourceHtml?: string;
  /** Optional `ui://` resource URI associated with this frame (used for stable key identity). */
  readonly resourceUri?: string;
  /** Resource-level `_meta.ui.csp` allowlist (re-sanitized before forwarding to the proxy). */
  readonly csp?: McpUiResourceCsp;
  /** Resource-level `_meta.ui.permissions` (normalized and intersected with deny-all default). */
  readonly permissions?: McpUiResourcePermissionsInput;
  /** Active Fresh-UI theme preset name (defaults to `'studio-utility'`). */
  readonly theme?: string;
  /** Active color scheme (`'light' | 'dark'`, defaults to `'light'`). */
  readonly colorScheme?: TokenScheme;
  /** Optional custom `mcp-ui-styles.json` bundle resolved instead of the bundled preset corpus. */
  readonly customStylesBundle?: McpUiHostStylesBundle;
  /** Optional host implementation metadata sent in `ui/initialize`. */
  readonly hostInfo?: { readonly name: string; readonly version: string };
  /** Optional complete tool input arguments delivered via `ui/notifications/tool-input`. */
  readonly toolInput?: Readonly<Record<string, unknown>>;
  /** Optional streaming partial tool input arguments delivered via `ui/notifications/tool-input-partial`. */
  readonly toolInputPartial?: Readonly<Record<string, unknown>>;
  /** Optional tool execution result delivered via `ui/notifications/tool-result`. */
  readonly toolResult?: McpAppToolCallResult;
  /** Optional tool cancellation reason delivered via `ui/notifications/tool-cancelled`. */
  readonly toolCancelled?: { readonly reason?: string };
  /** Maximum concurrent in-flight JSON-RPC requests from the guest (default `32`). */
  readonly maxOutstandingRequests?: number;
  /** Link policy governing `ui/open-link` (defaults to fail-closed `createOriginCheckedLinkPolicy()`). */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Additional disallowed origins blocked from guest CSP (host & sandbox origins are always blocked). */
  readonly disallowedCspOrigins?: readonly string[];
  /** Explicit host handler for guest `tools/call` requests (denied by default if omitted). */
  readonly onCallTool?: (request: McpAppToolCallRequest) => Promise<McpAppToolCallResult>;
  /** Explicit host handler for guest `resources/read` requests (denied by default if omitted). */
  readonly onReadResource?: (
    params: { readonly uri: string },
  ) => Promise<{ readonly contents: readonly Readonly<Record<string, unknown>>[] }>;
  /** Explicit host handler for guest `resources/list` requests (denied by default if omitted). */
  readonly onListResources?: () => Promise<{
    readonly resources: readonly Readonly<Record<string, unknown>>[];
  }>;
  /** Explicit host handler for guest `ui/message` requests (denied by default if omitted). */
  readonly onMessage?: (
    params: Readonly<Record<string, unknown>>,
  ) => Promise<{ readonly isError?: boolean }>;
  /** Explicit host handler for guest `ui/update-model-context` (denied by default if omitted). */
  readonly onUpdateModelContext?: (params: Readonly<Record<string, unknown>>) => Promise<void>;
  /**
   * Explicit host handler invoked ONLY after `ui/open-link` passes BOTH
   * {@link OriginCheckedLinkPolicy} (`source: 'model'`) AND transient user activation.
   */
  readonly onOpenLink?: (url: string) => void | Promise<void>;
  /**
   * Explicit host confirmation callback for `ui/download-file`. Denied by default if omitted;
   * must return `true` to confirm the download.
   */
  readonly onDownloadFile?: (request: McpAppDownloadFileRequest) => boolean | Promise<boolean>;
  /** Optional handler for `ui/request-display-mode` requests. */
  readonly onRequestDisplayMode?: (
    mode: McpUiDisplayMode,
  ) => McpUiDisplayMode | Promise<McpUiDisplayMode>;
  /** Optional callback receiving clamped widget dimensions after `ui/notifications/size-changed`. */
  readonly onSizeChange?: (
    dimensions: { readonly width?: number; readonly height?: number },
  ) => void;
  /** Optional callback fired after `ui/notifications/initialized` completes. */
  readonly onInitialized?: () => void;
  /** Optional callback fired on rejected bridge frames, policy denials, or protocol errors. */
  readonly onError?: (error: { readonly code: string; readonly message: string }) => void;
  /** Accessible iframe `title` attribute (defaults to `'MCP App'`). */
  readonly title?: string;
  /** Initial CSS height in pixels before `ui/notifications/size-changed` (defaults to `320`). */
  readonly initialHeight?: number;
  /** Controlled or initial display mode (`'inline' | 'fullscreen'`, defaults to `'inline'`). */
  readonly displayMode?: 'inline' | 'fullscreen';
  /** Optional callback fired when the user toggles between inline and fullscreen display modes. */
  readonly onDisplayModeChange?: (mode: 'inline' | 'fullscreen') => void;
  /** Optional CSS class appended to the root container. */
  readonly class?: string;
  /** Custom fallback rendered while waiting for `resourceHtml` or during SSR. */
  readonly fallback?: A2uiRenderChildren;
  /**
   * Optional explicit host origin override used when `window.location.origin` is unavailable
   * (for example in server-side policy inspection or synthetic DOM tests).
   */
  readonly hostOrigin?: string;
}

/** Declarative request fields supplied by a model-authored A2UI `McpApp` component node. */
export interface McpAppDeclarativeRequest {
  /** Optional inline HTML/base64 document authored by a model (DENIED unless host opts in). */
  readonly htmlContent?: string;
  /** Optional trusted `ui://` resource URI resolved server-side. */
  readonly resourceUri?: string;
  /** Optional display title. */
  readonly title?: string;
  /** Requested MCP tool allowlist (strictly intersected with host policy). */
  readonly allowedTools?: readonly string[];
  /** Requested A2UI function allowlist (strictly intersected with host policy). */
  readonly allowedFunctions?: readonly string[];
  /** Requested `data.paths` alias-to-pointer bindings (intersected with host + guest-readable). */
  readonly data?: { readonly paths?: Readonly<Record<string, string>> };
  /** Requested CSP allowlist (strictly intersected with host policy). */
  readonly csp?: McpUiResourceCsp;
  /** Requested permissions (strictly intersected with host policy). */
  readonly permissions?: McpUiResourcePermissionsInput;
}

/** Host-owned capability grants controlling what an A2UI `McpApp` component may mount or call. */
export interface McpAppHostPolicy {
  /** Required dedicated two-origin sandbox proxy URL. */
  readonly sandboxProxyUrl: string;
  /**
   * Explicitly allow inline model-authored `McpApp.htmlContent`.
   * **Defaults to `false`** (fail-closed) so models cannot bypass the Tier-3 HTML opt-in.
   */
  readonly allowModelHtmlApps?: boolean;
  /** Host-granted MCP tool names callable by this app (empty = deny all tool calls). */
  readonly allowedTools?: readonly string[];
  /** Host-granted A2UI function names callable by this app (empty = deny all). */
  readonly allowedFunctions?: readonly string[];
  /** Host-granted RFC 6901 JSON Pointer paths readable by the guest app (two-way unless narrowed by `writableDataPaths`). */
  readonly allowedDataPaths?: readonly string[];
  /**
   * Optional stricter subset of `allowedDataPaths` that the guest may mutate via
   * `ui/update-model-context`. Pass `[]` for read-only data projection; defaults to `allowedDataPaths`.
   */
  readonly writableDataPaths?: readonly string[];
  /** Host-granted maximum CSP allowlist (intersection upper bound). */
  readonly allowedCsp?: McpUiResourceCsp;
  /** Host-granted maximum permissions allowlist (intersection upper bound). */
  readonly allowedPermissions?: McpUiResourcePermissionsInput;
  /** Additional disallowed origins blocked from guest CSP. */
  readonly disallowedOrigins?: readonly string[];
  /** Active Fresh-UI theme preset name (defaults to `'studio-utility'`). */
  readonly theme?: string;
  /** Active color scheme (`'light' | 'dark'`, defaults to `'light'`). */
  readonly colorScheme?: TokenScheme;
  /** Optional custom `mcp-ui-styles.json` bundle. */
  readonly customStylesBundle?: McpUiHostStylesBundle;
  /** Optional link policy for `ui/open-link`. */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Optional explicit host origin override for two-origin validation. */
  readonly hostOrigin?: string;
  /**
   * Optional trusted server-side resource resolver for `ui://` URIs (separate from
   * model-authored `htmlContent`).
   */
  readonly resolveResource?: (uri: string) => {
    readonly html: string;
    readonly csp?: McpUiResourceCsp;
    readonly permissions?: McpUiResourcePermissionsInput;
  } | undefined;
  /** Host handler executing authorized MCP tool calls (only invoked for intersected tools). */
  readonly onCallTool?: (request: McpAppToolCallRequest) => Promise<McpAppToolCallResult>;
  /** Host handler invoked when the guest requests `ui/open-link` after policy + gesture checks. */
  readonly onOpenLink?: (url: string) => void | Promise<void>;
  /** Host confirmation callback for `ui/download-file`. */
  readonly onDownloadFile?: (request: McpAppDownloadFileRequest) => boolean | Promise<boolean>;
  /** Optional host handler for `ui/update-model-context` (redaction/policy seam). */
  readonly onUpdateModelContext?: (params: Readonly<Record<string, unknown>>) => Promise<void>;
  /** Optional error/denial observer. */
  readonly onError?: (error: { readonly code: string; readonly message: string }) => void;
}

/** Denial codes returned when a declarative `McpApp` request violates host policy. */
export type McpAppGrantDenialCode =
  | 'MODEL_HTML_APPS_DISABLED'
  | 'INVALID_HTML_CONTENT'
  | 'MISSING_RESOURCE_CONTENT'
  | 'INVALID_SANDBOX_PROXY_URL';

/** Effective intersected capability grant computed by {@link resolveEffectiveMcpAppGrant}. */
export interface EffectiveMcpAppGrant {
  /** Resolved HTML payload authorized for mounting. */
  readonly html: string;
  /** Provenance of the HTML (`'trusted-resource'` vs opted-in `'model-html'`). */
  readonly source: 'trusted-resource' | 'model-html';
  /** Intersected MCP tool allowlist (`requested ∩ hostPolicy`). */
  readonly allowedTools: readonly string[];
  /** Intersected A2UI function allowlist (`requested ∩ hostPolicy`). */
  readonly allowedFunctions: readonly string[];
  /** Intersected alias -> RFC 6901 pointer map (`requested ∩ hostPolicy ∩ guestReadablePaths`). */
  readonly dataPaths: Readonly<Record<string, string>>;
  /** Subset of `dataPaths` that the guest may mutate via `ui/update-model-context`. */
  readonly writableDataPaths: Readonly<Record<string, string>>;
  /** Intersected & sanitized guest CSP. */
  readonly csp: McpUiResourceCsp;
  /** Intersected normalized permissions. */
  readonly permissions: McpUiResourcePermissions;
}

/** Discriminated decision returned by {@link resolveEffectiveMcpAppGrant}. */
export type McpAppGrantDecision =
  | { readonly allowed: true; readonly grant: EffectiveMcpAppGrant }
  | { readonly allowed: false; readonly code: McpAppGrantDenialCode; readonly message: string };

/** Props accepted by Tier 3 opt-in {@link HtmlWidgetFrame}. */
export interface HtmlWidgetFrameProps {
  /** Static HTML/SVG snippet to render inside the opaque-origin zero-network sandbox. */
  readonly html: string;
  /**
   * Explicit opt-in required to mount untrusted static HTML/SVG widgets.
   * **Defaults to `false`** (fail-closed; renders an inert notice and zero `<iframe>`).
   */
  readonly allowUntrustedHtmlWidgets?: boolean;
  /** Optional `--ns-*` guest token stylesheet (e.g. from `guest-tokens.css`) inlined into `<style>`. */
  readonly guestTokensCss?: string;
  /** Active color scheme (`'light' | 'dark'`, defaults to `'light'`). */
  readonly colorScheme?: TokenScheme;
  /** Maximum UTF-8 HTML byte budget (defaults to `32_768`, 32 KiB). */
  readonly maxBytes?: number;
  /** Accessible iframe `title` attribute (defaults to `'HTML widget'`). */
  readonly title?: string;
  /** Initial CSS height in pixels (defaults to `240`). */
  readonly initialHeight?: number;
  /** Optional CSS class appended to the root container. */
  readonly class?: string;
  /** Custom disabled/fallback content rendered when `allowUntrustedHtmlWidgets` is `false`. */
  readonly fallback?: A2uiRenderChildren;
}
