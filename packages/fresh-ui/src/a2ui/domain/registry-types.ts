/**
 * Typed component registry and reactive surface rendering contracts for
 * `@netscript/fresh-ui/a2ui`.
 *
 * @module
 */

import type {
  A2uiAction,
  A2uiCatalogDefinition,
  A2uiCheckRule,
  A2uiChildList,
  A2uiComponentNode,
  A2uiDataScope,
  A2uiSurfaceState,
  A2uiSurfaceStore,
  ActionMessage,
  AgentToRendererMessage,
  CallAgentFunctionMessage,
  ErrorMessage,
  OriginCheckedLinkPolicy,
} from '@netscript/ai/a2ui';

/** Structural Preact VNode contract returned by A2UI and MCP Apps components (JSR doc-lint safe). */
export interface A2uiRenderNode {
  /** Component or intrinsic element type. */
  readonly type: unknown;
  /** Props bag attached to the node. */
  readonly props: unknown;
  /** Optional reconciliation key. */
  readonly key: unknown;
}

/** Single renderable child accepted by A2UI and MCP Apps components. */
export type A2uiRenderChild =
  | A2uiRenderNode
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined;

/** Renderable children accepted by A2UI and MCP Apps components. */
export type A2uiRenderChildren = A2uiRenderChild | readonly A2uiRenderChild[];

/** Structural read-only signal contract satisfied by `@preact/signals` `ReadonlySignal<T>`. */
export interface A2uiReadonlySignal<T = unknown> {
  /** Current reactive value (reading inside a component subscribes it to updates). */
  readonly value: T;
  /** Read the current value without subscribing the caller. */
  peek(): T;
}

/** Default hard maximum component tree nesting depth rendered by {@link A2uiSurface}. */
export const A2UI_DEFAULT_MAX_DEPTH = 12;

/** Default hard maximum rendered component node budget per surface render pass. */
export const A2UI_DEFAULT_MAX_NODES = 500;

/** Named fallback reasons emitted when a component node cannot be rendered safely. */
export type A2uiSurfaceFallbackReason =
  | 'max-depth'
  | 'max-nodes'
  | 'cycle'
  | 'unknown-component'
  | 'missing-component'
  | 'render-error';

/** Context supplied when dispatching a user-triggered A2UI action from a component. */
export interface A2uiActionDispatchContext {
  /** Whether the dispatch originated from a verified transient user activation gesture. */
  readonly userActivated: boolean;
  /** Component ID that triggered the action. */
  readonly sourceComponentId: string;
  /** Owning surface ID. */
  readonly surfaceId: string;
  /** Optional originating DOM event. */
  readonly event?: Event;
}

/** Result of evaluating `@checks` rules on a checkable A2UI component. */
export interface A2uiCheckEvaluation {
  /** Whether every check rule passed. */
  readonly valid: boolean;
  /** Human-readable validation failure messages in rule order. */
  readonly messages: readonly string[];
}

/** Per-node render context provided to every registered {@link A2uiComponentRenderer}. */
export interface A2uiRenderContext {
  /** Owning surface identifier. */
  readonly surfaceId: string;
  /** Resolved catalog URI for the current component node. */
  readonly catalogId: string;
  /** Flat adjacency component node being rendered. */
  readonly node: A2uiComponentNode;
  /** Active template data scope chain (empty outside templates). */
  readonly scopes: readonly A2uiDataScope[];
  /** Current tree nesting depth (root = 0). */
  readonly depth: number;
  /** Active link policy guarding all `http:`/`https:` navigation and media URLs. */
  readonly linkPolicy: OriginCheckedLinkPolicy;
  /**
   * Reactively evaluate a literal, `{ "@path": ... }`, or `{ "@call": ... }` dynamic value.
   * Subscribes ONLY to the specific `@preact/signals` JSON Pointer paths referenced by `value`.
   */
  readonly readDynamicValue: (value: unknown) => unknown;
  /**
   * Return a reactive `@preact/signals` handle for an exact normalized RFC 6901 JSON Pointer
   * relative to the current template scope.
   */
  readonly getPathSignal: (path: string) => A2uiReadonlySignal<unknown>;
  /**
   * Commit a two-way bound input value back to the surface `dataModel` when `binding` is a
   * `{ "@path": string }` reference. Returns `true` if updated cleanly.
   */
  readonly writeBoundValue: (binding: unknown, nextValue: unknown) => boolean;
  /** Render a single referenced child component ID (enforcing depth, node budget, and cycles). */
  readonly renderChild: (childId: unknown) => A2uiRenderChildren;
  /** Render an explicit ID array or data-driven template {@link A2uiChildList}. */
  readonly renderChildList: (childList: unknown) => A2uiRenderChildren;
  /** Evaluate `@checks` validation rules reactively against the current surface state. */
  readonly evaluateChecks: (checks: readonly A2uiCheckRule[] | undefined) => A2uiCheckEvaluation;
  /**
   * Dispatch an A2UI {@link A2uiAction} (`event` or `functionCall`), enforcing catalog
   * `allowedCallers`, `requiresUserActivation`, and `OriginCheckedLinkPolicy`.
   */
  readonly dispatchAction: (
    action: A2uiAction | undefined,
    event?: Event,
  ) => Promise<void>;
  /** Read an immutable snapshot of the current surface state (non-reactive). */
  readonly getSurfaceState: () => A2uiSurfaceState | undefined;
  /** Optional list of data-model paths explicitly marked `'guest-readable'` for this surface. */
  readonly guestReadablePaths?: ReadonlySet<string>;
}

/** Typed Preact renderer function for one `(catalogId, componentName)` entry. */
export type A2uiComponentRenderer<
  TProps extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> = (
  props: TProps,
  context: A2uiRenderContext,
) => A2uiRenderNode | A2uiRenderChildren;

