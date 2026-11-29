/**
 * In-process service app structural port, error model, and scoped/default registries.
 *
 * @module
 */

/** Minimal mountable service app accepted by the SDK in-process transport. */
export interface InProcessServiceApp {
  /** Handle a Web Platform request without opening a network listener. */
  fetch(request: Request): Response | Promise<Response>;
}

/** Isolated lookup table mapping logical service names to mounted in-process apps. */
export interface InProcessServiceRegistry {
  /**
   * Register a mounted service app under `serviceName`.
   * Rejects duplicate registrations unless `options.replace === true`.
   *
   * @param serviceName - Non-empty logical service name with no leading or trailing whitespace.
   * @param app - Mounted service app implementing `fetch(request)`.
   * @param options - Optional registration behavior (`{ replace: true }` transfers binding).
   */
  register(
    serviceName: string,
    app: InProcessServiceApp,
    options?: { readonly replace?: boolean },
  ): void;
  /**
   * Remove one registered service app; returns `true` if an entry existed.
   *
   * @param serviceName - Logical service name to remove.
   * @returns `true` if a registration was removed, otherwise `false`.
   */
  unregister(serviceName: string): boolean;
  /**
   * Resolve a registered service app, throwing `InProcessServiceError` if absent.
   *
   * @param serviceName - Logical service name to look up.
   * @returns Mounted service app registered for `serviceName`.
   */
  resolve(serviceName: string): InProcessServiceApp;
  /**
   * Report whether `serviceName` is currently registered.
   *
   * @param serviceName - Logical service name to inspect.
   * @returns `true` if an app is registered for `serviceName`.
   */
  has(serviceName: string): boolean;
  /** Remove all registered service apps from this registry. */
  clear(): void;
}

/** Stable error codes emitted by the in-process service transport and registry. */
export type InProcessServiceErrorCode =
  | 'IN_PROCESS_SERVICE_INVALID'
  | 'IN_PROCESS_SERVICE_DUPLICATE'
  | 'IN_PROCESS_SERVICE_NOT_FOUND'
  | 'IN_PROCESS_REDIRECT_UNSUPPORTED'
  | 'IN_PROCESS_BODY_UNUSABLE'
  | 'IN_PROCESS_ROOT_CONTEXT_ACTIVE';

/** Package-owned error for invalid, duplicate, missing, redirected, or unusable-body in-process calls. */
export class InProcessServiceError extends Error {
  /** Stable machine-readable error code. */
  readonly code: InProcessServiceErrorCode;
  /** Logical service name associated with the failure, when available. */
  readonly serviceName?: string;

  /**
   * Create a new in-process service error.
   *
   * @param code - Stable error code describing the failure mode.
   * @param message - Human-readable diagnostic message.
   * @param serviceName - Optional logical service name associated with the failure.
   * @param options - Optional standard `ErrorOptions` (such as `cause`).
   */
  constructor(
    code: InProcessServiceErrorCode,
    message: string,
    serviceName?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'InProcessServiceError';
    this.code = code;
    if (serviceName !== undefined) {
      this.serviceName = serviceName;
    }
  }
}

/** Validate a logical service name for in-process registration or resolution. */
export function assertValidInProcessServiceName(
  serviceName: unknown,
): asserts serviceName is string {
  if (
    typeof serviceName !== 'string' ||
    serviceName.length === 0 ||
    serviceName.trim() !== serviceName
  ) {
    throw new InProcessServiceError(
      'IN_PROCESS_SERVICE_INVALID',
      'In-process service name must be a non-empty string with no leading or trailing whitespace.',
    );
  }
}

/** Validate a mounted in-process service app structural port. */
export function assertValidInProcessServiceApp(
  app: unknown,
  serviceName?: string,
): asserts app is InProcessServiceApp {
  if (
    app === null ||
    typeof app !== 'object' ||
    typeof Reflect.get(app, 'fetch') !== 'function'
  ) {
    const target = serviceName ? ` for "${serviceName}"` : '';
    throw new InProcessServiceError(
      'IN_PROCESS_SERVICE_INVALID',
      `Invalid in-process service app${target}: expected a non-null object exposing a fetch(request) method.`,
      serviceName,
    );
  }
}

