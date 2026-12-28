import type { SagaStorePort } from '@netscript/plugin-sagas-core/runtime';
import type { SagaDurabilityTier, SagaInstanceStatus } from '@netscript/plugin-sagas-core/domain';
import type { Principal } from '@netscript/service/auth';
import type { SagaStreamAuthorizerPort } from './stream-access.ts';

/** Service context available to V1 saga route handlers. */
export type SagaServiceContext = Readonly<{
  /** Database client provided by the plugin service host. */
  db: SagaServiceDatabaseClient;
  /** Principal of the request, set by the service; absent when the service is public. */
  principal?: Principal;
  /** Decides who reads the live event stream; without it only event metadata is sent. */
  streamAuthorizer?: SagaStreamAuthorizerPort;
  /** Maximum time the stream authorizer may take for one decision. */
  streamDecisionTimeoutMs?: number;
  /** Started saga runtime used by publish endpoints. */
  sagaRuntime?: SagaServiceRuntime;
  /** Maximum time an HTTP request may wait for durable acceptance and its stream event. */
  publishTimeoutMs?: number;
  /** Canonical store used by direct GET when the query projection is KV or disabled. */
  sagaStore?: Pick<SagaStorePort, 'findByCorrelation' | 'load'>;
  /** List instances from the KV projection. */
  useKvProjection?: boolean;
}>;

/** Minimal saga runtime message shape used by the service publish endpoint. */
export type SagaRuntimeMessage = Readonly<{
  /** Message type routed by saga handlers. */
  type: string;
  /** Optional message payload. */
  payload?: unknown;
  /** Optional key that selects the saga instance. */
  correlationKey?: string;
  /** Identifier of the flow, when the client sent one beside its correlation key. */
  correlationId?: string;
  /** Optional client idempotency key used to deduplicate retries. */
  idempotencyKey?: string;
  /** Optional slot of the concurrency limit of the saga. */
  concurrencyKey?: string;
  /** Message occurrence timestamp. */
  occurredAt: Date;
  /** W3C traceparent header. */
  traceparent?: string;
  /** W3C tracestate header. */
  tracestate?: string;
}>;

/** Minimal runtime publish options used by the service publish endpoint. */
export type SagaRuntimePublishOptions = Readonly<{
  /** Optional client idempotency key used to deduplicate retries. */
  idempotencyKey?: string;
  /** Optional slot of the concurrency limit of the saga. */
  concurrencyKey?: string;
  /** W3C traceparent header. */
  traceparent?: string;
  /** W3C tracestate header. */
  tracestate?: string;
}>;

/** Minimal saga runtime boundary required by V1 handlers. */
export interface SagaServiceRuntime {
  /** Publish one saga runtime message. */
  publish(message: SagaRuntimeMessage, options?: SagaRuntimePublishOptions): Promise<unknown>;
}

/** Server-sent event names emitted by the saga API. */
export type SagaPublishEventType =
  | 'saga:started'
  | 'saga:message_received'
  | 'saga:state_changed'
  | 'saga:completed'
  | 'saga:failed'
  | 'heartbeat';

/** SSE event shape written by publish handlers. */
export type SagaPublishEvent = Readonly<{
  /** Event type discriminator. */
  type: SagaPublishEventType;
  /** Event timestamp. */
  timestamp: string;
  /** Optional saga definition name. */
  sagaName?: string;
  /** Optional correlation identifier. */
  correlationId?: string;
  /** Correlation key, when the client sent one. */
  correlationKey?: string;
  /** Event payload. */
  data?: Readonly<Record<string, unknown>>;
}>;

/** Writer for saga publish SSE events; the signal ends with the publish deadline. */
export type SagaPublishEventWriter = (
  event: SagaPublishEvent,
  signal: AbortSignal,
) => Promise<void>;

/** Options used when publishing one contract message through the saga runtime. */
export type PublishSagaMessageOptions = Readonly<{
  /** Cancels the wait for acceptance; an accepted message and its stream event are kept. */
  signal?: AbortSignal;
  /** Started runtime used to route the message. */
  runtime: SagaServiceRuntime;
  /** Optional event writer used by tests or alternate transports. */
  writeEvent?: SagaPublishEventWriter;
  /** Trace headers propagated from the active request span. */
  traceHeaders?: Readonly<Record<string, string>>;
  /** Maximum time to wait for acceptance and for the stream event that follows it. */
  timeoutMs?: number;
}>;

