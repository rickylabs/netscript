/**
 * Service-client contracts for SDK oRPC integration.
 *
 * @module
 */

import type { ValidateSdkClientContributions } from './sdk-client-contribution.ts';

/**
 * Minimal structural representation of a standard-schema-compatible type.
 */
export interface ContractSchema {
  /** Standard-schema metadata used for type inference. */
  readonly '~standard': {
    /** Optional inferred input/output types exposed by the schema library. */
    readonly types?: {
      /** Procedure input type. */
      readonly input: unknown;
      /** Procedure output type. */
      readonly output: unknown;
    };
  };
}

/**
 * Infer the input type from a standard schema.
 */
export type ContractSchemaInput<TSchema> = TSchema extends {
  readonly '~standard': {
    readonly types?: {
      readonly input: infer TInput;
    };
  };
} ? TInput
  : unknown;

/**
 * Infer the output type from a standard schema.
 */
export type ContractSchemaOutput<TSchema> = TSchema extends {
  readonly '~standard': {
    readonly types?: {
      readonly output: infer TOutput;
    };
  };
} ? TOutput
  : TSchema extends { parse(value: unknown): infer TOutput } ? TOutput
  : unknown;

/**
 * Public `~orpc` metadata used by NetScript to derive client typing from a
 * contract object without exposing private upstream helper types.
 */
export interface ContractProcedureMetadata<
  TInputSchema = unknown,
  TOutputSchema = unknown,
> {
  /** Input validation schema for the procedure. */
  readonly __TInputSchema?: { readonly type: TInputSchema };
  /** Output validation schema for the procedure. */
  readonly __TOutputSchema?: { readonly type: TOutputSchema };
}

/**
 * NetScript-owned procedure schema marker for package-generated contract factories.
 */
export interface NetScriptProcedureSchemas<
  TInputSchema = unknown,
  TOutputSchema = unknown,
> {
  /** Input validation schema for the procedure. */
  readonly inputSchema: TInputSchema;
  /** Output validation schema for the procedure. */
  readonly outputSchema: TOutputSchema;
}

/**
 * Minimal structural representation of an oRPC contract procedure.
 */
export interface ContractProcedureLike<
  TInputSchema = unknown,
  TOutputSchema = unknown,
> {
  /** NetScript-owned schema marker used when upstream metadata is intentionally opaque. */
  readonly __netscriptSchemas?: NetScriptProcedureSchemas<TInputSchema, TOutputSchema>;
  /** Public oRPC metadata container. */
  readonly '~orpc': ContractProcedureMetadata<TInputSchema, TOutputSchema>;
}

/**
 * Recursive structural representation of an oRPC contract router.
 */
export type ContractLike = ContractProcedureLike | { readonly [key: string]: ContractLike };

/**
 * Procedure names available on a contract router.
 */
export type ContractProcedureNames<TContract> =
  & {
    [K in keyof TContract]: TContract[K] extends ContractProcedureLike ? K : never;
  }[keyof TContract]
  & string;

/**
 * Input payload for a contract procedure node.
 */
export type ProcedureInputFromNode<TNode> = TNode extends ContractProcedureLike<
  infer TInputSchema,
  unknown
>
  ? TNode extends { readonly __netscriptSchemas: { readonly inputSchema: infer TSchema } }
    ? ContractSchemaInput<TSchema>
  : ContractSchemaInput<TInputSchema>
  : never;

/**
 * Output payload for a contract procedure node.
 */
export type ProcedureOutputFromNode<TNode> = TNode extends ContractProcedureLike<
  unknown,
  infer TOutputSchema
>
  ? TNode extends { readonly __netscriptSchemas: { readonly outputSchema: infer TSchema } }
    ? ContractSchemaOutput<TSchema>
  : ContractSchemaOutput<TOutputSchema>
  : never;

/**
 * Procedure metadata carried by a contract procedure node.
 */
export type ProcedureMetaFromNode<TNode> = TNode extends {
  readonly '~orpc': { readonly meta: infer TMeta };
} ? PropertyKey extends keyof TMeta ? import('@netscript/contracts').BaseContractMeta : TMeta
  : Record<never, never>;

/**
 * Per-call service client context.
 */
export interface ServiceClientContext {
  /** Abort signal forwarded to the underlying HTTP request. */
  signal?: AbortSignal;
  /** Fetch cache mode forwarded to `fetch`. */
  cache?: RequestCache;
  /** Retry count or resolver for stream-style subscriptions. */
  retry?: number | Promise<number> | ((attempt: number) => number | Promise<number>);
  /** Retry delay or resolver. */
  retryDelay?:
    | number
    | Promise<number>
    | ((attempt: number, error: unknown) => number | Promise<number>);
  /** Retry decision or resolver. */
  shouldRetry?:
    | boolean
    | Promise<boolean>
    | ((attempt: number, error: unknown) => boolean | Promise<boolean>);
  /** Retry callback hook. */
  onRetry?: (attempt: number, error: unknown) => void | Promise<void>;
  /** Explicit trace headers used when auto-detection cannot cross async boundaries. */
  traceHeaders?: {
    /** W3C `traceparent` header value. */
    traceparent?: string;
    /** Optional W3C `tracestate` header value. */
    tracestate?: string;
  } | null;
}

