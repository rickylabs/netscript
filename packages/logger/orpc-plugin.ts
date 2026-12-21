/**
 * @module
 *
 * oRPC logging integration for NetScript services.
 */

import { env } from 'node:process';
import { ORPCError } from '@orpc/server';
import { getLogger, type Logger } from '@logtape/logtape';
import { DEFAULT_RPC_SKIP_PATHS } from './constants.ts';
import { isProduction } from './production.ts';
import { createFieldRedactor, type FieldRedactor, REDACTED_VALUE } from './redaction.ts';

/**
 * Shared well-known context symbol for carrying the resolved string correlation ID
 * without overwriting incompatible application-owned `context.requestId` values.
 */
const CORRELATION_REQUEST_ID_SYMBOL = Symbol.for('netscript.request-id');

/**
 * Request-scoped oRPC context as seen by the logging interceptors.
 *
 * oRPC forwards the context a root interceptor passes to `next({ context })` to every procedure
 * interceptor of the same request, which is how the plugin keeps request state per request.
 */
export type LoggingInterceptorContext = Record<PropertyKey, unknown>;

/**
 * Minimal root-level interceptor contract used by the logger plugin.
 */
export interface RootLoggingInterceptorOptions {
  /** Request-scoped oRPC context, forwarded to procedure interceptors. */
  context?: LoggingInterceptorContext;
  /** Continue to the next interceptor or handler, optionally with replaced options. */
  next: (options?: RootLoggingInterceptorOptions) => Promise<unknown>;
}

/**
 * Procedure-level interceptor contract used by the logger plugin.
 */
export interface ClientLoggingInterceptorOptions {
  /** Request-scoped oRPC context received from the root interceptors. */
  context?: LoggingInterceptorContext;
  /** Procedure input passed to the client interceptor. */
  input: unknown;
  /** Procedure path segments or dot-joined path. */
  path: string | readonly string[];
  /** Continue to the next interceptor or procedure. */
  next: () => Promise<unknown>;
}

/**
 * Root-level logging interceptor signature.
 */
export type RootLoggingInterceptor = (
  options: RootLoggingInterceptorOptions,
) => Promise<unknown>;

/**
 * Procedure-level logging interceptor signature.
 */
export type ClientLoggingInterceptor = (
  options: ClientLoggingInterceptorOptions,
) => Promise<unknown>;

/** Logging interceptor variants accepted by the plugin's handler arrays. */
export type LoggingInterceptor = RootLoggingInterceptor | ClientLoggingInterceptor;

/**
 * Minimal mutable handler options contract accepted by {@link LoggingPlugin#init}.
 */
export interface LoggingHandlerOptions {
  /** Root-level interceptors attached to the handler. */
  clientInterceptors?: LoggingInterceptor[];
  /** Request-level interceptors attached to the handler. */
  routingInterceptors?: LoggingInterceptor[];
}

/**
 * Log levels for different event types.
 */
export interface LogLevelConfig {
  /** Log level for procedure start events. */
  start?: 'debug' | 'info';
  /** Log level for successful completions. */
  success?: 'debug' | 'info';
  /** Log level for client errors (4xx). */
  clientError?: 'warn' | 'error';
  /** Log level for server errors (5xx). */
  serverError?: 'error';
}

/**
 * Options for the {@link LoggingPlugin}.
 */
export interface LoggingPluginOptions {
  /**
   * Service name for logger hierarchy.
   * Logger will be `netscript.services.{serviceName}.rpc`.
   */
  serviceName?: string;

  /**
   * Enable debug mode for verbose logging.
   *
   * @default false, or `NETSCRIPT_DEBUG=true`
   */
  debug?: boolean;

  /**
   * Log levels for different event types.
   */
  levels?: LogLevelConfig;

  /**
   * Whether to log input keys, not values.
   *
   * @default true
   */
  logInputKeys?: boolean;

  /**
   * Maximum number of input keys to log.
   *
   * @default 20
   */
  maxInputKeys?: number;

  /**
   * Explicitly exclude these paths from procedure logs. By default health
   * successes are quiet and failures remain visible.
   */
  skipPaths?: string[];

