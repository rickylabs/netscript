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
): Promise<ProcedureOutput<TContract, TAction>> {
  const candidate = Reflect.get(client as object, action);
  if (typeof candidate !== 'function') {
    throw new Error(`Procedure "${String(action)}" was not found on the service client.`);
  }
  const result = isRecord(options) && 'context' in options
    ? Reflect.apply(candidate, client, [input, { context: options.context }])
    : Reflect.apply(candidate, client, [input]);
  return result as Promise<
    ProcedureOutput<TContract, TAction>
  >;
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
  /** Load a query. */
  readonly query: (input: TInput, options: ActionQueryOptions) => Promise<TOutput>;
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
  // The scope sits beside the input. TanStack Query matches object members partially, so
  // [resource, action] still finds every scope and { scope } finds one principal's entries.
  const inputKey = (input: TInput): readonly unknown[] => [
    resource,
    action,
    scope === undefined ? { input } : { input, scope },
  ];
  const actionKey = (): readonly unknown[] =>
    scope === undefined ? [resource, action] : [resource, action, { scope }];

  return {
    queryOptions: (input, options = {}) => ({
      queryKey: [...inputKey(input), ...source.querySuffix(options)],
      queryFn: () => source.query(input, options),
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
