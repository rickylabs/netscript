/** Fixed-window quotas using the verified procedure identity and store clock. @module */
import { ORPCError } from '@orpc/server';
import { validateRateLimitBounds } from '../domain/rate-limit.ts';
import { quotaField, quotaRetryAfter } from '../domain/variable-window.ts';
import {
  normalizeClientAddress,
  rateLimitAddressKey,
  resolveServiceClientAddress,
} from './client-address.ts';
import type { VariableOptions } from './options.ts';
import type { PreparedProcedureRateLimitStage } from './procedure-rate-limit.ts';

/** Validate the opt-in policy before accepting requests. */
export function prepareVariableStage(
  options: VariableOptions,
  ipv6Prefix: number,
): PreparedProcedureRateLimitStage {
  const { store, windowMs, anonymous, limit, key, trustProxy } = options;
  if (
    store?.supportsVariableFixedWindow !== true || typeof store.reserve !== 'function' ||
    options.now !== undefined || typeof limit !== 'function' ||
    (key !== undefined && typeof key !== 'function')
  ) {
    throw new TypeError('Variable quotas require a store-clock fixed-window store');
  }
  validateRateLimitBounds(anonymous === 'deny' ? 1 : anonymous, windowMs);

  return {
    store,
    variable: true,
    async enforce(invocation) {
      const { principal, signal, procedurePath } = invocation;
      signal?.throwIfAborted();
      const anonymousBudget = anonymous === 'deny' ? undefined : anonymous;
      if (!principal && (invocation.requiresPrincipal || !anonymousBudget)) {
        throw new ORPCError('UNAUTHORIZED', {
          status: 401,
          message: 'Authentication required',
          data: { reason: 'missing_token' },
          defined: invocation.isUnauthorizedDefined,
        });
      }

      let budget: number;
      let bucket: string;
      try {
        // HTTP peer metadata always takes precedence over custom context fields.
        const clientAddress = invocation.httpRequest
          ? resolveServiceClientAddress(invocation.httpRequest, invocation.httpEnv, trustProxy)
          : normalizeClientAddress(invocation.clientAddress);
        if (principal) {
          const tenant = principal.claims.tenantId;
          const scope = tenant === undefined ? 'N' : 'T' + quotaField(tenant);
          bucket = 'quota:v1:P' + scope + quotaField(principal.subject);
          const resolved: unknown = limit({ principal, clientAddress, procedurePath });
          // Observe an invalid async resolver's rejection without ever awaiting its budget.
          if (resolved instanceof Promise) void resolved.catch(() => {});
          if (typeof resolved !== 'number') throw new TypeError('Invalid quota');
          validateRateLimitBounds(resolved, windowMs);
          budget = resolved;
        } else {
          budget = anonymousBudget!;
          bucket = clientAddress === undefined
            ? 'quota:v1:U'
            : 'quota:v1:A' + quotaField(rateLimitAddressKey(clientAddress, ipv6Prefix));
        }
        if (key) {
          const partition = key({ principal, clientAddress, procedurePath });
          bucket += 'K' + quotaField(typeof partition === 'string' ? partition : await partition);
        }
      } catch {
        signal?.throwIfAborted();
        throw new ORPCError('INTERNAL_SERVER_ERROR', {
          status: 500,
          message: 'Invalid quota policy',
        });
      }

      let retryAfter: number | undefined;
      try {
        signal?.throwIfAborted();
        const decision = await store.reserve({ key: bucket, limit: budget, windowMs, signal });
        signal?.throwIfAborted();
        retryAfter = quotaRetryAfter(decision, windowMs);
      } catch {
        signal?.throwIfAborted();
        throw new ORPCError('SERVICE_UNAVAILABLE', {
          status: 503,
          message: 'Quota service unavailable',
          data: { reason: 'quota.error' },
          defined: invocation.isServiceUnavailableDefined,
        });
      }

      if (retryAfter !== undefined) {
        invocation.resHeaders?.set('Retry-After', String(retryAfter));
        throw new ORPCError('RATE_LIMITED', {
          status: 429,
          message: 'Too many requests',
          data: { retryAfter, limit: budget },
          defined: invocation.isRateLimitedDefined,
        });
      }
    },
  };
}