/** Input accepted by the V1 publish helper. */
export type SagaPublishMessageInput = Readonly<{
  /** Message type routed by saga handlers. */
  type: string;
  /** Optional JSON-like payload. */
  payload?: Readonly<Record<string, unknown>>;
  /** Optional identifier of the flow; selects the instance when no correlation key is sent. */
  correlationId?: string;
  /** Optional key that selects the saga instance. */
  correlationKey?: string;
  /** Optional client idempotency key used to deduplicate retries. */
  idempotencyKey?: string;
  /** Optional slot of the concurrency limit of the saga. */
  concurrencyKey?: string;
  /** Optional topic hint. */
  topic?: string;
}>;

/** Output returned by the V1 publish helper. */
export type SagaPublishMessageOutput = Readonly<{
  /** Whether the message was accepted for publishing. */
  published: boolean;
  /** Published message type. */
  messageType: string;
  /** Correlation identifier, when the client sent one. */
  correlationId?: string;
  /** Correlation key, when the client sent one. */
  correlationKey?: string;
}>;

/**
 * Saga instance API status values.
 *
 * Aligned with the canonical contract vocabulary (`SAGA_INSTANCE_STATUSES` in
 * `@netscript/plugin-sagas-core/domain`) so handler outputs conform UP to the
 * published `SagaInstanceResponse` contract without loosening it. The previous
 * connector-local `'active'` value was not a contract status; non-completed
 * instances normalize to `'running'`.
 */
export type SagaInstanceApiStatus = SagaInstanceStatus;

/** Saga instance response returned by V1 APIs. */
export type SagaInstanceResponse = Readonly<{
  /** Saga definition name. */
  sagaName: string;
  /** Optional saga definition identifier (Decision-B). */
  sagaId?: string;
  /** Optional durable instance identifier (Decision-B). */
  instanceId?: string;
  /** Correlation identifier. */
  correlationId: string;
  /** Optional saga correlation key (Decision-B). */
  correlationKey?: string;
  /** Business state payload. */
  state: Record<string, unknown>;
  /** Normalized instance status. */
  status: SagaInstanceApiStatus;
  /** Creation timestamp. */
  createdAt: string;
  /** Last update timestamp. */
  updatedAt: string;
  /** Optional completion timestamp. */
  completedAt?: string;
  /** State version. */
  version: number;
  /** Approximate processed message count. */
  messageCount: number;
  /** Last observed message type. */
  lastMessageType?: string;
}>;

/** Registered saga metadata shape consumed by V1 responses. */
export type SagaMetadataView = Readonly<{
  /** Saga definition identifier. */
  id: string;
  /** Human-readable saga name. */
  name: string;
  /** Optional topic. */
  topic?: string;
  /** Optional enabled flag. */
  enabled?: boolean;
}>;

/** Saga definition response returned by list/get APIs. */
export type SagaDefinitionResponse = Readonly<{
  /** Saga definition identifier. */
  id: string;
  /** Saga display name. */
  name: string;
  /** Saga description. */
  description: string;
  /** Saga topic. */
  topic: string;
  /** Whether the saga is enabled. */
  enabled: boolean;
  /** Optional source entrypoint. */
  entrypoint: string;
  /** Tags used for discovery (mutable to match the contract output schema). */
  tags: string[];
  /** Durability tier advertised for the saga definition (Decision-B). */
  durabilityTier: SagaDurabilityTier;
  /** Optional timeout policy. */
  timeout?: { completionTimeout?: number };
  /** Optional retry policy. */
  retry?: {
    maxAttempts?: number;
    initialDelay?: number;
    maxDelay?: number;
  };
}>;

/** Saga execution history response entry. */
export type SagaHistoryResponseEntry = Readonly<{
  /** History row identifier. */
  id: string;
  /** Saga definition name. */
  sagaName: string;
  /** Saga definition identifier. */
  sagaId: string;
  /** Correlation identifier. */
  correlationId: string;
  /** Message type handled by the transition. */
  messageType: string;
  /** Optional message identifier. */
  messageId?: string;
  /** Previous state snapshot. */
  previousState?: Record<string, unknown>;
  /** New state snapshot. */
  newState: Record<string, unknown>;
  /** Normalized transition outcome. */
  outcome: 'success' | 'error' | 'compensated';
  /** Optional error message. */
  error?: string;
  /** Optional transition duration. */
  duration?: number;
  /** Transition timestamp. */
  transitionAt: string;
}>;

/** JSON path shape accepted by JSON state filters across supported providers. */
export type SagaJsonPath = string | string[];

