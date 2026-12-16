import { ORPCError } from '@orpc/server';
import type { Principal } from '../auth/types.ts';

/** Detached HTTP values only. The raw request metadata is stripped at the handler boundary. */
export const COMMAND_HTTP_INGRESS: unique symbol = Symbol('netscript.service.command-http-ingress');

/** Captured before application context creation, including on unauthenticated services. */
export interface CommandHttpIngress {
  readonly serviceId: symbol;
  readonly serviceName: string;
  readonly principal?: Principal;
  readonly requestId?: string;
  readonly idempotencyKey?: string;
}

/** Shared correlation slot used when a caller owns the public requestId field. */
export const CORRELATION_REQUEST_ID_SYMBOL: symbol = Symbol.for('netscript.request-id');

/** Private provenance for an invalid client key. Never put the supplied value in the error. */
export class InvalidCommandKey extends ORPCError<'BAD_REQUEST', undefined> {
  constructor() {
    super('BAD_REQUEST');
  }
}
