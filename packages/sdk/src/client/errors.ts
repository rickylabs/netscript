/**
 * Error helpers re-exposed by the SDK for consumer convenience.
 *
 * @module
 */

import {
  cloneORPCError,
  isDefinedError as orpcIsDefinedError,
  ORPCError,
  ResponseError,
} from '@orpc/client';
import type { SdkClientContributionId } from '../ports/sdk-client-contribution.ts';

/** Stable failure codes emitted by SDK client contribution handling. */
export type SdkClientContributionErrorCode =
  | 'SDK_CONTRIBUTION_INVALID'
  | 'SDK_CONTRIBUTION_VERSION'
  | 'SDK_CONTRIBUTION_CONFLICT'
  | 'SDK_CONTRIBUTION_LIMIT'
  | 'SDK_CONTRIBUTION_RUNTIME'
  | 'SDK_CONTEXT_MISSING'
  | 'SDK_HEADER_INVALID'
  | 'SDK_CACHE_PARTITION_INVALID'
  | 'SDK_CONTRIBUTION_TRANSPORT_UNSUPPORTED'
  | 'SDK_PREPARATION_FAILED';

/** Redacted diagnostic shape exposed by SDK client contribution failures. */
export interface SdkClientContributionDiagnostic {
  /** Stable machine-readable failure code. */
  readonly code: SdkClientContributionErrorCode;
  /** Lifecycle phase in which the failure occurred. */
  readonly phase: 'construction' | 'partition' | 'preparation';
  /** Safe contribution identifier, when known. */
  readonly contributionId?: SdkClientContributionId;
  /** Earlier owner or opposing contribution identifier, when relevant. */
  readonly conflictingContributionId?: SdkClientContributionId;
  /** Dot-separated procedure path, when known. */
  readonly procedurePath?: string;
  /** Declared header name, when relevant. */
  readonly headerName?: string;
}

/** Package-owned, redacted error for SDK client contribution failures. */
export class SdkClientContributionError extends Error {
  /** Stable machine-readable failure code. */
  readonly code: SdkClientContributionErrorCode;
  /** Lifecycle phase in which the failure occurred. */
  readonly phase: 'construction' | 'partition' | 'preparation';
  /** Safe contribution identifier, when known. */
  readonly contributionId?: SdkClientContributionId;
  /** Earlier owner or opposing contribution identifier, when relevant. */
  readonly conflictingContributionId?: SdkClientContributionId;
  /** Dot-separated procedure path, when known. */
  readonly procedurePath?: string;
  /** Declared header name, when relevant. */
  readonly headerName?: string;

  /**
   * Create a framework-authored contribution failure from redacted fields.
   *
   * @param diagnostic - Stable diagnostic fields safe for consumer observation.
   */
  constructor(diagnostic: SdkClientContributionDiagnostic) {
    super(`SDK client contribution failure: ${diagnostic.code}`);
    this.name = 'SdkClientContributionError';
    this.code = diagnostic.code;
    this.phase = diagnostic.phase;
    this.contributionId = diagnostic.contributionId;
    this.conflictingContributionId = diagnostic.conflictingContributionId;
    this.procedurePath = diagnostic.procedurePath;
    this.headerName = diagnostic.headerName;
  }

  /** Return the stable redacted diagnostic representation. */
  toJSON(): SdkClientContributionDiagnostic {
    return {
      code: this.code,
      phase: this.phase,
      ...(this.contributionId === undefined ? {} : { contributionId: this.contributionId }),
      ...(this.conflictingContributionId === undefined
        ? {}
        : { conflictingContributionId: this.conflictingContributionId }),
      ...(this.procedurePath === undefined ? {} : { procedurePath: this.procedurePath }),
      ...(this.headerName === undefined ? {} : { headerName: this.headerName }),
    };
  }
}

/**
 * Public shape of an oRPC defined error.
 *
 * @typeParam TCode - Stable error code string.
 * @typeParam TData - Structured error payload.
 */
