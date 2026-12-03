/**
 * Normative MCP Apps (`io.modelcontextprotocol/ui`, `2026-01-26`) protocol constants,
 * 76-key `McpUiStyleVariableKey` union, tool-level vs resource-level metadata types,
 * host/app capability descriptors, and typed {@link McpUiError}.
 *
 * Zero runtime dependencies; browser- and server-safe.
 *
 * @module
 */

/** Canonical MCP Apps extension URI advertised in MCP client/server capabilities. */
export const MCP_APPS_EXTENSION_ID = 'io.modelcontextprotocol/ui' as const;

/** Normative MCP Apps protocol version aligned with ext-apps 2.0.4. */
export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26' as const;

/** Canonical MIME type for MCP App HTML resources served via `ui://`. */
export const MCP_APP_RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app' as const;

/** Legacy tool metadata key checked as fallback when `_meta.ui.resourceUri` is absent. */
export const LEGACY_UI_RESOURCE_META_KEY = 'ui/resourceUri' as const;

/** JSON-RPC method constants for the MCP Apps 2026-01-26 postMessage bridge. */
export const MCP_UI_OPEN_LINK_METHOD = 'ui/open-link' as const;
/** JSON-RPC method for host-mediated file downloads. */
export const MCP_UI_DOWNLOAD_FILE_METHOD = 'ui/download-file' as const;
/** JSON-RPC method for sending a user message to the host chat. */
export const MCP_UI_MESSAGE_METHOD = 'ui/message' as const;
/** Reserved proxy-to-host notification announcing outer sandbox proxy readiness. */
export const MCP_UI_SANDBOX_PROXY_READY_METHOD = 'ui/notifications/sandbox-proxy-ready' as const;
/** Reserved host-to-proxy notification delivering guest HTML, CSP, and permissions. */
export const MCP_UI_SANDBOX_RESOURCE_READY_METHOD =
  'ui/notifications/sandbox-resource-ready' as const;
/** View-to-host notification reporting rendered widget size changes. */
export const MCP_UI_SIZE_CHANGED_METHOD = 'ui/notifications/size-changed' as const;
/** Host-to-view notification delivering complete tool arguments. */
export const MCP_UI_TOOL_INPUT_METHOD = 'ui/notifications/tool-input' as const;
/** Host-to-view notification delivering partial streaming tool arguments. */
export const MCP_UI_TOOL_INPUT_PARTIAL_METHOD = 'ui/notifications/tool-input-partial' as const;
/** Host-to-view notification delivering tool execution results. */
export const MCP_UI_TOOL_RESULT_METHOD = 'ui/notifications/tool-result' as const;
/** Host-to-view notification signaling cancelled tool execution. */
export const MCP_UI_TOOL_CANCELLED_METHOD = 'ui/notifications/tool-cancelled' as const;
/** Host-to-view notification pushing updated theme, styles, or viewport context. */
export const MCP_UI_HOST_CONTEXT_CHANGED_METHOD = 'ui/notifications/host-context-changed' as const;
/** View-to-host request updating deferred model context. */
export const MCP_UI_UPDATE_MODEL_CONTEXT_METHOD = 'ui/update-model-context' as const;
/** View-to-host notification requesting teardown. */
export const MCP_UI_REQUEST_TEARDOWN_METHOD = 'ui/notifications/request-teardown' as const;
/** Host-to-view request for graceful teardown prior to unmount. */
export const MCP_UI_RESOURCE_TEARDOWN_METHOD = 'ui/resource-teardown' as const;
/** View-to-host initialization handshake request. */
export const MCP_UI_INITIALIZE_METHOD = 'ui/initialize' as const;
/** View-to-host initialization completion notification. */
export const MCP_UI_INITIALIZED_METHOD = 'ui/notifications/initialized' as const;
/** View-to-host display mode transition request. */
export const MCP_UI_REQUEST_DISPLAY_MODE_METHOD = 'ui/request-display-mode' as const;