/** JSON equality value accepted by the V1 status filter. */
export type SagaJsonEquals = string;

/** JSON state filter used by saga instance queries. */
export type SagaInstanceStateFilter = {
  /** Provider-specific JSON path. */
  path: SagaJsonPath;
  /** Scalar value to compare at the JSON path. */
  equals: SagaJsonEquals;
};

/** Hand-typed where input for saga instance queries. */
export type SagaInstanceWhereInput = {
  /** Saga definition name. */
  sagaName?: string;
  /** Correlation identifier. */
  correlationId?: string;
  /** Canonical runtime lifecycle status, independently of business JSON. */
  status?: SagaInstanceApiStatus;
  /** Completion flag stored on the saga instance row. */
  isCompleted?: boolean;
  /** JSON state filter for non-completed statuses. */
  state?: SagaInstanceStateFilter;
};

/** Single sort clause for saga instance queries. */
export type SagaInstanceOrderByClause = {
  /** Creation timestamp sort order. */
  createdAt?: 'asc' | 'desc';
  /** Update timestamp sort order. */
  updatedAt?: 'asc' | 'desc';
  /** Correlation identifier sort order (deterministic tie-breaker). */
  correlationId?: 'asc' | 'desc';
};

/** Single or multi-key sort order for saga instance queries. */
export type SagaInstanceOrderByInput =
  | SagaInstanceOrderByClause
  | readonly SagaInstanceOrderByClause[];

/** Raw database record returned by saga instance queries. */
export interface SagaInstanceDbRecord {
  /** Durable record identifier. */
  id: string;
  /** Saga definition name. */
  sagaName: string;
  /** Correlation identifier. */
  correlationId: string;
  /** State version. */
  version: number;
  /** Completion flag. */
  isCompleted: boolean;
  /** Canonical lifecycle column; absent only on pre-migration read-model fixtures. */
  status?: SagaInstanceStatus | null;
  /** Persisted saga state. */
  state: Record<string, unknown>;
  /** Creation timestamp. */
  createdAt: Date;
  /** Last update timestamp. */
  updatedAt: Date;
}

/** Saga execution history record returned by the database. */
export interface SagaHistoryEntry {
  /** History row identifier. */
  id: string;
  /** Saga definition name. */
  sagaName: string;
  /** Saga definition identifier. */
  sagaId: string;
  /** Correlation identifier. */
  correlationId: string;
  /** Step name recorded by the runtime. */
  stepName: string;
  /** Message type handled by the transition. */
  messageType: string;
  /** Optional message identifier. */
  messageId?: string | null;
  /** Runtime outcome string. */
  outcome?: string | null;
  /** Optional error message. */
  error?: string | null;
  /** Optional duration in milliseconds. */
  duration?: number | null;
  /** Previous state snapshot. */
  previousState?: Record<string, unknown> | null;
  /** New state snapshot. */
  newState?: Record<string, unknown> | null;
  /** Transition timestamp. */
  transitionAt: Date;
  /** History row creation timestamp. */
  createdAt: Date;
  /** Optional runtime metadata. */
  metadata?: Record<string, unknown> | null;
}

/** Hand-typed database client subset required by the V1 sagas router. */
export interface SagaServiceDatabaseClient {
  /** Saga instance table access. */
  sagaInstance: {
    /** Read one row through the existing saga-name/correlation index, without sorting. */
    findFirst(args: {
      where: { sagaName: string; correlationId: string };
    }): Promise<SagaInstanceDbRecord | null>;
    /** List saga instance records. */
    findMany(args: {
      where?: SagaInstanceWhereInput;
      orderBy: SagaInstanceOrderByInput;
      take?: number;
      skip?: number;
      select?: Readonly<Record<string, boolean>>;
    }): Promise<SagaInstanceDbRecord[]>;
    /** Count saga instance records. */
    count(args: {
      where?: SagaInstanceWhereInput;
    }): Promise<number>;
  };
  /** Saga execution history table access. */
  sagaExecutionHistory: {
    /** List execution history records. */
    findMany(args: {
      where: Pick<SagaInstanceWhereInput, 'sagaName' | 'correlationId'>;
      orderBy: { transitionAt: 'asc' | 'desc' };
      take?: number;
      skip?: number;
    }): Promise<SagaHistoryEntry[]>;
    /** Count execution history records. */
    count(args: {
      where: Pick<SagaInstanceWhereInput, 'sagaName' | 'correlationId'>;
    }): Promise<number>;
  };
}
