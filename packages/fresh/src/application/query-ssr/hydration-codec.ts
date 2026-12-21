/**
 * Codec and hydration option contracts for `@netscript/fresh/query/ssr`.
 *
 * @module
 */

/** Canonical `0.1.0` oRPC v2 RPCJson wire codec identifier. */
export type DehydratedStateCodec = 'orpc-rpc-json-v2';

/** Options accepted by `hydrateFromDehydrated` (`@netscript/fresh/query/ssr`). */
export interface HydrateFromDehydratedOptions {
  /** Custom JSON serializer handlers structurally identical to `QueryDataSerializerOptions`. */
  readonly serializer?: {
    /** Named handlers extending, overriding, or disabling built-in oRPC handlers. */
    readonly handlers?: Readonly<
      Record<
        string,
        | {
          /** Runtime predicate identifying values handled by this serializer. */
          condition(value: unknown): boolean;
          /** Encode a matched value into JSON-compatible data. */
          serialize(value: never): unknown;
          /** Validate wire data and reconstruct the original value. */
          deserialize(serialized: unknown): unknown;
          /** Skip recursive traversal of serialized output when `true`. */
          readonly isTerminal?: boolean;
        }
        | undefined
      >
    >;
    /** Omit object properties whose value is `undefined`. Default: `true`. */
    readonly omitUndefinedProperties?: boolean;
  };
}
