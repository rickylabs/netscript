/**
 * Normative A2UI v1.0 agent-to-renderer (6 arms) and renderer-to-agent (4 arms) message envelopes.
 *
 * @module
 */

import type {
  A2UI_PROTOCOL_VERSION,
  A2uiComponentNode,
  A2uiExtensions,
  A2uiFunctionCall,
  A2uiFunctionResponse,
} from './types.ts';

/** Creates a new UI surface (carries at most one default `catalogId`, never a `catalogs` array). */
export interface CreateSurfaceMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Surface creation payload. */
  readonly createSurface: {
    /** Globally unique surface ID for the renderer's lifetime. */
    readonly surfaceId: string;
    /** Optional default catalog ID used when components/functions omit explicit catalog IDs. */
    readonly catalogId?: string;
    /** Whether the renderer may include full data model in outbound metadata (defaults `false`). */
    readonly sendDataModel?: boolean;
    /** Optional inline initial component nodes. */
    readonly components?: readonly A2uiComponentNode[];
    /** Optional inline initial root data model object. */
    readonly dataModel?: Readonly<Record<string, unknown>>;
    /** Optional surface metadata extensions. */
    readonly metadata?: { readonly extensions?: A2uiExtensions };
  };
}

/** Updates or adds component nodes on an existing surface. */
export interface UpdateComponentsMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Component update payload. */
  readonly updateComponents: {
    /** Target surface ID. */
    readonly surfaceId: string;
    /** Flat list of component nodes to upsert. */
    readonly components: readonly A2uiComponentNode[];
  };
}

/** Updates (or deletes via explicit `value: null`) a path in a surface's data model. */
export interface UpdateDataModelMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Data model mutation payload. */
  readonly updateDataModel: {
    /** Target surface ID. */
    readonly surfaceId: string;
    /** Optional RFC 6901 pointer (omitted or `"/"` targets the root data model). */
    readonly path?: string;
    /** New value; explicit `null` deletes the property/entry at `path`. */
    readonly value: unknown;
  };
}

/** Deletes an existing surface and frees its state. */
export interface DeleteSurfaceMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Surface deletion payload. */
  readonly deleteSurface: {
    /** Target surface ID. */
    readonly surfaceId: string;
  };
}

/** Invokes a renderer-side function from the agent. */
export interface CallRendererFunctionMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Renderer function invocation payload. */
  readonly callRendererFunction: {
    /** Optional surface ID supplying evaluation data model context. */
    readonly surfaceId?: string;
    /** Unique invocation correlation ID echoed in `rendererFunctionResponse`. */
    readonly functionCallId: string;
    /** Function invocation (MUST specify explicit `catalogId` per v1.0 schema). */
    readonly callFunction: A2uiFunctionCall & { readonly catalogId: string };
  };
}

/** Delivers the result of an agent-side function call back to the renderer. */
export interface AgentFunctionResponseMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Correlated function response. */
  readonly agentFunctionResponse: A2uiFunctionResponse;
}

/** Six-arm discriminated union of all normative A2UI v1.0 agent-to-renderer messages. */
export type AgentToRendererMessage =
  | CreateSurfaceMessage
  | UpdateComponentsMessage
  | UpdateDataModelMessage
  | DeleteSurfaceMessage
  | CallRendererFunctionMessage
  | AgentFunctionResponseMessage;

/** User-initiated action dispatched from renderer to agent/server. */
export interface ActionMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Action event payload. */
  readonly action: {
    /** Action name from `action.event.name`. */
    readonly name: string;
    /** Optional resolved human-readable action description. */
    readonly userMessage?: string;
    /** Originating surface ID. */
    readonly surfaceId: string;
    /** Originating component ID. */
    readonly sourceComponentId: string;
    /** ISO 8601 timestamp when the action fired. */
    readonly timestamp: string;
    /** Resolved key-value action context. */
    readonly context: Readonly<Record<string, unknown>>;
    /** Optional renderer metadata extensions. */
    readonly metadata?: { readonly extensions?: A2uiExtensions };
  };
}

/** Renderer request for the agent/server to execute a remote function. */
export interface CallAgentFunctionMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Remote function invocation payload. */
  readonly callAgentFunction: {
    /** Originating surface ID. */
    readonly surfaceId: string;
    /** Unique correlation ID echoed in `agentFunctionResponse`. */
    readonly functionCallId: string;
    /** Function invocation expression. */
    readonly callFunction: A2uiFunctionCall;
  };
}

/** Renderer response to a prior `callRendererFunction` (carries `functionCallId`, no `surfaceId`). */
export interface RendererFunctionResponseMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Correlated function response. */
  readonly rendererFunctionResponse: A2uiFunctionResponse;
}

/** Structured validation/topology error reported by the renderer. */
export interface A2uiStructuredErrorPayload {
  /** Normative A2UI validation/topology error code. */
  readonly code: 'VALIDATION_FAILED' | 'UNALLOWED_PARENT' | 'UNALLOWED_CHILD';
  /** Surface where the validation error occurred. */
  readonly surfaceId: string;
  /** JSON Pointer to the offending field (e.g. `"/components/0/text"`). */
  readonly path: string;
  /** Short human-readable diagnostic message. */
  readonly message: string;
}

/** Generic renderer error scoped strictly to either `surfaceId` OR `functionCallId`. */
export type A2uiGenericErrorPayload =
  | {
    /** Non-structured error code. */
    readonly code: string;
    /** Diagnostic message. */
    readonly message: string;
    /** Surface scope (mutually exclusive with `functionCallId`). */
    readonly surfaceId: string;
    readonly functionCallId?: never;
    readonly [extra: string]: unknown;
  }
  | {
    /** Non-structured error code. */
    readonly code: string;
    /** Diagnostic message. */
    readonly message: string;
    /** Function call scope (mutually exclusive with `surfaceId`). */
    readonly functionCallId: string;
    readonly surfaceId?: never;
    readonly [extra: string]: unknown;
  };

/** Renderer-to-agent error report. */
export interface ErrorMessage {
  /** Normative A2UI protocol version literal. */
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  /** Structured or generic error payload. */
  readonly error: A2uiStructuredErrorPayload | A2uiGenericErrorPayload;
}

/** Four-arm discriminated union of all normative A2UI v1.0 renderer-to-agent messages. */
export type RendererToAgentMessage =
  | ActionMessage
  | CallAgentFunctionMessage
  | RendererFunctionResponseMessage
  | ErrorMessage;
