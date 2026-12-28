/**
 * Client calls and TanStack Query options shared by the cached and the direct query factory.
 *
 * Nothing here reads or writes the server cache. A factory passes its own `query` function.
 *
 * @module
 */

import type { ProcedureInput, ProcedureOutput } from '../ports/query-factory.ts';
import type {
  ContractLike,
  ContractProcedureNames,
  ServiceClient,
} from '../ports/service-client.ts';
import type {
  ActionMutationOptions,
  ActionQueryOptions,
  MutationOptionsResult,
  QueryOptionsWithInitialData,
} from '../query-client/types.ts';

/** Marks the key segment that holds the scope of a direct query. */
const SCOPE_KEY_SEGMENT = '$netscript.scope';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Read the per-call client context from action options. */
export function requestContext(options: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(options) || !isRecord(options.context)) return Object.freeze({});
  return options.context;
}

/** Call one procedure on the service client with the context from the action options. */
export function invokeClientProcedureWithOptions<
  TContract extends ContractLike,
  TAction extends ContractProcedureNames<TContract>,
  TContext extends object,
>(
  client: ServiceClient<TContract, TContext>,
  action: TAction,
  input: ProcedureInput<TContract, TAction>,
  options: unknown,
  signal?: AbortSignal,
): Promise<ProcedureOutput<TContract, TAction>> {
  const candidate = Reflect.get(client as object, action);
  if (typeof candidate !== 'function') {
    throw new Error(`Procedure "${String(action)}" was not found on the service client.`);
  }
  const request = {
    ...(isRecord(options) && 'context' in options && { context: options.context }),
    // The client combines this signal with the one in the context.
    ...(signal && { signal }),
  };
  const result = Reflect.apply(
    candidate,
    client,
    Object.keys(request).length === 0 ? [input] : [input, request],
  );
  return result as Promise<
    ProcedureOutput<TContract, TAction>
  >;
}

/** The part of TanStack Query's function context that a direct call uses. */
export interface QueryFunctionSignal {
  readonly signal?: AbortSignal;
}

/** What a factory supplies for the TanStack Query options of one action. */
export interface ActionOptionsSource<TInput, TOutput> {
  readonly resource: string;
  readonly action: string;
  /** Non-secret name of the principal that owns the answers, when the factory has one. */
  readonly scope?: string;
  /** Freshness window used when the caller gives none. */
  readonly staleTime: number;
  /** Partition suffix that the client's contributions declare for these options. */
  readonly querySuffix: (options: unknown) => readonly unknown[];
  /**
   * Load a query. TanStack Query cancels a fetch when its last observer leaves only if the function
   * reads `signal`, so the context is passed on unread.
   */
  readonly query: (
    input: TInput,
    options: ActionQueryOptions,
    context?: QueryFunctionSignal,
  ) => Promise<TOutput>;
  /** Run a mutation. */
  readonly mutate: (input: TInput, options: unknown) => Promise<TOutput>;
}

/** TanStack Query helpers of one action. */
export interface ActionOptions<TInput, TOutput> {
  readonly queryOptions: (
    input: TInput,
    options?: ActionQueryOptions,
  ) => QueryOptionsWithInitialData<TOutput>;
  readonly mutationOptions: (
    options?: ActionMutationOptions,
  ) => MutationOptionsResult<TOutput, TInput>;
  readonly clientKey: (input?: TInput) => readonly unknown[];
}

/** Build the TanStack Query helpers of one action. */
export function createActionOptions<TInput, TOutput>(
  source: ActionOptionsSource<TInput, TOutput>,
): ActionOptions<TInput, TOutput> {
  const { resource, action, scope } = source;
  // TanStack Query matches keys segment by segment and objects by subset. Segments of its own keep
  // a scope out of reach of { input } alone, while [resource, action] still finds every scope.
  const actionKey = (): readonly unknown[] =>
    scope === undefined ? [resource, action] : [resource, action, SCOPE_KEY_SEGMENT, scope];
  const inputKey = (input: TInput): readonly unknown[] => [...actionKey(), { input }];

  return {
    queryOptions: (input, options = {}) => ({
      queryKey: [...inputKey(input), ...source.querySuffix(options)],
      queryFn: (context?: QueryFunctionSignal) => source.query(input, options, context),
      staleTime: options.staleTime ?? source.staleTime,
    }),
    mutationOptions: (options = {}) => {
      const { onSuccess, onError, onSettled, onMutate } = options;
      return {
        mutationKey: actionKey(),
        mutationFn: (input: TInput) => source.mutate(input, options),
        ...(onSuccess && { onSuccess }),
        ...(onError && { onError }),
        ...(onSettled && { onSettled }),
        ...(onMutate && { onMutate }),
      };
    },
    clientKey: (input) => input === undefined ? actionKey() : inputKey(input),
  };
}