  /**
   * Extra field-name fragments to redact from debug-mode `input` and `inputSummary` logs.
   *
   * Matching is case-insensitive and by substring, so `'brief'` also redacts `briefing`. These
   * extend, and never replace, the defaults: fragments such as `password`, `token`, `secret`,
   * `key`, and `auth`, plus the exact names `handle` and `prompt` (exact so that `handler` stays
   * visible). Pass `'prompt'` here to also redact keys like `systemPrompt`.
   *
   * @default []
   *
   * @example
   * ```ts
   * import { LoggingPlugin } from '@netscript/logger/orpc';
   *
   * const plugin = new LoggingPlugin({
   *   serviceName: 'cockpit',
   *   debug: true,
   *   redactFields: ['brief', 'prompt'],
   * });
   * ```
   */
  redactFields?: readonly string[];

  /**
   * Custom logger instance.
   */
  logger?: Logger;

  /**
   * Additional recognized error codes. Only the error-handling plugin can map
   * non-oRPC throws to a response other than the transport's default 500.
   */
  errorStatusMap?: Readonly<Record<string, number>>;
}

/**
 * LoggingPlugin for oRPC handlers.
 *
 * Every log line carries the `requestId` of the request it belongs to, including under concurrent
 * traffic: the root interceptor passes the request ID to procedure interceptors through the
 * request's own oRPC context and times the request locally, so no state is shared across
 * requests. Procedures in one batched request share that request's ID.
 *
 * @example
 * ```ts
 * import { LoggingPlugin } from '@netscript/logger/orpc';
 * import type { ServiceHandlerPlugin } from '@netscript/service';
 * import type { AnyRouter } from '@orpc/server';
 * import { RPCHandler } from '@orpc/server/fetch';
 *
 * declare const router: AnyRouter;
 *
 * const plugins: ServiceHandlerPlugin[] = [new LoggingPlugin({ serviceName: 'users' })];
 * const rpcHandler = new RPCHandler(router, { plugins });
 * ```
 */
export class LoggingPlugin {
  private readonly logger: Logger;
  private readonly options:
    & Required<
      Omit<LoggingPluginOptions, 'errorStatusMap' | 'logger' | 'redactFields' | 'skipPaths'>
    >
    & {
      logger?: Logger;
      skipPaths?: readonly string[];
      errorStatusMap?: Readonly<Record<string, number>>;
    };
  private readonly redactor: FieldRedactor;

  /**
   * Stable plugin name used by oRPC v2 `OrderablePlugin` ordering.
   */
  readonly name: string = 'netscript-logging';

  /**
   * Initialize after the error handler so failure records use its status and warning policy.
   */
  readonly after: readonly string[] = ['netscript-error-handling'];

  /**
   * Creates a new oRPC logging plugin.
   *
   * @param options - Plugin configuration.
   */
  constructor(options: LoggingPluginOptions = {}) {
    const serviceName = options.serviceName ?? 'unknown';

    this.options = {
      serviceName,
      debug: options.debug ?? Boolean(env.NETSCRIPT_DEBUG),
      levels: {
        start: options.levels?.start ?? 'debug',
        success: options.levels?.success ?? 'debug',
        clientError: options.levels?.clientError ?? 'warn',
        serverError: options.levels?.serverError ?? 'error',
      },
      logInputKeys: options.logInputKeys ?? true,
      maxInputKeys: options.maxInputKeys ?? 20,
      skipPaths: options.skipPaths?.slice(),
      logger: options.logger,
      errorStatusMap: options.errorStatusMap,
    };

    this.logger = options.logger ?? getLogger(['netscript', 'services', serviceName, 'rpc']);
    this.redactor = createFieldRedactor(options.redactFields);
  }