/** Exact 76 CSS custom-property keys defined by the MCP Apps 2026-01-26 styling contract. */
export const MCP_UI_STYLE_VARIABLE_KEYS = [
  // Background colors (10)
  '--color-background-primary',
  '--color-background-secondary',
  '--color-background-tertiary',
  '--color-background-inverse',
  '--color-background-ghost',
  '--color-background-info',
  '--color-background-danger',
  '--color-background-success',
  '--color-background-warning',
  '--color-background-disabled',
  // Text colors (10)
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-text-inverse',
  '--color-text-ghost',
  '--color-text-info',
  '--color-text-danger',
  '--color-text-success',
  '--color-text-warning',
  '--color-text-disabled',
  // Border colors (10)
  '--color-border-primary',
  '--color-border-secondary',
  '--color-border-tertiary',
  '--color-border-inverse',
  '--color-border-ghost',
  '--color-border-info',
  '--color-border-danger',
  '--color-border-success',
  '--color-border-warning',
  '--color-border-disabled',
  // Ring colors (7)
  '--color-ring-primary',
  '--color-ring-secondary',
  '--color-ring-inverse',
  '--color-ring-info',
  '--color-ring-danger',
  '--color-ring-success',
  '--color-ring-warning',
  // Typography - Family (2)
  '--font-sans',
  '--font-mono',
  // Typography - Weight (4)
  '--font-weight-normal',
  '--font-weight-medium',
  '--font-weight-semibold',
  '--font-weight-bold',
  // Typography - Text Size (4)
  '--font-text-xs-size',
  '--font-text-sm-size',
  '--font-text-md-size',
  '--font-text-lg-size',
  // Typography - Heading Size (7)
  '--font-heading-xs-size',
  '--font-heading-sm-size',
  '--font-heading-md-size',
  '--font-heading-lg-size',
  '--font-heading-xl-size',
  '--font-heading-2xl-size',
  '--font-heading-3xl-size',
  // Typography - Text Line Height (4)
  '--font-text-xs-line-height',
  '--font-text-sm-line-height',
  '--font-text-md-line-height',
  '--font-text-lg-line-height',
  // Typography - Heading Line Height (7)
  '--font-heading-xs-line-height',
  '--font-heading-sm-line-height',
  '--font-heading-md-line-height',
  '--font-heading-lg-line-height',
  '--font-heading-xl-line-height',
  '--font-heading-2xl-line-height',
  '--font-heading-3xl-line-height',
  // Border radius (6)
  '--border-radius-xs',
  '--border-radius-sm',
  '--border-radius-md',
  '--border-radius-lg',
  '--border-radius-xl',
  '--border-radius-full',
  // Border width (1)
  '--border-width-regular',
  // Shadows (4)
  '--shadow-hairline',
  '--shadow-sm',
  '--shadow-md',
  '--shadow-lg',
] as const;

/** Exact 76-member union of MCP Apps CSS variable keys. */
export type McpUiStyleVariableKey = (typeof MCP_UI_STYLE_VARIABLE_KEYS)[number];

/** Color theme preference pushed by an MCP Apps host. */
export type McpUiTheme = 'light' | 'dark';

/** Presentation mode negotiated between an MCP App view and host. */
export type McpUiDisplayMode = 'inline' | 'fullscreen' | 'pip';

/** Map of MCP Apps CSS style variables to CSS value strings. */
export type McpUiStyles = Readonly<Partial<Record<McpUiStyleVariableKey, string>>>;

/** Optional host font CSS blocks delivered alongside style variables. */
export interface McpUiHostCss {
  /** CSS `@font-face` or `@import` block for host fonts. */
  readonly fonts?: string;
}

/** Style payload pushed via `ui/initialize` and `ui/notifications/host-context-changed`. */
export interface McpUiHostStyles {
  /** Subset or full set of the 76 standard MCP Apps CSS custom properties. */
  readonly variables?: McpUiStyles;
  /** Optional host font CSS rules. */
  readonly css?: McpUiHostCss;
}

/** Tool visibility audience (`'model'` or `'app'`; default when omitted is `['model', 'app']`). */
export type McpUiToolVisibility = 'model' | 'app';

/** Tool-level `_meta.ui` metadata (CSP and permissions belong exclusively on resource metadata). */
export interface McpUiToolMeta {
  /** Associated `ui://` resource URI for rendering this tool's view. */
  readonly resourceUri?: string;
  /** Authorized callers (`['model']`, `['app']`, or `['model', 'app']`). */
  readonly visibility?: readonly McpUiToolVisibility[];
  /** Forbidden on tool metadata; belongs on {@link McpUiResourceMeta}. */
  readonly csp?: never;
  /** Forbidden on tool metadata; belongs on {@link McpUiResourceMeta}. */
  readonly permissions?: never;
}