/** HTTP methods selectable by the NetScript SDK transport policy. */
export type SdkClientHttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE';

/** Immutable inputs supplied to a service-client HTTP method override. */
export interface SdkClientTransportPolicyMethodOptions {
  /** NetScript-owned procedure path and metadata. */
  readonly procedure: import('./sdk-client-contribution.ts').SdkClientProcedureDescriptor;
  /** Borrowed procedure input for this logical call. */
  readonly input: unknown;
  /** Method inferred from the contract before an override is applied. */
  readonly inferredMethod: SdkClientHttpMethod;
}

/** Narrow, upstream-neutral override for SDK-owned transport policy. */
export interface SdkClientTransportPolicy {
  /** Compress eligible HTTP request bodies. Off by default. */
  readonly requestCompression?: {
    /** Minimum bytes to compress. Defaults to 1024. */
    readonly threshold?: number;
    /** Compression format. Defaults to gzip. */
    readonly encoding?: 'gzip' | 'deflate' | 'deflate-raw';
  };
  /** Honor Retry-After on HTTP GET responses with status 429 or 503. Disabled by default. */
  readonly retryAfter?: {
    /** Maximum attempts including the initial request. */
    readonly maxAttempts: number;
    /** Maximum elapsed milliseconds for scheduling another attempt. */
    readonly maxWaitMs: number;
  };
  /** Select an incoming request as the identity for a private, per-origin HTTP cookie jar. */
  readonly cookieJar?: () => Request;
  /**
   * Fetch credentials mode of every HTTP request. Fetch applies `same-origin` when omitted.
   *
   * `include` makes a browser send its cookies to a service on another origin. The service must
   * allow the page's origin and credentials through CORS. The answers depend on the signed-in
   * session, so these calls use `no-store`, skip GET deduplication and stay out of shared query
   * caches. A client takes cookies from the browser or from `cookieJar`, never from both.
   */
  readonly credentials?: RequestCredentials;
  /** Milliseconds until the call returns a result or a stream. Disabled by default. */
  readonly timeout?: number;
  /** Maximum lifetime in milliseconds once a stream opens. Disabled by default. */
  readonly streamingTimeout?: number;
  /** Override the contract-derived HTTP method for one logical call. */
  readonly method?: (
    options: Readonly<SdkClientTransportPolicyMethodOptions>,
  ) => SdkClientHttpMethod;
}

/**
 * Optional second argument passed to service-client methods.
 */
export interface ServiceRequestOptions<
  TContext extends object = ServiceClientContext,
> {
  /** Per-request service client context. */
  readonly context?: TContext;
}

/** @internal Required keys used to select the request-options tuple shape. */
export type RequiredKeys<TContext extends object> = {
  [K in keyof TContext]-?: Record<never, never> extends Pick<TContext, K> ? never : K;
}[keyof TContext];

/** Optional or required request-options tuple based on the client context. */
export type ServiceRequestRest<TContext extends object = ServiceClientContext> =
  RequiredKeys<TContext> extends never ? [options?: ServiceRequestOptions<TContext>]
    : [options: { readonly context: TContext }];

/**
 * Argument tuple for a service-client method.
 *
 * Mirrors oRPC's `ClientRest`: when the procedure input accepts `undefined`
 * the input argument may be omitted (`client.me()`), unless the client context
 * has required keys, in which case the options argument must still be passed.
 */
export type ServiceClientArgs<TInput, TContext extends object = ServiceClientContext> =
  undefined extends TInput
    ? RequiredKeys<TContext> extends never
      ? [input?: TInput, options?: ServiceRequestOptions<TContext>]
    : [input: TInput, options: { readonly context: TContext }]
    : [input: TInput, ...request: ServiceRequestRest<TContext>];

/**
 * Typed service-client method derived from a contract procedure.
 */
export type ServiceClientMethod<
  TInput,
  TOutput,
  TError = Error,
  TContext extends object = ServiceClientContext,
> = (
  ...args: ServiceClientArgs<TInput, TContext>
) => Promise<TOutput> & { __error?: { type: TError } };

/**
 * Compile-time marker that preserves the source contract for inference.
 */
export interface ServiceClientContract<TContract extends ContractLike> {
  /** Contract marker used only by TypeScript inference. */
  readonly __netscriptServiceContract?: TContract;
}

/**
 * Recursive callable/router shape for a typed service client.
 */