  /**
   * Initialize the plugin by adding interceptors to the handler options.
   *
   * @param handlerOptions - Mutable oRPC handler configuration.
   * @returns The initialized handler options.
   */
  init<T extends object>(options: T): T {
    const handlerOptions: LoggingHandlerOptions = options;
    const { debug, levels, logInputKeys, maxInputKeys, skipPaths, serviceName, errorStatusMap } =
      this.options;
    const logger = this.logger;
    const redactor = this.redactor;
    const production = isProduction();
    // The handler options are shared by all calls. Only register a path
    // predicate here. An explicit error logger takes precedence over LogTape.
    const owner = Symbol.for('netscript.orpc.failure-owner');
    const enabled = (path: string) => !skipPaths || !shouldSkipPath(path, skipPaths);
    if (Reflect.get(handlerOptions, owner) !== 'custom') {
      Object.defineProperty(handlerOptions, owner, { value: enabled, configurable: true });
    }
    function fields(error: unknown) {
      const err = toLoggableError(error);
      const project = Reflect.get(handlerOptions, Symbol.for('netscript.orpc.failure-projection'));
      // Without a mapper, oRPC only passes real ORPCErrors through. Status
      // fields on arbitrary throws cannot change the HTTP response.
      const mapped = typeof project === 'function' ? project(error ?? err) : undefined;
      const wire = mapped ?? (error instanceof ORPCError ? error : undefined);
      const raw = wire?.code ?? 'INTERNAL_SERVER_ERROR';
      const status = mapped?.status ??
        (errorStatusMap && Object.hasOwn(errorStatusMap, raw) &&
            isValidErrorHttpStatus(errorStatusMap[raw])
          ? errorStatusMap[raw]
          : Object.hasOwn(DEFAULT_ORPC_ERROR_STATUS_MAP, raw)
          ? DEFAULT_ORPC_ERROR_STATUS_MAP[raw]
          : 500);
      const code = typeof raw === 'string' && (Object.hasOwn(DEFAULT_ORPC_ERROR_STATUS_MAP, raw) ||
          (errorStatusMap && Object.hasOwn(errorStatusMap, raw) &&
            isValidErrorHttpStatus(errorStatusMap[raw])))
        ? raw
        : 'UNKNOWN';
      const issues = err.cause && typeof err.cause === 'object'
        ? Reflect.get(err.cause, 'issues')
        : undefined;
      const kind = err.name === 'PrismaClientKnownRequestError'
        ? 'database'
        : err instanceof TypeError
        ? 'type'
        : err instanceof RangeError
        ? 'range'
        : 'internal';
      const details = {
        status,
        code,
        ...(Array.isArray(issues) ? { issueCount: issues.length } : {}),
        ...(!production && status >= 500 ? { failureKind: kind } : {}),
      };
      return { details, warn: status >= 400 && status < 500 && (mapped?.warn ?? true) };
    }
    const startLevel = levels.start ?? 'debug';
    const successLevel = levels.success ?? 'debug';
    const clientErrorLevel = levels.clientError ?? 'warn';
    const serverErrorLevel = levels.serverError ?? 'error';
    // One key per plugin instance, so two LoggingPlugins on one handler never share state.
    const requestIdKey = Symbol('netscript.logger.orpc.requestId');

    const rootInterceptor: RootLoggingInterceptor = async (
      options: RootLoggingInterceptorOptions,
    ) => {
      const startTime = performance.now();
      const requestId = readIncomingRequestId(options.context) ?? createRequestId();
      const requestLogger = logger.with({ requestId, service: serviceName });

      if (debug) {
        requestLogger.debug('RPC request started');
      }

      try {
        const existingRequestId = options.context?.requestId;
        const preserveCallerRequestId = existingRequestId !== undefined &&
          typeof existingRequestId !== 'string';
        const result = await options.next({
          ...options,
          context: {
            ...options.context,
            ...(preserveCallerRequestId ? {} : { requestId }),
            [CORRELATION_REQUEST_ID_SYMBOL]: requestId,
            [requestIdKey]: requestId,
          },
        });

        if (debug && hasMatchedResult(result)) {
          requestLogger.debug('RPC request completed', {
            duration: Math.round(performance.now() - startTime),
          });
        }

        return result;
      } catch (error: unknown) {
        const { details, warn } = fields(error);
        requestLogger[warn ? clientErrorLevel : serverErrorLevel]('RPC request failed', {
          ...details,
          duration: Math.round(performance.now() - startTime),
        });

        throw error;
      }
    };

    const clientInterceptor: ClientLoggingInterceptor = async (
      options: ClientLoggingInterceptorOptions,
    ) => {
      const startTime = performance.now();
      const procedurePath = Array.isArray(options.path)
        ? options.path.join('.')
        : String(options.path);

      if (!enabled(procedurePath)) {
        return await options.next();
      }

      const requestId = readRequestId(options.context, requestIdKey);
      const procedureLogger = logger.with({
        procedure: procedurePath,
        requestId,
        service: serviceName,
      });

      const quiet = !skipPaths &&
        shouldSkipPath(procedurePath, DEFAULT_RPC_SKIP_PATHS);
      if (!quiet && (debug || startLevel === 'info')) {
        procedureLogger[startLevel](
          'RPC procedure started',
          production ? {} : {
            inputSummary: formatInputSummary(options.input, debug, maxInputKeys, redactor),
            ...(logInputKeys ? { inputKeys: extractInputKeys(options.input, maxInputKeys) } : {}),
            ...(debug && options.input ? { input: redactor.redact(options.input) } : {}),
          },
        );
      }

      try {
        const result = await options.next();
        const duration = Math.round(performance.now() - startTime);

        if (!quiet && debug) {
          procedureLogger[successLevel]('RPC procedure completed', {
            duration,
            ...(!production ? { resultSummary: formatResultSummary(result) } : {}),
          });
        }

        return result;
      } catch (error: unknown) {
        if (Reflect.get(handlerOptions, owner) === 'custom') throw error;
        const duration = Math.round(performance.now() - startTime);
        const { details, warn } = fields(error);
        procedureLogger[warn ? clientErrorLevel : serverErrorLevel]('RPC procedure failed', {
          ...details,
          duration,
        });

        throw error;
      }
    };

    attachRootHandlerInterceptor(handlerOptions, rootInterceptor);
    handlerOptions.clientInterceptors ??= [];
    handlerOptions.clientInterceptors.push(clientInterceptor);
    return options;
  }
}

