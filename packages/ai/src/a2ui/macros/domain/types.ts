/**
 * Domain types, reactive parameter markers, visibility contracts, and typed error classes
 * for the design-system-agnostic A2UI TypeScript Macro Engine (`@netscript/ai/a2ui/macros`).
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import { safeMessage } from '../../domain/schema/safe-text.ts';
import type {
  A2uiAction,
  A2uiChildList,
  A2uiDynamicBoolean,
  A2uiDynamicNumber,
  A2uiDynamicString,
} from '../../domain/types.ts';

/** Inference-only sidecar catalog URI stripped during server-side macro expansion. */
export const A2UI_MACRO_SIDECAR_CATALOG_ID =
  'urn:netscript:a2ui:macros:inference-sidecar:v1' as const;

/** Data visibility classification governing serialization across outbound boundaries. */
export type A2uiDataVisibility = 'host-only' | 'model-visible' | 'guest-readable';

/** Per-surface visibility manifest produced during macro expansion. */
export interface A2uiVisibilityManifest {
  /** Owning A2UI surface identifier. */
  readonly surfaceId: string;
  /** `true` when any path on this surface is `'host-only'` (or non-`'model-visible'`), locking `sendDataModel: false`. */
  readonly sendDataModelLocked: boolean;
  /** Normalized RFC 6901 JSON Pointers mapped to their declared visibility tier. */
  readonly paths: Readonly<Record<string, A2uiDataVisibility>>;
}

/** Authenticated principal identity supplied to macro authorization and expansion hooks. */
export interface A2uiMacroPrincipal {
  /** Stable unique subject identifier. */
  readonly id: string;
  /** Optional role identifiers assigned to this principal. */
  readonly roles?: readonly string[];
  /** Optional fine-grained permission scopes. */
  readonly scopes?: readonly string[];
}

/** Tenant boundary descriptor supplied to macro hooks. */
export interface A2uiMacroTenant {
  /** Stable tenant identifier. */
  readonly id: string;
  /** Optional tenant display slug. */
  readonly slug?: string;
}

/** Request session metadata supplied to macro hooks. */
export interface A2uiMacroSession {
  /** Stable session identifier. */
  readonly id: string;
  /** Optional conversation or thread identifier. */
  readonly threadId?: string;
}

/** Options for transactional {@link A2uiMacroContext.setData} writes. */
export interface A2uiSetDataOptions {
  /** Outbound visibility tier (defaults to `'host-only'`). */
  readonly visibility?: A2uiDataVisibility;
}

/** Execution context injected into every macro `authorize` and `expand` invocation. */
export interface A2uiMacroContext {
  /** Authenticated caller principal (macros must authorize every backend read against it). */
  readonly principal: A2uiMacroPrincipal;
  /** Optional tenant boundary. */
  readonly tenant?: A2uiMacroTenant;
  /** Optional session descriptor. */
  readonly session?: A2uiMacroSession;
  /** Owning A2UI surface identifier. */
  readonly surfaceId: string;
  /** Default surface catalog identifier. */
  readonly catalogId: string;
  /** Unique expansion call identifier. */
  readonly callId: string;
  /** Optional abort signal for async backend reads. */
  readonly signal?: AbortSignal;
  /**
   * Stage a transactional data-model write.
   *
   * Defaults to `{ visibility: 'host-only' }`. Writes enter a staging buffer that commits ONLY
   * after `expand()` finishes and passes A2UI v1.0 validation + secret guards; any failure
   * discards the staging buffer completely.
   */
  setData(pointer: string, value: unknown, options?: A2uiSetDataOptions): void;
}

/** Safe structural diagnostic emitted for model feedback (never includes raw dataModel values). */
export interface A2uiMacroSafeDiagnostic {
  /** Stable machine-readable error code. */
  readonly code: string;
  /** Macro name involved when applicable. */
  readonly macroName?: string;
  /** Structural component or pointer path when applicable. */
  readonly path?: string;
}

/** Private runtime brand identifying reactive macro parameter markers. */
export const REACTIVE_PARAM_BRAND: unique symbol = Symbol('netscript.a2ui.macro.reactiveParam');

/** Reactive parameter kind recognized by macro schema validation. */
export type A2uiReactiveParamKind =
  | 'dynamic-string'
  | 'dynamic-number'
  | 'dynamic-boolean'
  | 'action'
  | 'child'
  | 'child-list';

