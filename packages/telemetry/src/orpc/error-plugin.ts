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

import { ORPCError } from '@orpc/client';
import type { ValidationError } from '@orpc/contract';
import type { GenericHandlerOptions } from './_types.ts';
import {
  DEFAULT_ORPC_ERROR_STATUS_MAP,
  extractInputKeys,
  isValidErrorHttpStatus,
  resolveErrorHttpStatus,
} from './_utils.ts';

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
function defaultLogger(errorStatusMap?: Readonly<Record<string, number>>): ErrorLogger {
  return {
    error: (ctx) => console.error(JSON.stringify(safeRecord(ctx, 'error', errorStatusMap))),
    warn: (ctx) => console.warn(JSON.stringify(safeRecord(ctx, 'warn', errorStatusMap))),
  };
}

function safeRecord(
  ctx: ErrorContext,
  level: 'error' | 'warn',
  errorStatusMap?: Readonly<Record<string, number>>,
) {
  const { service, procedure, status, timestamp } = ctx;
  const code = Object.hasOwn(DEFAULT_ORPC_ERROR_STATUS_MAP, ctx.code) ||
      (errorStatusMap && Object.hasOwn(errorStatusMap, ctx.code) &&
        isValidErrorHttpStatus(errorStatusMap[ctx.code]))
    ? ctx.code
    : 'UNKNOWN';
  return {
    level,
    service,
    procedure,
    status,
    timestamp,
    code,
    ...(Array.isArray(ctx.validationIssues) ? { issueCount: ctx.validationIssues.length } : {}),
  };
}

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

  const provider = prismaFailure(err);
  if (provider) return provider.status < 500 ? 'client' : 'server';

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
  return Deno.env.get('DENO_ENV') !== 'production' &&
    Deno.env.get('NODE_ENV') !== 'production' &&
    !Deno.env.get('DENO_DEPLOYMENT_ID');
}

// Keep response conversion and diagnostics on the same provider mapping.
function prismaFailure(error: Error & { code?: string }) {
  if (error.name !== 'PrismaClientKnownRequestError' || error instanceof ORPCError) return;
  switch (error.code) {
    case 'P2002':
      return { code: 'CONFLICT', status: 409, message: 'A record with this value already exists' };
    case 'P2025':
      return { code: 'NOT_FOUND', status: 404, message: 'Record not found' };
    case 'P2003':
      return {
        code: 'BAD_REQUEST',
        status: 400,
        message: 'Invalid reference - related record does not exist',
      };
    default:
      return { code: 'INTERNAL_SERVER_ERROR', status: 500, message: undefined };
  }
}

function resolveFailure(
  error: Error & { code?: string; status?: number },
  errorStatusMap?: Readonly<Record<string, number>>,
) {
  return prismaFailure(error) ?? {
    code: error.code || 'INTERNAL_SERVER_ERROR',
    status: resolveErrorHttpStatus(error, errorStatusMap) ?? 500,
    message: undefined,
  };
}

function toORPCError(
  error: Error & { data?: unknown },
  exposeInternal: boolean,
  { code, status, message }: ReturnType<typeof resolveFailure>,
): ORPCError<string, unknown> {
  if (error instanceof ORPCError && isValidErrorHttpStatus(error.status)) return error;
  return new ORPCError(code, {
    ...(error instanceof ORPCError ? { defined: error.defined } : {}),
    status,
    message: !exposeInternal && status >= 500 ? 'Internal server error' : message ?? error.message,
    data: error.data,
    cause: error.cause,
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
      Omit<
        ErrorHandlingPluginOptions,
        'onError' | 'errorClassifier' | 'errorStatusMap' | 'warnOnlyCodes'
      >
    >
    & {
      onError?: ErrorHandlingPluginOptions['onError'];
      warnOnlyCodes?: readonly string[];
      errorClassifier: ErrorClassifier;
      errorStatusMap?: Readonly<Record<string, number>>;
    };

  /**
   * Stable plugin name used by oRPC v2 `OrderablePlugin` ordering.
   */
  readonly name: string = 'netscript-error-handling';

  /**
   * Initialize before LoggingPlugin (900) even if callers register the logger first.
   */
  order = 890;

  /**
   * Create an oRPC error handling plugin.
   */
  constructor(options: ErrorHandlingPluginOptions = {}) {
    const errorStatusMap = options.errorStatusMap;
    this.options = {
      serviceName: options.serviceName ?? 'unknown',
      logger: options.logger ?? defaultLogger(errorStatusMap),
      includeStack: options.includeStack ?? isDevelopment(),
      exposeInternalErrors: options.exposeInternalErrors ?? isDevelopment(),
      errorClassifier: options.errorClassifier ??
        ((error: Error) => classifyErrorWithStatus(error, errorStatusMap)),
      warnOnlyCodes: options.warnOnlyCodes?.slice(),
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

    // The paired logger runs inside this interceptor and sees the original error.
    // Share only a pure projection, never mutable per-request state or error data.
    function project(error: Error & { code?: string; status?: number }) {
      const { code, status } = resolveFailure(error, errorStatusMap);
      const warn = status < 500 && (warnOnlyCodes?.includes(code) ?? true);
      return { code, status, warn };
    }
    Reflect.defineProperty(handlerOptions, Symbol.for('netscript.orpc.failure-projection'), {
      value: project,
      configurable: true,
    });

    // Add client interceptor for procedure-level error handling
    handlerOptions.clientInterceptors ??= [];
    handlerOptions.clientInterceptors.push(async (options) => {
      const procedurePath = options.path.join('.');

      try {
        return await options.next();
      } catch (error) {
        const err = (error ?? new Error()) as Error & {
          code?: string;
          status?: number;
          meta?: unknown;
        };
        const resolved = resolveFailure(err, errorStatusMap);

        // Extract validation error details
        const issues = (err.cause as ValidationError)?.issues;
        const validationIssues = Array.isArray(issues) ? [...issues] : undefined;

        // Build error context
        const context: ErrorContext = {
          procedure: procedurePath,
          service: serviceName,
          inputKeys: extractInputKeys(options.input, 20),
          code: resolved.code,
          cause: err.cause as string ?? 'UNKNOWN',
          status: resolved.status,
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
        const isWarnOnly = warnOnlyCodes?.includes(context.code) ?? context.code === 'NOT_FOUND';

        if (classification === 'client' && isWarnOnly) {
          logger.warn?.(context);
        } else {
          logger.error(context);
        }

        // Call custom error handler if provided
        if (onError) {
          try {
            await onError(err, context);
          } catch {
            console.error('RPC onError handler failed');
          }
        }

        // Transform and rethrow as ORPCError
        throw toORPCError(err, exposeInternalErrors, resolved);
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
