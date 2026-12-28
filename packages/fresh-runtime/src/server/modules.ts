// Route module checks adapted from @frsh/fresh dist/server/modules.js. See THIRD_PARTY_NOTICES.md.
import type { Handler, HttpMethod, Middleware, RouteModule } from '../domain/types.ts';

const methods: readonly HttpMethod[] = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'];

export function middlewareList<State>(
  value: Middleware<State> | readonly Middleware<State>[] = [],
): readonly Middleware<State>[] {
  const list = typeof value === 'function' ? [value] : value;
  if (!Array.isArray(list) || list.some((item) => typeof item !== 'function')) {
    throw new TypeError('Expected middleware functions');
  }
  return [...list];
}

/** Validate modules at registration so broken routes fail before serving requests. */
export function validateRoute<State, Data>(
  route: RouteModule<State, Data>,
): Handler<State, Data> | undefined {
  if (route.handlers !== undefined && route.handler !== undefined) {
    throw new TypeError('Choose either handlers or handler');
  }
  if (route.default !== undefined && route.page !== undefined) {
    throw new TypeError('Choose either default or page');
  }
  for (const page of [route.default, route.page]) {
    if (page !== undefined && typeof page !== 'function') throw new TypeError('Invalid page');
  }
  if (
    route.layouts !== undefined && (!Array.isArray(route.layouts) ||
      route.layouts.some((layout) => typeof layout !== 'function'))
  ) {
    throw new TypeError('Expected layout functions');
  }
  if (route.config !== undefined) {
    if (!route.config || typeof route.config !== 'object' || Array.isArray(route.config)) {
      throw new TypeError('Invalid route config');
    }
    for (const [key, value] of Object.entries(route.config)) {
      if (
        !['skipAppWrapper', 'skipInheritedLayouts', 'stream'].includes(key) ||
        typeof value !== 'boolean'
      ) {
        throw new TypeError(`Invalid route config: ${key}`);
      }
    }
  }
  const handlers = route.handlers === undefined ? route.handler : route.handlers;
  if (handlers === undefined) {
    if (!route.default && !route.page) throw new TypeError('Expected a handler or page');
  } else if (typeof handlers !== 'function') {
    if (
      !handlers || typeof handlers !== 'object' || !Object.keys(handlers).length ||
      Object.entries(handlers).some(([method, fn]) =>
        !methods.some((m) => m === method) || typeof fn !== 'function'
      )
    ) throw new TypeError('Invalid method table');
  }
  return handlers;
}
