/** Serialization and streaming settings shared by server and browser query clients. @module */
import { queryClientHydration } from '../internal/query-client-hydration-registry.ts';

/** A named conversion between a domain value and its JSON representation. */
export interface QueryDataSerializerHandler {
  /** Identify domain values this handler can encode. */
  condition(value: unknown): boolean;
  /** Encode a value that matched the condition. */
  serialize(value: never): unknown;
  /** Validate the wire value and reconstruct the domain value. */
  deserialize(serialized: unknown): unknown;
  /** Skip recursive traversal when the encoded value is already JSON-compatible. */
  readonly isTerminal?: boolean;
}

/** Define a handler whose predicate determines the argument type of serialize. */
export function defineQueryDataSerializerHandler<TValue, TSerialized = unknown>(handler: {
  /** Narrow the value before serialization. */
  condition(value: unknown): value is TValue;
  /** Produce the JSON representation. */
  serialize(value: TValue): TSerialized;
  /** Validate the wire representation before returning a domain value. */
  deserialize(serialized: unknown): TValue;
  /** Skip further traversal of an encoded value. */
  readonly isTerminal?: boolean;
}): QueryDataSerializerHandler {
  return handler;
}

/** Options for serializing query keys and hydrated query data on both ends. */
export interface QueryDataSerializerOptions {
  /** Extend the built-ins by name. An undefined entry disables that handler. */
  readonly handlers?: Readonly<Record<string, QueryDataSerializerHandler | undefined>>;
  /** Omit undefined properties of plain objects. Defaults to true. */
  readonly omitUndefinedProperties?: boolean;
}

/** Detect the environment, force server or browser behavior, or disable stream defaults. */
export type SsrStreamingMode = 'auto' | 'server' | 'client' | false;

/** Hydration settings of a query client created by NetScript. */
export interface QueryClientHydrationConfig {
  /** NetScript query clients always serialize hydrated data as oRPC JSON. */
  readonly enabled: boolean;
  /** The custom serialization settings passed to the query client factory, if any. */
  readonly serializer?: QueryDataSerializerOptions;
}

/** Read the hydration settings of a NetScript query client. Other clients return undefined. */
export function getQueryClientHydrationConfig(
  client: object,
): QueryClientHydrationConfig | undefined {
  return queryClientHydration.get(client);
}
