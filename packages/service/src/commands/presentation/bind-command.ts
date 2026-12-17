import { evictCacheKeys } from '@netscript/kv/singleflight';
import { createOtelDenoMeter } from '@netscript/telemetry/otel';
import { ORPCError } from '@orpc/server';
import { injectContext } from '@netscript/telemetry';
import {
  COMMAND_HTTP_INGRESS,
  type CommandHttpIngress,
  InvalidCommandKey,
  redactedProcedureError,
} from '../../middleware/command-ingress.ts';
import {
  CORRELATION_REQUEST_ID_SYMBOL,
  isPrincipalLike,
} from '../../middleware/procedure-pipeline-helpers.ts';
import {
  isVerifiedPrincipalTrusted,
  validatePrincipalExpiry,
} from '../../runtime/verified-principal.ts';
import {
  commandDigest,
  commandString,
  frozenCommandInput,
} from '../application/command-identity.ts';
import { requireBindingPolicy } from '../application/create-command-executor.ts';
import { commandHandler } from '../application/define-command.ts';
import type { CommandDefinition } from '../domain/definition.ts';
import type { CommandExecutor } from '../domain/execution.ts';
import { CommandError } from '../domain/failure.ts';
import type { CommandEnvelope } from '../domain/values.ts';
import type { BoundCommand, CommandBindingOptions } from './binding.ts';

function clientKey(
  key: string | undefined,
  required: boolean,
  http: boolean,
  mode: 'literal' | 'sha256-hex',
): string | undefined | Promise<string> {
  if (key === undefined && !required) return;
  if (
    !commandString(key, 256, mode === 'literal' ? 16 : 1) || !key.trim() ||
    key.includes(',') || (http && !/^[!-~]+$/.test(key))
  ) {
    throw new InvalidCommandKey();
  }
  return mode === 'literal' ? key : commandDigest(key);
}