/** Single registration entry accepted by {@link createA2uiComponentRegistry}. */
export interface A2uiComponentRegistryEntry {
  /** Canonical A2UI catalog URI owning this component. */
  readonly catalogId: string;
  /** UAX 31 component type name within `catalogId`. */
  readonly componentName: string;
  /** Preact renderer implementation. */
  readonly renderer: A2uiComponentRenderer;
}

/** Typed component registry keyed strictly by `(catalogId, componentName)`. */
export interface A2uiComponentRegistry {
  /** Resolve the registered renderer for `(catalogId, componentName)` using prototype-safe lookup. */
  readonly resolve: (
    catalogId: string,
    componentName: string,
  ) => A2uiComponentRenderer | undefined;
  /** Return whether `(catalogId, componentName)` is registered. */
  readonly has: (catalogId: string, componentName: string) => boolean;
  /** List all registered `(catalogId, componentName)` pairs in deterministic sorted order. */
  readonly list: () => readonly { readonly catalogId: string; readonly componentName: string }[];
  /** Return a new registry combining this registry's entries with additional overrides/entries. */
  readonly extend: (
    entries: readonly A2uiComponentRegistryEntry[],
  ) => A2uiComponentRegistry;
}

/** Optional custom fallback renderer invoked when a node hits a render guardrail or unknown type. */
export type A2uiFallbackRenderer = (info: {
  readonly reason: A2uiSurfaceFallbackReason;
  readonly componentId?: string;
  readonly componentName?: string;
  readonly catalogId?: string;
}) => A2uiRenderNode;

/** Props accepted by {@link A2uiSurface}. */
export interface A2uiSurfaceProps {
  /** Stateful A2UI surface store owning the target surface. */
  readonly store?: A2uiSurfaceStore;
  /** Surface ID to render from `store` (or from `messages`). */
  readonly surfaceId: string;
  /**
   * Optional static or streaming message list used when no external `store` is supplied.
   * Messages are ingested into an internal {@link A2uiSurfaceStore}.
   */
  readonly messages?: readonly AgentToRendererMessage[];
  /**
   * Additional catalog definitions registered on internal stores and used for `allowedCallers`
   * and `requiresUserActivation` enforcement on actions.
   */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** Component registry keyed by `(catalogId, componentName)`. Defaults to Fresh-UI + Basic. */
  readonly registry?: A2uiComponentRegistry;
  /** Maximum nesting depth before an inert fallback renders (defaults to `12`). */
  readonly maxDepth?: number;
  /** Maximum component nodes rendered per surface pass (defaults to `500`). */
  readonly maxNodes?: number;
  /** Shared origin-checked link policy (defaults to fail-closed `createOriginCheckedLinkPolicy()`). */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Optional handler invoked when a renderer `openUrl` call passes policy & user activation. */
  readonly onOpenUrl?: (url: string) => void;
  /** Optional callback receiving validated A2UI {@link ActionMessage} events. */
  readonly onAction?: (
    message: ActionMessage,
    context: A2uiActionDispatchContext,
  ) => void | Promise<void>;
  /** Optional callback receiving outgoing {@link CallAgentFunctionMessage} invocations. */
  readonly onCallAgentFunction?: (
    message: CallAgentFunctionMessage,
    context: A2uiActionDispatchContext,
  ) => void | Promise<void>;
  /** Optional callback receiving structured A2UI {@link ErrorMessage} diagnostics. */
  readonly onError?: (error: ErrorMessage) => void;
  /**
   * Explicit set of RFC 6901 JSON Pointer paths marked `'guest-readable'` for this surface.
   * Forwarded to embedded `McpApp` components for fail-closed `data.paths` intersection.
   */
  readonly guestReadablePaths?: ReadonlySet<string>;
  /** Optional custom fallback renderer for unknown components or guardrail trips. */
  readonly fallbackRenderer?: A2uiFallbackRenderer;
  /** Optional CSS class appended to the surface root element. */
  readonly class?: string;
  /** Optional locale forwarded to Basic Catalog formatters (defaults to `'en-US'`). */
  readonly locale?: string;
  /** Optional placeholder rendered while waiting for delayed `"root"` component arrival. */
  readonly waitingFallback?: A2uiRenderChildren;
  /** Optional explicit host chrome toggle exposing surface ID (original-case mono) and status chip. */
  readonly showChrome?: boolean;
  /** Optional presentation mode attribute (`'express' | 'standard'`) for developer previews. */
  readonly presentation?: 'express' | 'standard';
  /** Optional transport or host-level error rendered with `data-a2ui-state="error"` and `role="alert"`. */
  readonly surfaceError?: string | { readonly code?: string; readonly message: string };
  /** Optional retry callback wired to the error state action button when `surfaceError` is present. */
  readonly onRetry?: () => void;
  /** Optional footer slot rendered beneath the surface body (never duplicates surface ID). */
  readonly footer?: A2uiRenderChildren;
}

/** Helper type guard recognizing a template child list (`{ componentId, path }`). */
export function isTemplateChildList(
  value: unknown,
): value is { readonly componentId: string; readonly path: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).componentId === 'string' &&
    typeof (value as Record<string, unknown>).path === 'string'
  );
}

/** Helper type guard recognizing a static ID list (`string[]`). */
export function isStaticChildIdList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/** Narrow a child list prop value to {@link A2uiChildList} when well-formed. */
export function asA2uiChildList(value: unknown): A2uiChildList | undefined {
  if (isStaticChildIdList(value)) return value;
  if (isTemplateChildList(value)) return value;
  return undefined;
}
