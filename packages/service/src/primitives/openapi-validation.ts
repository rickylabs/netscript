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
  const invalid = () => new ORPCError('VALIDATION_ERROR', { status, cause: marker });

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
        request: {
          ...request,
          async body() {
            try {
              return await request.body();
            } catch (error) {
              if (error instanceof SyntaxError && !request.signal?.aborted) throw invalid();
              throw error;
            }
          },
        },
      });
    }],
    plugins: [procedureErrors(invalid)],
    customErrorResponseBodyEncoder: (error) =>
      error.cause === marker ? { code: 'VALIDATION_ERROR' } : undefined,
  };
}

/** Translate bounded infrastructure failures before generic logging and error normalization. */
export function procedureErrors(invalid?: () => Error): StandardHandlerPlugin<object> {
  return {
    order: 2000,
    init(options) {
      options.clientInterceptors ??= [];
      options.clientInterceptors.push(async ({ next, signal, input, procedure }) => {
        try {
          return await next();
        } catch (error) {
          if (signal?.aborted) throw error;
          if (
            invalid && (error instanceof InvalidCommandKey ||
              (procedure['~orpc'].inputSchema && error instanceof ORPCError &&
                !error.defined && error.code === 'BAD_REQUEST' &&
                error.cause instanceof ValidationError && Object.is(error.cause.data, input) &&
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
    },
  };
}
