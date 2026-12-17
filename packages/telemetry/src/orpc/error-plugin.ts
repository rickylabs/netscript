/**
 * oRPC Error Handling Plugin
 *
 * Provides centralized error handling for all oRPC handlers:
 * - Catches and logs errors with structured context
 * - Transforms errors into proper oRPC error responses
 * - Prevents verbose try-catch blocks in every handler
 *
 * Follows SOLID principles:
 * - Single Responsibility: Only handles error logging/transformation
 * - Open/Closed: Extend via options without modifying plugin code
 * - Dependency Inversion: Uses abstract logger interface
 *
 * @module
 */

import { readRuntimeEnv } from '../config/runtime-env.ts';
import { ORPCError } from '@orpc/client';
import type { ValidationError } from '@orpc/contract';
import type { GenericHandlerOptions } from './_types.ts';
import { extractInputKeys, isValidErrorHttpStatus, resolveErrorHttpStatus } from './_utils.ts';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Log levels supported by the plugin
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Structured error context for logging
 */
export interface ErrorContext {
  /** Full procedure path (e.g., "v1.users.getStats") */
  procedure: string;
  /** Service name */
  service: string;
  /** Input keys (not values for security) */
  inputKeys: string[];
  /** Error code */
  code: string;
  /** HTTP status code if applicable */
  status?: number;
  /** Error message */
  message: string;
  /** Cause */
  cause?: string;
  /** Stack trace (only in development) */
  stack?: string;
  /** Timestamp */
  timestamp: string;
  /** Additional metadata */
  meta?: Record<string, unknown>;
  /** Validation issues from Zod or oRPC validation */
  validationIssues?: unknown;
}

/**
 * Logger interface - allows custom logger injection
 */
export interface ErrorLogger {
  /** Log an error-level context. */
  error(context: ErrorContext): void;
  /** Log a warning-level context. */
  warn?(context: ErrorContext): void;
}

/**
 * Default console logger implementation
 */
const defaultLogger: ErrorLogger = {
  error(ctx: ErrorContext) {
    console.error(JSON.stringify({
      level: 'error',
      service: ctx.service,
      procedure: ctx.procedure,
      code: ctx.code,
      message: ctx.message,
      status: ctx.status,
      inputKeys: ctx.inputKeys,
      timestamp: ctx.timestamp,
      ...(ctx.stack ? { stack: ctx.stack } : {}),
      ...(ctx.meta ? { meta: ctx.meta } : {}),
      ...(ctx.validationIssues ? { validationIssues: ctx.validationIssues } : {}),
    }));
  },
  warn(ctx: ErrorContext) {
    console.warn(JSON.stringify({
      level: 'warn',
      service: ctx.service,
      procedure: ctx.procedure,
      code: ctx.code,
      message: ctx.message,
      timestamp: ctx.timestamp,
    }));
  },
};

/**
 * Error classification for different handling strategies
 */
export type ErrorClassification =
  | 'client' // 4xx - client errors (validation, not found, etc.)
  | 'server' // 5xx - server errors (db failure, unexpected)
  | 'transient'; // Retriable errors (timeout, connection)

/**
 * Error classifier function type
 */
export type ErrorClassifier = (error: Error) => ErrorClassification;

/**
 * Options for the ErrorHandlingPlugin
 */
export interface ErrorHandlingPluginOptions {
  /**
   * Service name for logging context
   */
  serviceName?: string;

  /**
   * Custom logger implementation
   * @default Console logger
   */
  logger?: ErrorLogger;

  /**
   * Whether to include stack traces in logs
   * @default true in development, false in production
   */
  includeStack?: boolean;

  /**
   * Whether to expose internal error details to clients
   * @default false (security best practice)
   */
  exposeInternalErrors?: boolean;

  /**
   * Custom error classifier for categorization
   */
  errorClassifier?: ErrorClassifier;

  /**
   * Error codes that should be logged as warnings instead of errors
   * (e.g., NOT_FOUND, VALIDATION_ERROR)
   */
  warnOnlyCodes?: string[];

  /**
   * Callback for custom error processing (e.g., send to error tracking service)
   */
  onError?: (error: Error, context: ErrorContext) => void | Promise<void>;

  /**
   * Optional error-code to HTTP-status map used when thrown errors omit `.status`.
   */
  errorStatusMap?: Readonly<Record<string, number>>;
}

// ============================================================================
// DEFAULT ERROR CLASSIFIER
// ============================================================================

/**
 * Default error classification based on error code/status
 */