/** Content Security Policy origin allowlists declared on a `ui://` resource's `_meta.ui.csp`. */
export interface McpUiResourceCsp {
  /** Origins allowed for `connect-src` (`fetch`, XHR, WebSocket). */
  readonly connectDomains?: readonly string[];
  /** Origins allowed for static assets (`script-src`, `style-src`, `img-src`, `font-src`, `media-src`). */
  readonly resourceDomains?: readonly string[];
  /** Origins allowed for nested iframes (`frame-src`). */
  readonly frameDomains?: readonly string[];
  /** Origins allowed for document `base-uri`. */
  readonly baseUriDomains?: readonly string[];
}

/** Canonical wire representation of MCP Apps resource permission grants (`{}` = requested). */
export interface McpUiResourcePermissions {
  /** Request `camera` Permission Policy delegation. */
  readonly camera?: Readonly<Record<string, never>>;
  /** Request `microphone` Permission Policy delegation. */
  readonly microphone?: Readonly<Record<string, never>>;
  /** Request `geolocation` Permission Policy delegation. */
  readonly geolocation?: Readonly<Record<string, never>>;
  /** Request `clipboard-write` Permission Policy delegation. */
  readonly clipboardWrite?: Readonly<Record<string, never>>;
}

/** Ergonomic input accepting boolean flags or canonical wire `{}` objects for permissions. */
export interface McpUiResourcePermissionsInput {
  /** Delegate `camera` permission when `true` or `{}`. */
  readonly camera?: boolean | Readonly<Record<string, never>>;
  /** Delegate `microphone` permission when `true` or `{}`. */
  readonly microphone?: boolean | Readonly<Record<string, never>>;
  /** Delegate `geolocation` permission when `true` or `{}`. */
  readonly geolocation?: boolean | Readonly<Record<string, never>>;
  /** Delegate `clipboard-write` permission when `true` or `{}`. */
  readonly clipboardWrite?: boolean | Readonly<Record<string, never>>;
}

/** Resource-level `_meta.ui` metadata read from `resources/read` (falling back to `resources/list`). */
export interface McpUiResourceMeta {
  /** Per-resource CSP origin allowlists. */
  readonly csp?: McpUiResourceCsp;
  /** Per-resource browser capability permissions. */
  readonly permissions?: McpUiResourcePermissions;
  /** Optional dedicated sandbox domain hint. */
  readonly domain?: string;
  /** Visual preference requesting a host-drawn container border. */
  readonly prefersBorder?: boolean;
}

/** MCP Apps capability descriptor advertised under `capabilities.extensions['io.modelcontextprotocol/ui']`. */
export interface McpUiClientCapabilities {
  /** Supported UI resource MIME types (must include `'text/html;profile=mcp-app'`). */
  readonly mimeTypes?: readonly string[];
}

/** Host context snapshot delivered to an MCP App during init and context changes. */
export interface McpUiHostContext {
  /** Current color theme preference. */
  readonly theme?: McpUiTheme;
  /** Host style variables and font CSS. */
  readonly styles?: McpUiHostStyles;
  /** Current presentation display mode. */
  readonly displayMode?: McpUiDisplayMode;
  /** Display modes supported by the host. */
  readonly availableDisplayModes?: readonly McpUiDisplayMode[];
  /** BCP 47 locale tag. */
  readonly locale?: string;
  /** IANA timezone identifier. */
  readonly timeZone?: string;
  /** Host platform category. */
  readonly platform?: 'web' | 'desktop' | 'mobile';
  /** Forward-compatible extension properties. */
  readonly [key: string]: unknown;
}

/** Typed security and protocol validation error raised by `@netscript/ai/mcp-apps`. */
export class McpUiError extends Error {
  /** Stable machine-readable error code. */
  readonly code: string;

  /** Create a typed MCP Apps protocol/security error. */
  constructor(message: string, code: string) {
    super(message);
    this.name = 'McpUiError';
    this.code = code;
  }
}
