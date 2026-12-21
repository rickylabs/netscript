import { TimeoutError } from '@orpc/client';
import type { StandardHandlerPlugin } from '@orpc/server/standard';
import { ORPCError, ValidationError } from '@orpc/server';
import type { OpenAPIHandlerOptions } from '@orpc/openapi/fetch';
import { InvalidCommandKey, redactedProcedureError } from '../middleware/command-ingress.ts';

/** Mark only input errors before the general plugins and oRPC contract error encoder run. */
export function openApiValidation(status: 400 | 422): OpenAPIHandlerOptions<object> {
  if (status !== 400 && status !== 422) {
    throw new TypeError('OpenAPI validationStatus must be 400 or 422');
  }

  // oRPC can reconstruct a declared error during contract validation, retaining its cause.
  const marker = Symbol('netscript.openapi.validation');
  // The codec selects status by code before encoding the response. Keep domain
  // VALIDATION_ERROR declarations independent from request decoding failures.
  const code = status === 400 ? 'BAD_REQUEST' : 'UNPROCESSABLE_ENTITY';
  const invalid = () => new ORPCError(code, { cause: marker });

  return {
    interceptors: [async (options) => {
      const { request } = options;
      const contentType = request.headers['content-type'];
      if (
        contentType &&
        (typeof contentType !== 'string' || !contentType.startsWith('application/json'))
      ) {
        return await options.next();
      }
      // Keep the adapter's lazy, single body read. A SyntaxError from business code never enters here.
      return await options.next({
        ...options,
        async decodeInput() {
          try {
            return await options.decodeInput();
          } catch (error) {
            if (error instanceof SyntaxError && !request.signal?.aborted) throw invalid();
            throw error;
          }
        },
      });
    }],
    plugins: [procedureErrors(invalid)],
    errorResponseBodyEncoder: (error) =>
      error.cause === marker ? { code: 'VALIDATION_ERROR' } : error.toJSON(),
  };
}

/** Translate bounded infrastructure failures before generic logging and error normalization. */
export function procedureErrors(invalid?: () => Error): StandardHandlerPlugin<object> {
  return {
    name: 'netscript-procedure-errors',
    after: ['netscript-logging', 'netscript-error-handling', 'netscript-tracing'],
    init(options) {
      options.clientInterceptors ??= [];
      options.clientInterceptors.push(async ({ next, signal, input, procedure }) => {
        try {
          return await next();
        } catch (error) {
          if (error instanceof TimeoutError) {
            throw new ORPCError('GATEWAY_TIMEOUT', { message: 'Request timed out', cause: error });
          }
          if (signal?.aborted) throw error;
          if (
            invalid && (error instanceof InvalidCommandKey ||
              (procedure['~orpc'].inputSchemas?.length && error instanceof ORPCError &&
                !error.defined && error.code === 'BAD_REQUEST' &&
                error.cause instanceof ValidationError &&
                // Chained inputs validate a merged value after the first schema.
                (Object.is(error.cause.invalidData, input) ||
                  (procedure['~orpc'].inputSchemas.length > 1 &&
                    error.message === 'Input validation failed' &&
                    error.cause.message === error.message)) &&
                Array.isArray(error.data?.issues)))
          ) throw invalid();
          if (
            error instanceof Error && !(error instanceof ORPCError) &&
            Reflect.get(error, 'code') === 'READ_CACHE_UNAVAILABLE'
          ) {
            const reason = Reflect.get(error, 'reason');
            if (reason === 'capacity' || reason === 'deadline' || reason === 'storage') {
              throw redactedProcedureError('SERVICE_UNAVAILABLE', procedure);
            }
          }
          throw error;
        }
      });
      return options;
    },
  };
}