function classifyErrorWithStatus(
  error: Error,
  errorStatusMap?: Readonly<Record<string, number>>,
): ErrorClassification {
  const err = error as Error & { code?: string; status?: number };

  // Known client errors
  const clientCodes = [
    'BAD_REQUEST',
    'VALIDATION_ERROR',
    'NOT_FOUND',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'CONFLICT',
    'UNPROCESSABLE_ENTITY',
  ];

  if (err.code && clientCodes.includes(err.code)) {
    return 'client';
  }

  // Check HTTP status (explicit or resolved via errorStatusMap / standard codes)
  const resolvedStatus = resolveErrorHttpStatus(err, errorStatusMap);
  if (resolvedStatus !== undefined) {
    if (resolvedStatus >= 400 && resolvedStatus < 500) return 'client';
    if (resolvedStatus === 503 || resolvedStatus === 504) return 'transient';
  }

  // Transient errors
  const transientPatterns = [
    /timeout/i,
    /ECONNREFUSED/,
    /ECONNRESET/,
    /ETIMEDOUT/,
    /connection.*failed/i,
  ];

  if (transientPatterns.some((p) => p.test(err.message))) {
    return 'transient';
  }

  return 'server';
}

/**
 * Determine if we're in development mode
 */
function isDevelopment(): boolean {
  const env = readRuntimeEnv('DENO_ENV') || readRuntimeEnv('NODE_ENV');
  return env !== 'production';
}

/**
 * Transform any error into an ORPCError
 */
function toORPCError(
  error: Error,
  exposeInternal: boolean,
  errorStatusMap?: Readonly<Record<string, number>>,
): ORPCError<string, unknown> {
  // Already an ORPCError with a valid HTTP error status — return as is.
  // If an ORPCError carries an out-of-range status (e.g. 0 or 700), sanitize it so
  // fetch Response construction never rejects with RangeError.
  if (error instanceof ORPCError) {
    if (isValidErrorHttpStatus(error.status)) {
      return error;
    }
    const sanitizedStatus = resolveErrorHttpStatus(error, errorStatusMap) ?? 500;
    return new ORPCError(error.code, {
      defined: error.defined,
      status: sanitizedStatus,
      message: !exposeInternal && sanitizedStatus >= 500 ? 'Internal server error' : error.message,
      data: error.data,
      cause: error.cause,
    });
  }

  // Check if it's an error-like object with code/status
  const err = error as Error & {
    code?: string;
    status?: number;
    data?: unknown;
    meta?: Record<string, unknown>;
  };

  // Determine error code
  let code = err.code || 'INTERNAL_SERVER_ERROR';
  let status = resolveErrorHttpStatus(err, errorStatusMap) ?? 500;
  let message = error.message;

  // Handle Prisma errors
  if (error.name === 'PrismaClientKnownRequestError') {
    const prismaErr = error as Error & { code: string; meta?: Record<string, unknown> };

    switch (prismaErr.code) {
      case 'P2002':
        code = 'CONFLICT';
        status = 409;
        message = 'A record with this value already exists';
        break;
      case 'P2025':
        code = 'NOT_FOUND';
        status = 404;
        message = 'Record not found';
        break;
      case 'P2003':
        code = 'BAD_REQUEST';
        status = 400;
        message = 'Invalid reference - related record does not exist';
        break;
      default:
        code = 'INTERNAL_SERVER_ERROR';
        status = 500;
        message = exposeInternal ? error.message : 'Database operation failed';
    }
  }

  // Don't expose internal error details in production
  if (!exposeInternal && status >= 500) {
    message = 'Internal server error';
  }

  return new ORPCError(code, {
    status,
    message,
    data: err.data,
    cause: err.cause,
  });
}

// ============================================================================
// PLUGIN IMPLEMENTATION
// ============================================================================

/**
 * ErrorHandlingPlugin for oRPC handlers.
 *
 * Provides centralized error handling with:
 * - Structured error logging with context
 * - Error classification (client/server/transient)
 * - Automatic transformation to ORPCError
 * - Prisma error handling
 * - Optional error tracking integration
 *
 * @example
 * ```ts
 * import { createRPCHandler, type ServiceRouter } from '@netscript/service';
 * import { ErrorHandlingPlugin } from '@netscript/telemetry/orpc';
 *
 * declare const router: ServiceRouter;
 *
 * const rpcHandler = createRPCHandler(router, {
 *   errorHandling: false,
 *   plugins: [
 *     new ErrorHandlingPlugin({
 *       serviceName: 'users',
 *       warnOnlyCodes: ['NOT_FOUND', 'VALIDATION_ERROR'],
 *     }),
 *   ],
 * });
 * ```
 */