/** `StandardSchemaV1` marker branded as allowing reactive A2UI bindings (`@path` / `@call`). */
export interface A2uiReactiveParamSchema<T> extends StandardSchemaV1<unknown, T> {
  /** Internal marker brand inspected by macro argument validation. */
  readonly [REACTIVE_PARAM_BRAND]: A2uiReactiveParamKind;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isDynamicExpr(val: unknown): boolean {
  return isPlainRecord(val) &&
    ((typeof val['@path'] === 'string' && val['@path'].length > 0) ||
      (typeof val['@call'] === 'string' && val['@call'].length > 0));
}

function makeReactiveMarker<T>(
  kind: A2uiReactiveParamKind,
  check: (input: unknown) => boolean,
  expectedDesc: string,
): A2uiReactiveParamSchema<T> {
  return {
    [REACTIVE_PARAM_BRAND]: kind,
    '~standard': {
      version: 1,
      vendor: 'netscript-ai-a2ui-macros',
      validate(input: unknown) {
        if (check(input)) return { value: input as T };
        return { issues: [{ message: `Expected ${expectedDesc}.` }] };
      },
    },
  };
}

/** Reactive macro parameter accepting a literal string, `@path`, or `@call`. */
export function a2uiDynamicString(): A2uiReactiveParamSchema<A2uiDynamicString> {
  return makeReactiveMarker(
    'dynamic-string',
    (v) => typeof v === 'string' || isDynamicExpr(v),
    'A2uiDynamicString (string, @path, or @call)',
  );
}

/** Reactive macro parameter accepting a finite number, `@path`, or `@call`. */
export function a2uiDynamicNumber(): A2uiReactiveParamSchema<A2uiDynamicNumber> {
  return makeReactiveMarker(
    'dynamic-number',
    (v) => (typeof v === 'number' && Number.isFinite(v)) || isDynamicExpr(v),
    'A2uiDynamicNumber (number, @path, or @call)',
  );
}

/** Reactive macro parameter accepting a boolean, `@path`, or `@call`. */
export function a2uiDynamicBoolean(): A2uiReactiveParamSchema<A2uiDynamicBoolean> {
  return makeReactiveMarker(
    'dynamic-boolean',
    (v) => typeof v === 'boolean' || isDynamicExpr(v),
    'A2uiDynamicBoolean (boolean, @path, or @call)',
  );
}

/** Reactive macro parameter accepting an A2UI v1.0 {@link A2uiAction}. */
export function a2uiActionParam(): A2uiReactiveParamSchema<A2uiAction> {
  return makeReactiveMarker(
    'action',
    (v) => isPlainRecord(v) && (isPlainRecord(v.event) || isPlainRecord(v.functionCall)),
    'A2uiAction ({ event } or { functionCall })',
  );
}

/** Macro parameter accepting a single child component ID reference. */
export function a2uiChildParam(): A2uiReactiveParamSchema<string> {
  return makeReactiveMarker('child', (v) => typeof v === 'string' && v.length > 0, 'component ID');
}

/** Macro parameter accepting an {@link A2uiChildList} (string ID array or template). */
export function a2uiChildListParam(): A2uiReactiveParamSchema<A2uiChildList> {
  return makeReactiveMarker(
    'child-list',
    (v) =>
      (Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0)) ||
      (isPlainRecord(v) && typeof v.componentId === 'string' && typeof v.path === 'string'),
    'A2uiChildList (string[] or { componentId, path })',
  );
}

/** Type guard checking whether a schema is a branded reactive A2UI macro parameter marker. */
export function isReactiveParamSchema(schema: unknown): schema is A2uiReactiveParamSchema<unknown> {
  return typeof schema === 'object' && schema !== null && REACTIVE_PARAM_BRAND in schema;
}

/** Base error class for A2UI macro validation, authorization, and expansion failures. */
export class A2uiMacroError extends Error {
  /** Machine-readable error code safe to surface in LLM diagnostics. */
  readonly code: string;
  /** `true` for structural/security failures that ALWAYS abort expansion regardless of `onError`. */
  readonly structural: boolean;
  /** Optional owning macro name. */
  readonly macroName?: string;
  /** Optional structural component or JSON Pointer path. */
  readonly path?: string;

  /** Create a typed macro error. */
  constructor(
    message: string,
    options: {
      readonly code: string;
      readonly structural: boolean;
      readonly macroName?: string;
      readonly path?: string;
      readonly cause?: unknown;
    },
  ) {
    super(safeMessage(message), options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'A2uiMacroError';
    this.code = options.code;
    this.structural = options.structural;
    if (options.macroName !== undefined) this.macroName = options.macroName;
    if (options.path !== undefined) this.path = options.path;
  }
}

/** Raised when nested macro expansion exceeds `maxMacroDepth` (always aborts expansion). */
export class A2uiRecursionError extends A2uiMacroError {
  /** Create a macro recursion overflow error. */
  constructor(macroName: string, maxDepth: number) {
    super(`Macro "${macroName}" exceeded maximum expansion depth (${maxDepth}).`, {
      code: 'A2UI_MACRO_RECURSION_OVERFLOW',
      structural: true,
      macroName,
    });
    this.name = 'A2uiRecursionError';
  }
}

/** Raised when principal/tenant authorization denies macro execution (always aborts expansion). */
export class A2uiMacroAuthzError extends A2uiMacroError {
  /** Create a principal/tenant authorization failure error. */
  constructor(macroName: string, reason = 'Unauthorized macro execution.') {
    super(reason, { code: 'A2UI_MACRO_UNAUTHORIZED', structural: true, macroName });
    this.name = 'A2uiMacroAuthzError';
  }
}

/** Raised on structural or security invariant violation (always aborts expansion). */
export class A2uiMacroStructuralError extends A2uiMacroError {
  /** Create a structural/security macro error. */
  constructor(message: string, code: string, macroName?: string, path?: string) {
    super(message, { code, structural: true, macroName, path });
    this.name = 'A2uiMacroStructuralError';
  }
}

/** Raised when untrusted model arguments fail macro parameter validation. */
export class A2uiMacroValidationError extends A2uiMacroError {
  /** Create a macro parameter validation error. */
  constructor(message: string, macroName?: string, path?: string) {
    super(message, { code: 'A2UI_MACRO_INVALID_ARGS', structural: false, macroName, path });
    this.name = 'A2uiMacroValidationError';
  }
}

/** Recoverable domain-level failure thrown by a macro handler (honors `onError: 'passthrough'`). */
export class A2uiMacroDomainError extends A2uiMacroError {
  /** Create a recoverable domain macro error. */
  constructor(message: string, code = 'A2UI_MACRO_DOMAIN_ERROR', macroName?: string) {
    super(message, { code, structural: false, macroName });
    this.name = 'A2uiMacroDomainError';
  }
}