function propagateCancellation(signal?: AbortSignal): never {
  if (
    signal?.aborted &&
    !(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError')
  ) {
    throw signal.reason;
  }
  throw new ORPCError('GATEWAY_TIMEOUT', { status: 504 });
}

function commandFailure<Errors>(
  error: unknown,
  signal: AbortSignal | undefined,
  mapConflict: (error: unknown, constructors: Errors) => never,
  errors: Errors,
  procedure?: { readonly '~orpc': { readonly errorMap: object } },
): never {
  if (signal?.aborted) propagateCancellation(signal);
  if (error instanceof CommandError) {
    switch (error.failure.kind) {
      case 'optimistic_conflict':
      case 'idempotency_key_reuse':
      case 'in_progress':
        return mapConflict(error, errors);
      case 'aborted':
        return propagateCancellation(signal);
      case 'store_failure':
        if (error.failure.retryable) throw redactedProcedureError('SERVICE_UNAVAILABLE', procedure);
    }
  }
  if (
    error instanceof ORPCError && (error.defined ||
      (procedure && Object.hasOwn(procedure['~orpc'].errorMap, error.code) &&
        Reflect.get(procedure['~orpc'].errorMap, error.code)?.status === error.status))
  ) throw error;
  throw new ORPCError('INTERNAL_SERVER_ERROR');
}

/**
 * Bind an authenticated oRPC procedure to one genuine command and executor.
 * Supply the contract's conflict mapper. Local calls own authentication. HTTP uses
 * the verified service identity and detached transport values. Projections must be pure.
 *
 * @example
 * ```ts
 * import { bindCommand, type CommandDefinition, type CommandExecutor } from '@netscript/service/commands';
 * import { throwCommandContractError } from '@netscript/contracts/commands';
 * declare const executor: CommandExecutor<object>;
 * declare const remove: CommandDefinition<'note.remove', { id: number }, number, object>;
 * const handler = bindCommand(executor, remove, {
 *   mapConflict: throwCommandContractError, output: () => undefined,
 * });
 * ```
 */
export function bindCommand<
  Name extends string,
  Input,
  Output,
  Tx,
  Request = Input,
  Reply = Output,
  Errors = unknown,
>(
  executor: CommandExecutor<Tx>,
  definition: CommandDefinition<Name, Input, Output, Tx>,
  options: CommandBindingOptions<Input, Output, Request, Reply, Errors>,
): BoundCommand<Request, Reply, Errors> {
  requireBindingPolicy(executor);
  commandHandler(definition);
  const { input, output, keyMode = 'literal', actor, expectedVersion, mapConflict, invalidate } =
    options;
  if ((keyMode !== 'literal' && keyMode !== 'sha256-hex') || typeof mapConflict !== 'function') {
    throw new TypeError('[netscript.command.binding] invalid binding policy');
  }
  return async ({ context, input: request, errors, signal, procedure }) => {
    if (signal?.aborted) propagateCancellation(signal);
    const http: CommandHttpIngress | undefined = Reflect.get(context, COMMAND_HTTP_INGRESS);
    const principal = context.principal;
    if (
      !isPrincipalLike(principal) ||
      (http
        ? principal !== http.principal || !isVerifiedPrincipalTrusted(principal, {
          serviceId: http.serviceId,
          serviceName: http.serviceName,
          nowMs: Date.now(),
          requireInternalAudience: false,
          usesDefaultInternalPredicate: true,
        }).trusted
        : !validatePrincipalExpiry(principal, Date.now()).ok)
    ) {
      throw redactedProcedureError('UNAUTHORIZED', procedure);
    }
    const key = clientKey(
      http ? http.idempotencyKey : context.idempotencyKey,
      definition.idempotency.mode === 'required',
      !!http,
      keyMode,
    );
    const idempotencyKey = key instanceof Promise ? await key : key;
    if (signal?.aborted) propagateCancellation(signal);
    let envelope: CommandEnvelope<Input>;
    try {
      const origin = actor
        ? actor(principal)
        : { kind: 'principal' as const, subject: principal.subject };
      if (origin.kind !== 'principal') throw new TypeError();
      // An untrusted HTTP request ID must fit the persisted command envelope.
      const correlationId = http
        ? (commandString(http.requestId) ? http.requestId : crypto.randomUUID())
        : Reflect.get(context, CORRELATION_REQUEST_ID_SYMBOL) ?? context.requestId ??
          crypto.randomUUID();
      const headers = injectContext();
      // The conditional options permit identity only for assignable procedure types.
      const value = (input ? input(request, principal) : request) as Input;
      envelope = {
        actor: origin,
        // Keep the invalidation identity stable even if the caller mutates its original input.
        input: invalidate ? frozenCommandInput(value) : value,
        correlationId,
        idempotencyKey,
        expectedVersion: expectedVersion?.(value, principal),
        trace: headers.traceparent === undefined ? undefined : {
          traceparent: headers.traceparent,
          tracestate: headers.tracestate,
        },
      };
    } catch {
      throw new ORPCError('INTERNAL_SERVER_ERROR');
    }

    let value: Output;
    try {
      ({ value } = await executor.execute(definition, envelope, { signal }));
    } catch (error) {
      return commandFailure(error, signal, mapConflict, errors, procedure);
    }
    if (invalidate) {
      // No caller signal here. The transaction is durable and each cache owns its inline deadline.
      try {
        const keys = invalidate({ input: envelope.input, value, principal });
        if (keys instanceof Promise) keys.catch(() => {});
        await evictCacheKeys(keys);
      } catch {
        // KV reports storage failures and repair lifecycle events through ReadCacheOptions.onEvent.
        // Mapping or ownership errors may leave no usable key to retry.
        try {
          createOtelDenoMeter().getMeter('@netscript/service')
            .createCounter('netscript.command.cache.mapping_errors').add(1);
        } catch { /* Diagnostics cannot replace the acknowledged command result. */ }
      }
    }
    try {
      const reply = (output ? output(value, principal) : value) as Reply;
      if (reply instanceof Promise) {
        reply.catch(() => {});
        throw new TypeError();
      }
      return reply;
    } catch {
      throw new ORPCError('INTERNAL_SERVER_ERROR');
    }
  };
}
