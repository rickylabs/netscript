/**
 * Normative A2UI v1.0 common types, capability descriptors, and catalog definitions.
 *
 * @module
 */

/** Normative A2UI v1.0 protocol version wire literal (`"1.0"`, never `"v1.0"`). */
export const A2UI_PROTOCOL_VERSION = '1.0' as const;

/** A2UI v1.0 protocol extension URI used in capability negotiation metadata. */
export const A2UI_EXTENSION_URI = 'https://a2ui.org/a2a-extension/a2ui/v1.0' as const;

/** Official A2UI Basic Catalog v1.0 identifier URI. */
export const A2UI_BASIC_CATALOG_ID =
  'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json' as const;

/** Reserved prefix for A2UI protocol metadata extension keys. */
export const A2UI_RESERVED_EXTENSION_PREFIX = 'a2ui_' as const;

/** UAX 31 identifier pattern governing component types, IDs, function names, and extension keys. */
export const UAX31_IDENTIFIER_PATTERN: RegExp = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

/**
 * Check whether a string is a valid A2UI v1.0 UAX 31 identifier.
 *
 * @param value Candidate identifier string.
 * @returns `true` when `value` matches UAX 31 (`XID_Start | '_'` followed by `XID_Continue*`).
 * @example
 * ```ts
 * import { isValidUax31Identifier } from '@netscript/ai/a2ui';
 *
 * isValidUax31Identifier('IncidentCard'); // true
 * isValidUax31Identifier('1invalid'); // false
 * ```
 */
export function isValidUax31Identifier(value: string): boolean {
  return value.length > 0 && UAX31_IDENTIFIER_PATTERN.test(value);
}

/** Optional metadata extension map attached to surfaces or actions. */
export type A2uiExtensions = Readonly<Record<string, unknown>>;

/** Accessibility metadata attached to a component via `@accessibility`. */
export interface A2uiAccessibilityAttributes {
  /** Accessible label for assistive technologies. */
  readonly label?: A2uiDynamicString;
  /** Accessible description for assistive technologies. */
  readonly description?: A2uiDynamicString;
  /** ARIA live region politeness setting. */
  readonly live?: 'off' | 'polite' | 'assertive';
  /** Whether the element is hidden from assistive technologies. */
  readonly hidden?: A2uiDynamicBoolean;
}

/** Data model pointer binding (`{ "@path": "/user/name" }`). */
export interface A2uiDataBinding {
  /** RFC 6901 absolute JSON pointer or template-relative path. */
  readonly '@path': string;
}

/** Allowed invocation parties for a catalog function (wire v1.0 + ergonomic aliases). */
export type A2uiFunctionAllowedCaller =
  | 'agent'
  | 'renderer'
  | 'both'
  | 'agentOnly'
  | 'rendererOnly'
  | 'rendererOrAgent';

/**
 * Evaluate whether `caller` is permitted under a catalog function's `allowedCallers` mode.
 *
 * Defaults to `'rendererOnly'` when `allowedCallers` is omitted, per A2UI v1.0 `catalog_definition.json`.
 */
export function isA2uiCallerAllowed(
  allowedCallers: A2uiFunctionAllowedCaller | undefined,
  caller: 'agent' | 'renderer',
): boolean {
  const mode = allowedCallers ?? 'rendererOnly';
  if (mode === 'both' || mode === 'rendererOrAgent') return true;
  if (mode === 'renderer' || mode === 'rendererOnly') return caller === 'renderer';
  if (mode === 'agent' || mode === 'agentOnly') return caller === 'agent';
  return false;
}

/** Dynamic function invocation expression (`{ "@call": "formatNumber", ... }`). */
export interface A2uiFunctionCall {
  /** UAX 31 catalog function name or `@`-prefixed system function (e.g. `@index`). */
  readonly '@call': string;
  /** Optional explicit catalog ID overriding the surface default catalog. */
  readonly catalogId?: string;
  /** Optional named arguments passed to the function. */
  readonly args?: Readonly<Record<string, unknown>>;
}

