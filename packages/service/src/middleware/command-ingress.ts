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

/** Private provenance for an invalid client key. Never put the supplied value in the error. */
export class InvalidCommandKey extends ORPCError<'BAD_REQUEST', undefined> {
  constructor() {
    super('BAD_REQUEST');
  }
}

/** Base contracts require an object even when every field is optional. Let oRPC
 * validate it against the actual procedure before marking an error as defined. */
export function redactedProcedureError<Code extends 'UNAUTHORIZED' | 'SERVICE_UNAVAILABLE'>(
  code: Code,
  procedure?: { readonly '~orpc': { readonly errorMap: object } },
): ORPCError<Code, object | undefined> {
  const declared = procedure && Object.hasOwn(procedure['~orpc'].errorMap, code);
  return new ORPCError(code, { data: declared ? {} : undefined });
}
