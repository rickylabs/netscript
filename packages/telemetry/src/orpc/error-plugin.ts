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
import { ORPCError, TimeoutError } from '@orpc/client';
import type { ValidationError } from '@orpc/contract';
import { dbFailure, toSanitizedDbOrpcError } from './_db-error.ts';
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
   * Limit 4xx warnings to these codes. Omit for all 4xx responses, or pass
   * an empty list to log every failure as an error.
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

  if (error instanceof TimeoutError) return 'transient';
  const db = dbFailure(err);
  if (db) return db.retryable ? 'transient' : db.status < 500 ? 'client' : 'server';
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
  return readRuntimeEnv('DENO_ENV') !== 'production' &&
    readRuntimeEnv('NODE_ENV') !== 'production' &&
    !readRuntimeEnv('DENO_DEPLOYMENT_ID');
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
  if (error instanceof TimeoutError) {
    return { code: 'GATEWAY_TIMEOUT', status: 504, message: 'Request timed out' };
  }
  return dbFailure(error) ?? prismaFailure(error) ?? {
    code: error.code || 'INTERNAL_SERVER_ERROR',
    status: resolveErrorHttpStatus(error, errorStatusMap) ?? 500,
    message: undefined,
  };
}

function toORPCError(
  error: Error & { data?: unknown },
  exposeInternal: boolean,
  resolved: ReturnType<typeof resolveFailure>,
): ORPCError<string, unknown> {
  if ('dbCode' in resolved) return toSanitizedDbOrpcError(resolved, exposeInternal);
  const { code, status, message } = resolved;
  if (error instanceof ORPCError && (error.defined || exposeInternal || status < 500)) return error;
  return new ORPCError(code, {
    message: !exposeInternal && status >= 500 ? 'Internal server error' : message ?? error.message,
    data: error.data,
    cause: error instanceof TimeoutError ? error : error.cause,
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
        'onError' | 'errorClassifier' | 'errorStatusMap' | 'warnOnlyCodes' | 'logger'
      >
    >
    & {
      onError?: ErrorHandlingPluginOptions['onError'];
      logger?: ErrorLogger;
      warnOnlyCodes?: readonly string[];
      errorClassifier: ErrorClassifier;
      errorStatusMap?: Readonly<Record<string, number>>;
    };

  /**
   * Stable plugin name used by oRPC v2 `OrderablePlugin` ordering.
   */
  readonly name: string = 'netscript-error-handling';

  /**
   * Initialize before LoggingPlugin even if callers register the logger first.
   */
  readonly before: readonly string[] = ['netscript-logging'];

  /**
   * Create an oRPC error handling plugin.
   */
  constructor(options: ErrorHandlingPluginOptions = {}) {
    const errorStatusMap = options.errorStatusMap;
    this.options = {
      serviceName: options.serviceName ?? 'unknown',
      logger: options.logger,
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
  init<T extends object>(options: T): T {
    const handlerOptions: GenericHandlerOptions = options;
    const {
      serviceName,
      logger: customLogger,
      includeStack,
      exposeInternalErrors,
      errorClassifier,
      warnOnlyCodes,
      onError,
      errorStatusMap,
    } = this.options;

    const logger = customLogger ?? defaultLogger(errorStatusMap);
    const owner = Symbol.for('netscript.orpc.failure-owner');
    if (customLogger) {
      Object.defineProperty(handlerOptions, owner, { value: 'custom', configurable: true });
    }
    function shouldWarn(error: Error, code: string, status: number) {
      const classification = errorClassifier(error);
      return classification === 'client' && status >= 400 && status < 500 &&
        (warnOnlyCodes?.includes(code) ?? true);
    }

    // Only the owner of the record classifies the original error. Plugin ordering
    // places the paired logger inside this interceptor even when registered first.
    function project(error: Error & { code?: string; status?: number }) {
      const { code, status } = resolveFailure(error, errorStatusMap);
      return { code, status, warn: shouldWarn(error, code, status) };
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
          cause: 'dbCode' in resolved ? resolved.dbCode : (err.cause as string ?? 'UNKNOWN'),
          status: resolved.status,
          message: 'dbCode' in resolved ? resolved.message : err.message,
          timestamp: new Date().toISOString(),
          ...(includeStack && err.stack ? { stack: err.stack } : {}),
          ...(err.meta ? { meta: err.meta as Record<string, unknown> } : {}),
          // Add validation issues to context
          ...(validationIssues ? { validationIssues } : {}),
        };

        // The paired plugin already logged this path unless explicitly
        // skipped. Keep the fallback and custom sink in the same severity policy.
        const handles = Reflect.get(handlerOptions, owner);
        if (typeof handles !== 'function' || !handles(procedurePath)) {
          if (shouldWarn(err, resolved.code, resolved.status) && logger.warn) {
            logger.warn(context);
          } else {
            logger.error(context);
          }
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

    return options;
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