export type ServiceClientShape<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
> = TContract extends ContractProcedureLike ? ServiceClientMethod<
    ProcedureInputFromNode<TContract>,
    ProcedureOutputFromNode<TContract>,
    TContract extends {
      readonly '~orpc': {
        readonly errorMap: infer TErrorMap extends Record<string, object | undefined>;
      };
    } ?
        | {
          [K in keyof TErrorMap]-?: K extends string ? TErrorMap[K] extends object ?
                & Error
                & {
                  // oRPC v2 identifies errors by this brand in native safe() and isDefinedError().
                  readonly name: 'ORPCError' & { __brand: 'ORPCError' };
                  readonly defined: true;
                  readonly code: K;

                  readonly data: TErrorMap[K] extends { readonly data: infer Schema }
                    ? [Schema] extends [undefined] ? undefined : ContractSchemaOutput<Schema>
                    : undefined;
                  // Mirrors ORPCError#toJSON so oRPC's native safe()/isDefinedError narrow too.
                  toJSON(): {
                    readonly defined: boolean;
                    readonly code: K;
                    readonly message: string;
                    readonly data: TErrorMap[K] extends { readonly data: infer Schema }
                      ? [Schema] extends [undefined] ? undefined : ContractSchemaOutput<Schema>
                      : undefined;
                  };
                }
                & (TErrorMap[K] extends { readonly status: number } ? { readonly status: number }
                  : { readonly status?: number })
            : never
            : never;
        }[keyof TErrorMap]
        | Error
      : Error,
    TContext
  >
  : {
    [K in keyof TContract]: TContract[K] extends ContractLike
      ? ServiceClient<TContract[K], TContext>
      : never;
  };

/**
 * Typed service client derived from a contract router.
 */
export type ServiceClient<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
> =
  & ServiceClientShape<TContract, TContext>
  & ServiceClientContract<TContract>;

/**
 * Resolve the base URL of a service for one protocol.
 *
 * The service client calls the resolver lazily, once per request, with the client's
 * `serviceName` and `protocol`, and keeps only the returned URL's origin. Throw to report an
 * unresolvable service; the call rejects with that error. The default resolver is
 * `getServiceUrl` from `@netscript/sdk/discovery`, which reads Vite `import.meta.env` and then
 * `Deno.env`. Supply your own on a runtime that has neither, such as React Native.
 *
 * @example Supply the origin from app configuration
 * ```ts
 * import type { ServiceUrlResolver } from '@netscript/sdk/client';
 *
 * const origins: Readonly<Record<string, string>> = { orders: 'https://api.example.com' };
 * const resolveServiceUrl: ServiceUrlResolver = (serviceName) => {
 *   const origin = origins[serviceName];
 *   if (origin === undefined) throw new Error(`No origin configured for "${serviceName}"`);
 *   return origin;
 * };
 * ```
 */
export type ServiceUrlResolver = (
  serviceName: string,
  protocol: 'http' | 'https',
) => string | URL;

/**
 * Transport discriminated union accepted by `createServiceClient()` and `defineServices()`.
 */
export type ServiceClientTransport =
  | {
    /** Dispatch RPC requests over HTTP(S) using service discovery or `resolveServiceUrl`. */
    readonly kind: 'http';
  }
  | {
    /**
     * Dispatch RPC requests to a mounted in-process service app via the Web Fetch link.
     * Constructed exclusively via `createInProcessTransport()` from `@netscript/sdk/in-process`.
     */
    readonly kind: 'in-process';
    /** Binding mode recorded for diagnostics (`'direct'` or `'registry'`). */
    readonly mode: 'direct' | 'registry';
  };

/**
 * Options for creating a discovered service client.
 *
 * @typeParam TContract - Contract used by the service.
 */
export interface CreateServiceClientOptions<
  TContract extends ContractLike,
  TContributions extends readonly object[] = readonly [],
> {
  /** Contract definition used for client typing and HTTP method inference. */
  contract: TContract;
  /** Service name registered in Aspire / NetScript config. */
  serviceName: string;
  /** Optional router name used for URL path construction. */
  routerName?: string;
  /** Resolved protocol for service discovery. */
  protocol?: 'http' | 'https';
  /** Base API RPC path. */
  apiPath?: string;
  /** API version segment. */
  apiVersion?: string;
  /**
   * Compatibility-only explicit port selection. The value is accepted but ignored.
   *
   * @deprecated Configure explicit service addresses through discovery instead. This option is a
   * no-op and will be removed in a future major version.
   */
  port?: number;
  /**
   * Compatibility-only request timeout in milliseconds. The value is accepted but ignored.
   *
   * @deprecated Use `transportPolicy.timeout` or a per-call `AbortSignal`. This option is a no-op and
   * will be removed in a future major version.
   */
  timeout?: number;
  /** HTTP method selection and optional request and stream deadlines. */
  transportPolicy?: SdkClientTransportPolicy;
  /** Whether to propagate trace context headers automatically. */
  propagateTraceContext?: boolean;
  /**
   * Resolve the service URL for each call instead of using Aspire discovery.
   *
   * Defaults to `getServiceUrl` from `@netscript/sdk/discovery`. Compose
   * `resolveServiceUrlFromSources` to read an explicit environment bag.
   */
  resolveServiceUrl?: ServiceUrlResolver;
  /** Client transport mode. Defaults to `{ kind: 'http' }`. */
  readonly transport?: ServiceClientTransport;
  /** Explicit literal tuple of typed SDK client contributions. */
  contributions?:
    & TContributions
    & ValidateSdkClientContributions<TContributions>;
}
