import type { AnySchema } from '@orpc/contract';

/** One declared error with a transport status and optional payload schema. */
export interface ContractErrorDefinition {
  /** HTTP error status in the range 400–599. */
  readonly status: number;
  /** Default message sent to a caller. */
  readonly message?: string;
  /** Standard Schema for the error payload. */
  readonly data?: AnySchema;
}

/**
 * Define errors once for a contract builder and its HTTP handlers.
 * Pass `definitions` to `.errors()` and `errorStatusMap` to a standalone handler.
 */
export function defineContractErrors<const T extends Record<string, ContractErrorDefinition>>(
  definitions: T,
): {
  readonly definitions: T & { [K in keyof T]: { readonly message?: string } };
  readonly errorStatusMap: Readonly<Record<keyof T & string, number>>;
} {
  const statuses: Record<string, number> = Object.create(null);
  for (const [code, { status }] of Object.entries(definitions)) {
    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new RangeError(`Invalid HTTP error status for ${code}`);
    }
    statuses[code] = status;
  }
  return { definitions, errorStatusMap: Object.freeze(statuses) };
}
