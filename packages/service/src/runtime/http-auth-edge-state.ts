/**
 * Package-private HTTP edge authentication/authorization tracking and audit
 * helpers shared between Hono auth middleware and the oRPC procedure pipeline.
 *
 * Keyed on the stable Hono `Context` object (not `c.req.raw`, which downstream
 * middleware such as `withBodyLimit` may replace) and cleared unconditionally
 * in `finally`.
 *
 * @module
 */

import type { Context } from 'hono';
import { createLogger, type Logger } from '@netscript/logger';
import type { Principal } from '../auth/types.ts';

const AUTH_LOGGER = createLogger(['netscript', 'service', 'auth']);

const HTTP_AUTHZ_VERIFIED_SERVICES = new WeakMap<object, Set<symbol>>();
const HTTP_AUTHN_EXEMPT_SERVICES = new WeakMap<object, Set<symbol>>();

/** Reports whether the live HTTP `context` passed `createAuthzMiddleware` for `serviceId`. */
export function isHttpAuthzVerifiedForService(context: object, serviceId: symbol): boolean {
  return HTTP_AUTHZ_VERIFIED_SERVICES.get(context)?.has(serviceId) === true;
}

/** Reports whether the live HTTP `context` was exempted by `createAuthnMiddleware` for `serviceId`. */
export function isHttpAuthnExemptForService(context: object, serviceId: symbol): boolean {
  return HTTP_AUTHN_EXEMPT_SERVICES.get(context)?.has(serviceId) === true;
}

/** Runs `next` while marking `context` as edge-authorized for `serviceId`. */
export function runWithHttpAuthzVerified(
  context: object,
  serviceId: symbol | undefined,
  next: () => Promise<void>,
): Promise<void> {
  return runWithServiceMarker(HTTP_AUTHZ_VERIFIED_SERVICES, context, serviceId, next);
}

/** Runs `next` while marking `context` as authn-exempt for `serviceId`. */
export function runWithHttpAuthnExempt(
  context: object,
  serviceId: symbol | undefined,
  next: () => Promise<void>,
): Promise<void> {
  return runWithServiceMarker(HTTP_AUTHN_EXEMPT_SERVICES, context, serviceId, next);
}

async function runWithServiceMarker(
  registry: WeakMap<object, Set<symbol>>,
  context: object,
  serviceId: symbol | undefined,
  next: () => Promise<void>,
): Promise<void> {
  if (serviceId === undefined) {
    await next();
    return;
  }
  let services = registry.get(context);
  if (!services) {
    services = new Set<symbol>();
    registry.set(context, services);
  }
  services.add(serviceId);
  try {
    await next();
  } finally {
    services.delete(serviceId);
    if (services.size === 0) {
      registry.delete(context);
    }
  }
}

/** Emits structured HTTP edge authn/authz audit records with hashed subjects. */
export async function logHttpAuthDecision(
  c: Context,
  event: {
    readonly stage: 'authn' | 'authz';
    readonly decision: 'allow' | 'deny';
    readonly principal?: Principal;
    readonly reason?: string;
  },
): Promise<void> {
  const logger: Logger = c.get('logger') ?? AUTH_LOGGER;
  const subjectHash = event.principal ? await hashSubject(event.principal.subject) : undefined;
  const fields = {
    stage: event.stage,
    decision: event.decision,
    method: c.req.method,
    path: c.req.path,
    scheme: event.principal?.scheme,
    subjectHash,
    reason: event.reason,
  };
  const message = event.decision === 'allow' ? 'auth decision allow' : 'auth decision deny';
  if (event.decision === 'allow') {
    logger.info(message, fields);
  } else {
    logger.warn(message, fields);
  }
}

async function hashSubject(subject: string): Promise<string> {
  const bytes = new TextEncoder().encode(subject);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