export class ErrorHandlingPlugin {
  private readonly options:
    & Required<
      Omit<ErrorHandlingPluginOptions, 'onError' | 'errorClassifier' | 'errorStatusMap'>
    >
    & {
      onError?: ErrorHandlingPluginOptions['onError'];
      errorClassifier: ErrorClassifier;
      errorStatusMap?: Readonly<Record<string, number>>;
    };

  /**
   * Stable plugin name used by oRPC v2 `OrderablePlugin` ordering.
   */
  readonly name: string = 'netscript-error-handling';

  /**
   * Plugin order - run after tracing plugin to have span context
   */
  order = 900;

  /**
   * Create an oRPC error handling plugin.
   */
  constructor(options: ErrorHandlingPluginOptions = {}) {
    const errorStatusMap = options.errorStatusMap;
    this.options = {
      serviceName: options.serviceName ?? 'unknown',
      logger: options.logger ?? defaultLogger,
      includeStack: options.includeStack ?? isDevelopment(),
      exposeInternalErrors: options.exposeInternalErrors ?? isDevelopment(),
      errorClassifier: options.errorClassifier ??
        ((error: Error) => classifyErrorWithStatus(error, errorStatusMap)),
      warnOnlyCodes: options.warnOnlyCodes ?? ['NOT_FOUND'],
      onError: options.onError,
      errorStatusMap,
    };
  }

  /**
   * Initialize the plugin by adding interceptors to the handler options.
   */
  init(handlerOptions: GenericHandlerOptions, _router?: unknown): GenericHandlerOptions {
    const {
      serviceName,
      logger,
      includeStack,
      exposeInternalErrors,
      errorClassifier,
      warnOnlyCodes,
      onError,
      errorStatusMap,
    } = this.options;

    // Add client interceptor for procedure-level error handling
    handlerOptions.clientInterceptors ??= [];
    handlerOptions.clientInterceptors.push(async (options) => {
      const procedurePath = options.path.join('.');

      try {
        return await options.next();
      } catch (error) {
        const err = error as Error & { code?: string; status?: number; meta?: unknown };
        const resolvedStatus = resolveErrorHttpStatus(err, errorStatusMap);

        // Extract validation error details
        const validationIssues = (err.cause as ValidationError)?.issues
          ? [...(err.cause as ValidationError).issues]
          : undefined;

        // Build error context
        const context: ErrorContext = {
          procedure: procedurePath,
          service: serviceName,
          inputKeys: extractInputKeys(options.input, 20),
          code: err.code ?? 'UNKNOWN',
          cause: err.cause as string ?? 'UNKNOWN',
          status: resolvedStatus,
          message: err.message,
          timestamp: new Date().toISOString(),
          ...(includeStack && err.stack ? { stack: err.stack } : {}),
          ...(err.meta ? { meta: err.meta as Record<string, unknown> } : {}),
          // Add validation issues to context
          ...(validationIssues ? { validationIssues } : {}),
        };

        // Classify error
        const classification = errorClassifier(err);

        // Log based on classification and warn-only codes
        const isWarnOnly = warnOnlyCodes.includes(context.code);

        if (classification === 'client' && isWarnOnly) {
          logger.warn?.(context);
        } else {
          logger.error(context);
        }

        // Call custom error handler if provided
        if (onError) {
          try {
            await onError(err, context);
          } catch (handlerError) {
            console.error('Error in onError handler:', handlerError);
          }
        }

        // Transform and rethrow as ORPCError
        throw toORPCError(err, exposeInternalErrors, errorStatusMap);
      }
    });

    return handlerOptions;
  }
}

// ============================================================================
// FACTORY FUNCTION
// ============================================================================

/**
 * Create an ErrorHandlingPlugin instance.
 *
 * @param options - Plugin options
 * @returns A new ErrorHandlingPlugin instance
 *
 * @example
 * ```ts
 * declare const errorTracker: { capture(error: Error, extra: object): Promise<void> };
 *
 * const plugin = createErrorHandlingPlugin({
 *   serviceName: 'users',
 *   onError: async (error, ctx) => {
 *     // Send to error tracking service
 *     await errorTracker.capture(error, ctx);
 *   },
 * });
 * ```
 */
export function createErrorHandlingPlugin(
  options?: ErrorHandlingPluginOptions,
): ErrorHandlingPlugin {
  return new ErrorHandlingPlugin(options);
}