/**
 * Create a LoggingPlugin instance.
 *
 * @param options - Plugin options.
 * @returns A new {@link LoggingPlugin} instance.
 */
export function createLoggingPlugin(options?: LoggingPluginOptions): LoggingPlugin {
  return new LoggingPlugin(options);
}

/**
 * Logger context for oRPC handlers.
 */
export interface LoggerContext {
  /** Logger instance for the current request. */
  logger: Logger;
  /** Request ID for correlation. */
  requestId: string;
}

/**
 * Create a logger context for injection into oRPC handlers.
 *
 * @param serviceName - Service name for logger hierarchy.
 * @returns Logger context with logger and request ID.
 */
export function createLoggerContext(serviceName: string): LoggerContext {
  const requestId = createRequestId();

  return {
    logger: getLogger(['netscript', 'services', serviceName]).with({ requestId }),
    requestId,
  };
}

function createRequestId(): string {
  return crypto.randomUUID().split('-')[0];
}

/** Reads an incoming request ID from oRPC context (`requestId`, private symbol, or `headers['x-request-id']`). */
function readIncomingRequestId(context: LoggingInterceptorContext | undefined): string | undefined {
  const correlated = context?.[CORRELATION_REQUEST_ID_SYMBOL];
  if (typeof correlated === 'string') {
    const trimmed = correlated.trim();
    if (trimmed.length > 0) return trimmed;
  }

  const direct = context?.requestId;
  if (typeof direct === 'string') {
    const trimmed = direct.trim();
    if (trimmed.length > 0) return trimmed;
  }

  const headers = context?.headers;
  if (headers instanceof Headers) {
    const headerValue = headers.get('x-request-id')?.trim();
    return headerValue && headerValue.length > 0 ? headerValue : undefined;
  }

  if (typeof headers === 'object' && headers !== null) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === 'x-request-id' && typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length > 0) return trimmed;
      }
    }
  }

  return undefined;
}

/** Reads the request ID the root interceptor stored in this request's oRPC context. */
function readRequestId(context: LoggingInterceptorContext | undefined, key: symbol): string {
  const requestId = context?.[key];
  if (typeof requestId === 'string' && requestId.length > 0) {
    return requestId;
  }
  return readIncomingRequestId(context) ?? 'unknown';
}