export interface DefinedError<TCode extends string = string, TData = unknown> extends Error {
  /** Marker used by oRPC to flag defined errors. */
  readonly defined: true;
  /** Stable contract error code. */
  readonly code: TCode;
  /** HTTP status from the transport or the declared contract error, when available. */
  readonly status?: number;
  /** Structured error payload. */
  readonly data: TData;
}

/**
 * Success branch returned by {@link safe}.
 */
export type SafeSuccess<TOutput> = [null, TOutput, null, true] & {
  error: null;
  data: TOutput;
  definedError: null;
  isDefined: false;
  isSuccess: true;
};

/**
 * Failure returned by {@link safe} when `isSuccess` is false. Use `isDefined` or
 * the third tuple item to identify a declared failure and read its payload.
 */
export type SafeFailure<TError = Error> =
  | ([
    Exclude<TError, Error & { defined: boolean; code: string; data: unknown }>,
    undefined,
    null,
    false,
  ] & {
    error: Exclude<TError, Error & { defined: boolean; code: string; data: unknown }>;
    data: undefined;
    definedError: null;
    isDefined: false;
    isSuccess: false;
  })
  | ([
    Extract<TError, Error & { defined: boolean; code: string; data: unknown }> & DefinedError,
    undefined,
    Extract<TError, Error & { defined: boolean; code: string; data: unknown }> & DefinedError,
    false,
  ] & {
    error:
      & Extract<TError, Error & { defined: boolean; code: string; data: unknown }>
      & DefinedError;
    data: undefined;
    definedError:
      & Extract<TError, Error & { defined: boolean; code: string; data: unknown }>
      & DefinedError;
    isDefined: true;
    isSuccess: false;
  });

/**
 * Result returned by {@link safe}. Narrow with `isSuccess` first, then `isDefined` on failure.
 * The tuple is `[error, data, definedError, isSuccess]`.
 */
export type SafeResult<TOutput, TError = Error> =
  | SafeSuccess<TOutput>
  | SafeFailure<TError>;

function createSafeSuccess<TOutput>(data: TOutput): SafeSuccess<TOutput> {
  const tuple = [null, data, null, true] as SafeSuccess<TOutput>;
  tuple.error = null;
  tuple.data = data;
  tuple.definedError = null;
  tuple.isDefined = false;
  tuple.isSuccess = true;
  return tuple;
}

function createSafeFailure<TError>(error: TError): SafeFailure<TError> {
  const definedError = isDefinedError(error) ? error : null;
  return Object.assign([error, undefined, definedError, false], {
    error,
    data: undefined,
    definedError,
    isDefined: definedError !== null,
    isSuccess: false,
  }) as SafeFailure<TError>;
}

/**
 * Narrow a typed failure error to its defined members; prefer `isSuccess` then `isDefined` on `safe` results.
 *
 * Use this predicate when you already have a typed error union. It preserves the
 * defined members of that union; it does not infer contract errors from `unknown`.
 * At runtime this delegates to the installed `@orpc/client` `isDefinedError` guard,
 * including defined errors without an HTTP response.
 *
 * @param error - Error value to test.
 * @returns `true` when the error is an oRPC defined error for the active `@orpc/client` runtime.
 */
export function isDefinedError<T>(error: T): error is
  & Extract<
    T,
    Error & {
      readonly defined: boolean;
      readonly code: string;
      readonly status?: number;
      readonly data: unknown;
    }
  >
  & DefinedError {
  return orpcIsDefinedError(error);
}

function readValidHttpStatus(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined;
}

/**
 * Attach the response status locally without adding it to the v2 wire error.
 * For transports without a response, a declared status still belongs to the contract.
 */
