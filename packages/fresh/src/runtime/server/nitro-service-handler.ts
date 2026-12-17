import type { InProcessServiceApp } from '@netscript/sdk/in-process';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import type { App } from './fresh-compat.ts';

/** Request capabilities supplied by H3's Fetch host. */
export interface NitroServiceEvent {
  /** Web request with the host runtime and optional background task tracker. */
  readonly req: Request & {
    readonly runtime?: unknown;
    waitUntil?(work: Promise<unknown>): void;
  };
}

/** Public RPC name can differ from the service name used for REST. */
export interface NitroServiceOptions {
  /** Router mounted by the service under v1. Defaults to the started service name. */
  readonly routerName?: string;
}

/**
 * The part of @netscript/service's StartedService needed to mount and drain it.
 * Keep the same structural Fetch boundary as the SDK so split apps do not
 * have to install the service builder and its HTTP framework.
 */
export interface NitroServiceHandle {
  /** Name configured on the started builder. */
  readonly name: string;
  /** Non-listening Fetch application shared by both transports. */
  readonly app: InProcessServiceApp;
  /** Drain the started service and run its shutdown hooks. */
  stop(): Promise<void>;
}

/** A composition-root-owned service that has completed startup. */
export interface UnifiedService extends NitroServiceOptions {
  /** Non-listening handle. The root registers it with the SDK exactly once. */
  readonly handle: NitroServiceHandle;
}

function mounts(handle: NitroServiceHandle, { routerName = handle.name }: NitroServiceOptions) {
  for (const segment of [handle.name, routerName]) {
    if (!/^[\w-][\w.-]*$/.test(segment)) throw new TypeError('Invalid service mount: ' + segment);
  }
  if (handle.name === 'rpc') throw new TypeError('The rpc service path is reserved');
  return { rpc: buildServiceRpcPath({ routerName }), rest: '/api/' + handle.name };
}

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + '/');
}

/**
 * Adapt an already-started service to an H3 event without starting a listener.
 * RPC keeps its canonical path. Only the service's REST segment is removed.
 * Unrelated paths and attempts to reach RPC through REST return 404.
 *
 * @param handle - The result of awaiting a service builder's start method.
 * @param options - Public router name if different from the service.
 * @returns A Fetch response handler that retains host cancellation and background work.
 */
export function createNitroServiceHandler(
  handle: NitroServiceHandle,
  options: NitroServiceOptions = {},
): (event: NitroServiceEvent) => Promise<Response> {
  return adapt(handle, mounts(handle, options));
}

function adapt(handle: NitroServiceHandle, { rpc, rest }: ReturnType<typeof mounts>) {
  return async ({ req }: NitroServiceEvent) => {
    const url = new URL(req.url);
    if (matches(url.pathname, rpc)) return await handle.app.fetch(req);
    if (!matches(url.pathname, rest)) return new Response(null, { status: 404 });
    const suffix = url.pathname.slice(rest.length);
    // The service router decodes route segments. Classify the same path here
    // while forwarding the original escapes in valid REST resource names.
    try {
      if (matches(decodeURIComponent(suffix), '/rpc')) return new Response(null, { status: 404 });
    } catch (error) {
      if (error instanceof URIError) return new Response(null, { status: 400 });
      throw error;
    }
    url.pathname = '/api' + suffix;
    // A new URL requires a new Request. srvx defines host capabilities on
    // the original instance, outside the platform RequestInit dictionary.
    const request = new Request(url, req);
    Object.defineProperties(request, {
      runtime: { value: req.runtime },
      waitUntil: { value: req.waitUntil?.bind(req) },
    });
    return await handle.app.fetch(request);
  };
}

/** Attach scoped middleware and one asynchronous drain to the original app. */
export function mountUnifiedServices<State extends object>(
  app: App<State>,
  services: Readonly<Record<string, UnifiedService>>,
): App<State> & AsyncDisposable {
  const paths = new Map<string, ReturnType<typeof createNitroServiceHandler>>();
  const handles: NitroServiceHandle[] = [];
  for (const [name, service] of Object.entries(services)) {
    if (name !== service.handle.name) throw new TypeError('Service mount name mismatch: ' + name);
    const { rpc, rest } = mounts(service.handle, service);
    if (paths.has(rpc)) throw new TypeError('Duplicate RPC mount: ' + rpc);
    const handler = adapt(service.handle, { rpc, rest });
    paths.set(rpc, handler);
    paths.set(rest, handler);
    handles.push(service.handle);
  }
  if (Symbol.asyncDispose in app) throw new TypeError('App already owns a lifecycle');
  for (const [prefix, handler] of paths) app.use(prefix, handler);
  let closing: Promise<void> | undefined;
  async function drain() {
    const results = await Promise.allSettled(handles.map(async (handle) => await handle.stop()));
    const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, 'Failed to stop unified services');
  }
  return Object.assign(app, {
    [Symbol.asyncDispose]() {
      return closing ??= drain();
    },
  });
}
