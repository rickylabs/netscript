import { RPCHandler } from '@orpc/server/message-port';
import { type AnyRouter, RPCSerializer } from '@orpc/server';
import {
  createDesktopBindServerPort,
  DEFAULT_DESKTOP_RPC_BINDING,
  DESKTOP_BIND_RESULT_STATUSES,
  DESKTOP_RPC_JSON_SERIALIZERS,
} from '@netscript/sdk/desktop';
import { DESKTOP_RPC_BINDING_STATUSES, DESKTOP_RPC_DISABLED_REASONS } from './constants.ts';
import type {
  BindDesktopRpcWindowOptions,
  DesktopRpcRouter,
  DesktopRpcWindowBinding,
  DesktopRuntimeCapability,
  DisabledDesktopRpcWindowBinding,
} from './types.ts';

function isRecord(value: unknown): value is Readonly<Record<PropertyKey, unknown>> {
  return value !== null && typeof value === 'object';
}

function isOrpcRouter(value: unknown): value is DesktopRpcRouter & AnyRouter {
  if (!isRecord(value)) {
    return false;
  }
  if (Reflect.has(value, '~orpc')) {
    return true;
  }
  const children = Object.values(value);
  return children.length > 0 && children.every(isOrpcRouter);
}

function resolveDesktopRuntime(): DesktopRuntimeCapability | null {
  const deno: unknown = Reflect.get(globalThis, 'Deno');
  return deno !== null && typeof deno === 'object' ? deno : null;
}

function disabled(
  reason: DisabledDesktopRpcWindowBinding['reason'],
): DisabledDesktopRpcWindowBinding {
  return {
    status: DESKTOP_RPC_BINDING_STATUSES.DISABLED,
    reason,
    close: () => Promise.resolve(),
  };
}

/** Bind an existing oRPC router to one Deno Desktop window, or return an inert no-op. */
export function bindDesktopRpcWindow(
  options: BindDesktopRpcWindowOptions,
): DesktopRpcWindowBinding {
  const runtime = options.runtime === undefined ? resolveDesktopRuntime() : options.runtime;
  if (runtime === null || typeof runtime.BrowserWindow !== 'function') {
    return disabled(DESKTOP_RPC_DISABLED_REASONS.NOT_DESKTOP);
  }
  if (options.window === undefined || typeof options.window.bind !== 'function') {
    return disabled(DESKTOP_RPC_DISABLED_REASONS.MISSING_WINDOW);
  }
  if (!isOrpcRouter(options.router)) {
    throw new TypeError('Desktop RPC requires an oRPC router');
  }

  const bindingName = options.bindingName ?? DEFAULT_DESKTOP_RPC_BINDING;
  if (bindingName.trim().length === 0) {
    throw new TypeError('Desktop binding name must not be empty');
  }
  const handler = new RPCHandler<Record<PropertyKey, unknown>>(options.router, {
    serializer: new RPCSerializer({ handlers: DESKTOP_RPC_JSON_SERIALIZERS }),
  });
  const createServer = () => {
    const next = createDesktopBindServerPort();
    handler.upgrade(next.port, { context: options.context });
    return next;
  };
  let server = createServer();
  let documentEpoch: number | undefined;
  let isClosed = false;
  const closedResult = { status: DESKTOP_BIND_RESULT_STATUSES.CLOSED };

  try {
    options.window.bind(bindingName, async (operation, payload, epoch): Promise<unknown> => {
      if (isClosed) {
        return closedResult;
      }
      if (epoch !== undefined) {
        if (typeof epoch !== 'number' || !Number.isFinite(epoch) || epoch <= 0) {
          throw new TypeError('Desktop document epoch must be finite and positive');
        }
        if (documentEpoch !== undefined && epoch < documentEpoch) {
          return closedResult;
        }
        if (documentEpoch !== undefined && epoch > documentEpoch) {
          server.close();
          server = createServer();
        }
        documentEpoch = epoch;
      }
      // Capture the logical slot before an awaited RECEIVE can span a reload.
      const current = server;
      return await current.handler(operation, payload);
    });
  } catch (error) {
    server.close();
    throw error;
  }

  let closePromise: Promise<void> | undefined;
  return {
    status: DESKTOP_RPC_BINDING_STATUSES.BOUND,
    bindingName,
    close(): Promise<void> {
      if (closePromise !== undefined) {
        return closePromise;
      }
      isClosed = true;
      server.close();
      // Assign before calling unbind, including a synchronous throw or reentrant cleanup.
      const unbound = Promise.withResolvers<void>();
      closePromise = unbound.promise;
      try {
        unbound.resolve(options.window?.unbind?.(bindingName));
      } catch (error) {
        unbound.reject(error);
      }
      return closePromise;
    },
  };
}