/** Dynamic value resolving to any JSON value (literal, data binding, or function call). */
export type A2uiDynamicValue =
  | string
  | number
  | boolean
  | null
  | readonly unknown[]
  | Readonly<Record<string, unknown>>
  | A2uiDataBinding
  | A2uiFunctionCall;

/** Dynamic string literal, pointer binding, or function call. */
export type A2uiDynamicString = string | A2uiDataBinding | A2uiFunctionCall;

/** Dynamic number literal, pointer binding, or function call. */
export type A2uiDynamicNumber = number | A2uiDataBinding | A2uiFunctionCall;

/** Dynamic boolean literal, pointer binding, or function call. */
export type A2uiDynamicBoolean = boolean | A2uiDataBinding | A2uiFunctionCall;

/** Dynamic string list literal, pointer binding, or function call. */
export type A2uiDynamicStringList = readonly string[] | A2uiDataBinding | A2uiFunctionCall;

/** Structured result returned by validation functions (`required`, `regex`, `length`, etc.). */
export interface A2uiValidationResult {
  /** Whether validation succeeded. */
  readonly valid: boolean;
  /** Optional machine-readable error code. */
  readonly code?: string;
  /** Optional human-readable diagnostic message. */
  readonly message?: string;
  /** Optional severity level. */
  readonly severity?: 'error' | 'warning' | 'info';
}

/** Validation check attached to an input component via `@checks`. */
export interface A2uiCheckRule {
  /** Data binding or function call returning a boolean or {@link A2uiValidationResult}. */
  readonly condition: A2uiDataBinding | A2uiFunctionCall;
  /** Fallback validation error message when `condition` returns `false`. */
  readonly message: string;
}

/** Agent-dispatched event action payload. */
export interface A2uiEventAction {
  /** Event definition dispatched to the agent/server. */
  readonly event: {
    /** Action name. */
    readonly name: string;
    /** Optional human-readable description resolved before dispatch. */
    readonly userMessage?: A2uiDynamicString;
    /** Optional key-value context resolved against the data model before dispatch. */
    readonly context?: Readonly<Record<string, A2uiDynamicValue>>;
  };
}

/** Function-call action payload executed locally or remotely. */
export interface A2uiFunctionAction {
  /** Function call invoked when the action triggers. */
  readonly functionCall: A2uiFunctionCall;
}

/** Interaction handler attached to an interactive component (`event` XOR `functionCall`). */
export type A2uiAction = A2uiEventAction | A2uiFunctionAction;

/** Data-driven template child list (`{ componentId, path }`). */
export interface A2uiTemplateChildList {
  /** Template component ID instantiated once per item at `path`. */
  readonly componentId: string;
  /** Pointer to an array or map in the data model. */
  readonly path: string;
}

/** Child list: static array of component IDs or a data-driven template. */
export type A2uiChildList = readonly string[] | A2uiTemplateChildList;

/** Flat adjacency component node in A2UI v1.0 wire payloads. */
export interface A2uiComponentNode {
  /** Unique UAX 31 component identifier within its surface (`"root"` marks the root node). */
  readonly id: string;
  /** UAX 31 component type name resolved against `@catalogId` or the surface default `catalogId`. */
  readonly component: string;
  /** Optional catalog URI overriding the surface default `catalogId`. */
  readonly '@catalogId'?: string;
  /** Optional accessibility attributes. */
  readonly '@accessibility'?: A2uiAccessibilityAttributes;
  /** Optional opaque component metadata. */
  readonly '@metadata'?: Readonly<Record<string, unknown>>;
  /** Optional validation checks applied to interactive input components. */
  readonly '@checks'?: readonly A2uiCheckRule[];
  /** Additional component-specific props validated against the owning catalog. */
  readonly [prop: string]: unknown;
}

/** Function execution error payload inside {@link A2uiFunctionResponse}. */
export interface A2uiFunctionError {
  /** Machine-readable error code. */
  readonly code: string;
  /** Human-readable error message. */
  readonly message: string;
}