export function clientErrorWithStatus(
  error: unknown,
  contract: object,
  path: readonly string[],
): unknown {
  if (error instanceof ResponseError) {
    return Object.assign(error, { status: error.response.status });
  }
  if (!(error instanceof ORPCError)) return error;
  let status = getErrorHttpStatus(error);
  if (status === undefined && error.defined) {
    let node: unknown = contract;
    for (const key of [...path, '~orpc', 'errorMap', error.code, 'status']) {
      if (!node || typeof node !== 'object' || !Object.hasOwn(node, key)) return error;
      node = Reflect.get(node, key);
    }
    status = readValidHttpStatus(node);
  }
  return status === undefined ? error : Object.assign(cloneORPCError(error), { status });
}

function readDirectHttpStatus(value: object): number | undefined {
  const record = value as { readonly status?: unknown; readonly response?: unknown };
  const directStatus = readValidHttpStatus(record.status);
  if (directStatus !== undefined) {
    return directStatus;
  }

  if (record.response !== null && typeof record.response === 'object') {
    const responseStatus = readValidHttpStatus(
      (record.response as { readonly status?: unknown }).status,
    );
    if (responseStatus !== undefined) {
      return responseStatus;
    }
  }

  return undefined;
}

/**
 * Extract an integer HTTP status code (`100`–`599`) from an RPC or transport error when one is
 * carried on the error or its `.cause` chain.
 *
 * Checks direct `.status` and attached `.response.status` (such as oRPC v2
 * `ResponseError`, `MalformedResponseError`, or response-backed link errors carrying a
 * `StandardResponse` cause). Returns `undefined` when neither the error nor its cause chain
 * attaches an HTTP/response status (for example plain errors, network failures, or statusless
 * response-less errors such as direct oRPC v2 in-process errors).
 *
 * Handle `undefined` for transports without HTTP status information.
 *
 * @param error - Unknown error value thrown by a client call.
 * @returns Integer HTTP status code (`100`–`599`), or `undefined` when no status provenance is present.
 */
export function getErrorHttpStatus(error: unknown): number | undefined {
  const visited = new Set<object>();
  let current: unknown = error;

  for (let depth = 0; depth < 8 && current !== null && typeof current === 'object'; depth++) {
    if (visited.has(current)) {
      return undefined;
    }
    visited.add(current);

    const status = readDirectHttpStatus(current);
    if (status !== undefined) {
      return status;
    }

    current = (current as { readonly cause?: unknown }).cause;
  }

  return undefined;
}

/**
 * Resolve a promise into a result narrowed with `isSuccess` first, then `isDefined` on failure.
 *
 * Tuple destructuring remains supported: `[error, data, definedError, isSuccess]`.
 * The named discriminants distinguish success, contract-defined errors and other
 * failures. A service-client promise preserves the contract error codes and data;
 * a bare promise without error typing has no statically reachable defined arm.
 *
 * @example
 * ```ts
 * import { baseContract } from '@netscript/contracts';
 * import { createServiceClient, safe } from '@netscript/sdk/client';
 * import { z } from 'zod';
 *
 * const contract = {
 *   getUser: baseContract
 *     .input(z.object({ id: z.string() }))
 *     .output(z.object({ name: z.string() })),
 * };
 * const client = createServiceClient({ contract, serviceName: 'users' });
 * const result = await safe(client.getUser({ id: 'user-1' }));
 * if (result.isSuccess) {
 *   console.log(result.data.name);
 * } else if (result.isDefined) {
 *   if (result.error.code === 'NOT_FOUND') {
 *     console.error(result.error.data.resourceType, result.error.data.resourceId);
 *   }
 * } else {
 *   throw result.error;
 * }
 * ```
 *
 * @param promise - Promise to resolve safely.
 * @returns Discriminated result with named properties and supported tuple destructuring.
 */
export async function safe<TOutput, TError = Error>(
  promise: Promise<TOutput> & { __error?: { type: TError } },
): Promise<SafeResult<TOutput, TError>> {
  try {
    return createSafeSuccess(await promise);
  } catch (error) {
    return createSafeFailure<TError>(error as TError);
  }
}