/**
 * Create an isolated in-process service registry with no global shared state.
 *
 * Scoped registries provide lookup isolation for parallel tests and explicit
 * composition roots. Server or TanStack query caches remain keyed by resource,
 * action, input, and RFC 0001 partition rather than by registry instance.
 *
 * @returns Isolated `InProcessServiceRegistry` instance.
 * @example
 * ```ts
 * import { createInProcessServiceRegistry } from '@netscript/sdk/in-process';
 *
 * const registry = createInProcessServiceRegistry();
 * registry.register('orders', { fetch: () => new Response('ok') });
 * ```
 */
export function createInProcessServiceRegistry(): InProcessServiceRegistry {
  const entries = new Map<string, InProcessServiceApp>();

  return {
    register(serviceName, app, options) {
      assertValidInProcessServiceName(serviceName);
      assertValidInProcessServiceApp(app, serviceName);
      if (entries.has(serviceName) && options?.replace !== true) {
        throw new InProcessServiceError(
          'IN_PROCESS_SERVICE_DUPLICATE',
          `In-process service "${serviceName}" is already registered. Pass { replace: true } to transfer this binding explicitly.`,
          serviceName,
        );
      }
      entries.set(serviceName, app);
    },
    unregister(serviceName) {
      if (typeof serviceName !== 'string') return false;
      return entries.delete(serviceName);
    },
    resolve(serviceName) {
      assertValidInProcessServiceName(serviceName);
      const app = entries.get(serviceName);
      if (app === undefined) {
        throw new InProcessServiceError(
          'IN_PROCESS_SERVICE_NOT_FOUND',
          `In-process service "${serviceName}" is not registered. Pass { app } directly or register it before calling.`,
          serviceName,
        );
      }
      return app;
    },
    has(serviceName) {
      if (typeof serviceName !== 'string') return false;
      return entries.has(serviceName);
    },
    clear() {
      entries.clear();
    },
  };
}

let defaultRegistry: InProcessServiceRegistry | undefined;

/** Lazily obtain the process-scoped default in-process registry with zero import-time side effects. */
export function getDefaultInProcessServiceRegistry(): InProcessServiceRegistry {
  if (defaultRegistry === undefined) {
    defaultRegistry = createInProcessServiceRegistry();
  }
  return defaultRegistry;
}

/**
 * Register a mounted service app in the default process-scoped registry.
 *
 * @param serviceName - Non-empty logical service name with no leading or trailing whitespace.
 * @param app - Mounted service app implementing `fetch(request)`.
 * @param options - Optional registration behavior (`{ replace: true }` replaces an existing binding).
 * @returns Nothing (`void`).
 * @example
 * ```ts
 * import { clearInProcessServices, registerInProcessService } from '@netscript/sdk/in-process';
 *
 * registerInProcessService('orders', { fetch: () => new Response('ok') });
 * clearInProcessServices();
 * ```
 */
export function registerInProcessService(
  serviceName: string,
  app: InProcessServiceApp,
  options?: { readonly replace?: boolean },
): void {
  getDefaultInProcessServiceRegistry().register(serviceName, app, options);
}

/**
 * Unregister one service app from the default process-scoped registry.
 *
 * @param serviceName - Logical service name to remove.
 * @returns `true` if a registration existed and was removed.
 * @example
 * ```ts
 * import { unregisterInProcessService } from '@netscript/sdk/in-process';
 *
 * const removed = unregisterInProcessService('orders');
 * void removed;
 * ```
 */
export function unregisterInProcessService(serviceName: string): boolean {
  return getDefaultInProcessServiceRegistry().unregister(serviceName);
}

/**
 * Resolve a service app from the default process-scoped registry, or throw if absent.
 *
 * @param serviceName - Logical service name to resolve.
 * @returns Mounted service app registered for `serviceName`.
 * @example
 * ```ts
 * import { registerInProcessService, resolveInProcessService } from '@netscript/sdk/in-process';
 *
 * registerInProcessService('orders', { fetch: () => new Response('ok') }, { replace: true });
 * const app = resolveInProcessService('orders');
 * void app;
 * ```
 */
export function resolveInProcessService(serviceName: string): InProcessServiceApp {
  return getDefaultInProcessServiceRegistry().resolve(serviceName);
}

/**
 * Clear all registrations in the default process-scoped registry for registry lookup isolation.
 *
 * @returns Nothing (`void`).
 * @example
 * ```ts
 * import { clearInProcessServices } from '@netscript/sdk/in-process';
 *
 * clearInProcessServices();
 * ```
 */
export function clearInProcessServices(): void {
  defaultRegistry?.clear();
}
