/** Shared HTTP status policy for error codecs and service diagnostics. */
import { COMMON_ERROR_STATUSES } from '@orpc/client';
import { walkProcedureContractsSync } from '@orpc/server';
import type { OrpcRouter } from './orpc-router.ts';

/** A single codec serves the router. Reject conflicting declarations at startup. */
export function handlerStatusMap(
  router: OrpcRouter,
  overrides?: Readonly<Record<string, number>>,
): Record<string, number> {
  const statuses: Record<string, number> = Object.assign(
    Object.create(null),
    COMMON_ERROR_STATUSES,
    {
      VALIDATION_ERROR: 422,
      RATE_LIMITED: 429,
      UNPROCESSABLE_ENTITY: 422,
      INTERNAL: 500,
    },
  );
  const declared = new Map<string, number>();
  function checkStatus(code: string, status: unknown): number {
    if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) {
      throw new RangeError(`Invalid HTTP error status for ${code}`);
    }
    return status;
  }
  walkProcedureContractsSync(router, (procedure) => {
    for (const [code, definition] of Object.entries(procedure['~orpc'].errorMap ?? {})) {
      if (!definition || typeof definition !== 'object' || !('status' in definition)) continue;
      const status = checkStatus(code, definition.status);
      if (declared.has(code) && declared.get(code) !== status) {
        throw new TypeError(`Conflicting HTTP error statuses for ${code}`);
      }
      declared.set(code, status);
      statuses[code] = status;
    }
  });
  for (const [code, status] of Object.entries(overrides ?? {})) {
    statuses[code] = checkStatus(code, status);
  }
  return statuses;
}

/** oRPC tests own properties and defaults to 400. Keep unknown server errors at 500.
 * Only the wire codec receives this view. Loggers must still recognize unknown codes.
 */
export function codecStatuses(statuses: Record<string, number>): Record<string, number> {
  const fallback = (key: PropertyKey) => typeof key === 'string' && !(key in Object.prototype);
  return new Proxy({ ...statuses }, {
    get: (target, key) =>
      !Object.hasOwn(target, key) && fallback(key) ? 500 : Reflect.get(target, key),
    getOwnPropertyDescriptor: (target, key) =>
      Reflect.getOwnPropertyDescriptor(target, key) ??
        (fallback(key) ? { value: 500, configurable: true } : undefined),
  });
}