function shouldSkipPath(path: string, skipPaths: readonly string[]): boolean {
  return skipPaths.some((skipPath) =>
    skipPath.endsWith('*') ? path.startsWith(skipPath.slice(0, -1)) : path === skipPath
  );
}

function extractInputKeys(input: unknown, maxKeys: number): string[] {
  if (!input || typeof input !== 'object') {
    return [];
  }

  const keys = Object.keys(input);
  return keys.length > maxKeys
    ? [...keys.slice(0, maxKeys), `...(${keys.length - maxKeys} more)`]
    : keys;
}

function formatInputSummary(
  input: unknown,
  debug: boolean,
  maxKeys: number,
  redactor: FieldRedactor,
): string {
  if (!input || typeof input !== 'object') {
    return '';
  }

  const entries = Object.entries(input);
  if (entries.length === 0) {
    return '';
  }

  if (debug) {
    const formatted = entries.slice(0, 5)
      .map(([key, value]) =>
        `${key}=${redactor.isSensitiveKey(key) ? REDACTED_VALUE : formatValue(value)}`
      )
      .join(', ');
    return entries.length > 5 ? `${formatted}, ...+${entries.length - 5} more` : formatted;
  }

  const keys = entries.slice(0, maxKeys).map(([key]) => key);
  return entries.length > maxKeys
    ? `${keys.join(', ')}, ...+${entries.length - keys.length} more`
    : keys.join(', ');
}

function formatValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    return value.length > 50 ? `"${value.slice(0, 50)}..."` : `"${value}"`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === 'object') return `{${Object.keys(value).length} keys}`;
  return String(value);
}

function formatResultSummary(result: unknown): string {
  if (result === null) return 'null';
  if (result === undefined) return 'undefined';
  if (typeof result !== 'object') return String(result);

  const obj = result as Record<string, unknown>;

  if ('items' in obj && Array.isArray(obj.items)) {
    const total = typeof obj.total === 'number' ? ` of ${obj.total}` : '';
    return `[${obj.items.length}${total} items]`;
  }

  if ('id' in obj) {
    const name = typeof obj.name === 'string' ? `, name="${obj.name}"` : '';
    return `{id: ${String(obj.id)}${name}}`;
  }

  if ('success' in obj) {
    return obj.success ? 'success' : 'failure';
  }

  if ('count' in obj) {
    return `{count: ${String(obj.count)}}`;
  }

  const keys = Object.keys(obj);
  return keys.length <= 3 ? `{${keys.join(', ')}}` : `{${keys.length} fields}`;
}

function toLoggableError(error: unknown): Error & {
  code?: string;
  status?: number;
  cause?: unknown;
} {
  if (error instanceof Error) {
    return error;
  }

  return new Error();
}

const DEFAULT_ORPC_ERROR_STATUS_MAP: Readonly<Record<string, number>> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_SUPPORTED: 405,
  NOT_ACCEPTABLE: 406,
  TIMEOUT: 408,
  CONFLICT: 409,
  GONE: 410,
  LENGTH_REQUIRED: 411,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNPROCESSABLE_CONTENT: 422,
  UNPROCESSABLE_ENTITY: 422,
  VALIDATION_ERROR: 422,
  UPGRADE_REQUIRED: 426,
  PRECONDITION_REQUIRED: 428,
  RATE_LIMITED: 429,
  TOO_MANY_REQUESTS: 429,
  CLIENT_CLOSED_REQUEST: 499,
  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
};

function isValidErrorHttpStatus(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599;
}

/**
 * Attach a root-level interceptor onto oRPC handler options.
 */
function attachRootHandlerInterceptor<TOptions extends LoggingHandlerOptions>(
  handlerOptions: TOptions,
  interceptor: RootLoggingInterceptor,
): TOptions {
  handlerOptions.routingInterceptors ??= [];
  handlerOptions.routingInterceptors.push(interceptor);
  return handlerOptions;
}

function hasMatchedResult(result: unknown): result is { matched?: boolean } {
  return typeof result === 'object' && result !== null && 'matched' in result;
}