/** Response correlated to a `callAgentFunction` or `callRendererFunction` invocation. */
export type A2uiFunctionResponse =
  | {
    /** Unique invocation ID matching the originating call. */
    readonly functionCallId: string;
    /** Successful return value (mutually exclusive with `error`). */
    readonly value: unknown;
    readonly error?: never;
  }
  | {
    /** Unique invocation ID matching the originating call. */
    readonly functionCallId: string;
    readonly value?: never;
    /** Error descriptor (mutually exclusive with `value`). */
    readonly error: A2uiFunctionError;
  };

/** Declarative component schema entry inside an {@link A2uiCatalogDefinition}. */
export interface A2uiComponentSchema {
  /** UAX 31 component type name. */
  readonly name: string;
  /** Human-readable component description. */
  readonly description?: string;
  /** Required component property names (excluding `id` and `component`). */
  readonly requiredProps?: readonly string[];
  /** Allowed parent component names when restricted by catalog topology. */
  readonly allowedParents?: readonly string[];
  /** Allowed child component names when restricted by catalog topology. */
  readonly allowedChildren?: readonly string[];
  /** Optional property JSON Schema definitions (declared in positional argument order). */
  readonly properties?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Whether the component accepts `checks` validation rules (`Checkable` mixin). */
  readonly checkable?: boolean;
}

/** Return type category tag declared by an A2UI v1.0 catalog function schema. */
export type A2uiFunctionReturnType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'array'
  | 'object'
  | `a${'ny'}`
  | 'void'
  | 'validationResult';

/** Declarative function schema entry inside an {@link A2uiCatalogDefinition}. */
export interface A2uiFunctionSchema {
  /** UAX 31 function name. */
  readonly name: string;
  /** Human-readable function description. */
  readonly description?: string;
  /** Expected return type category. */
  readonly returnType: A2uiFunctionReturnType;
  /** Required argument names. */
  readonly requiredArgs?: readonly string[];
  /** Positional argument order used by Express syntax (`fn(a, b)`). */
  readonly argOrder?: readonly string[];
  /**
   * JSON types of arguments, by name (`'string'`, `'number'`, `'integer'`, `'boolean'`, `'array'`,
   * `'object'`). An argument without an entry takes any value.
   */
  readonly argTypes?: Readonly<Record<string, string>>;
  /** Who is permitted to call this function (defaults to `'rendererOnly'` per v1.0 schema). */
  readonly allowedCallers?: A2uiFunctionAllowedCaller;
  /** Whether executing this function requires transient user activation (e.g. `openUrl`). */
  readonly requiresUserActivation?: boolean;
}

/** Declarative A2UI v1.0 catalog definition. */
export interface A2uiCatalogDefinition {
  /** Globally unique catalog identifier URI. */
  readonly catalogId: string;
  /** Optional human-readable catalog title. */
  readonly title?: string;
  /** Optional catalog usage instructions embedded in inference prompts. */
  readonly instructions?: string;
  /** Component schemas keyed by UAX 31 component name (optional for function-only catalogs). */
  readonly components?: Readonly<Record<string, A2uiComponentSchema>>;
  /** Function schemas keyed by UAX 31 function name. */
  readonly functions?: Readonly<Record<string, A2uiFunctionSchema>>;
}

/** Agent-advertised A2UI v1.0 capabilities (`agent_capabilities.json`). */
export interface A2uiAgentCapabilities {
  /** Protocol version 1.0 capability declaration. */
  readonly '1.0': {
    /** Catalog IDs the agent can emit. */
    readonly supportedCatalogIds?: readonly string[];
    /** Whether the agent accepts inline catalog definitions from renderers (default `false`). */
    readonly acceptsInlineCatalogs?: boolean;
  };
}

/** Renderer-advertised A2UI v1.0 capabilities (`renderer_capabilities.json`). */
export interface A2uiRendererCapabilities {
  /** Protocol version 1.0 capability declaration. */
  readonly '1.0': {
    /** Catalog IDs supported by this renderer. */
    readonly supportedCatalogIds: readonly string[];
    /** Optional inline catalog definitions when agent sets `acceptsInlineCatalogs: true`. */
    readonly inlineCatalogs?: readonly A2uiCatalogDefinition[];
  };
}
