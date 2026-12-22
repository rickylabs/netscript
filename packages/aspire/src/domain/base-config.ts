/**
 * Leaf schema and base resource entry definitions shared across Aspire config modules.
 *
 * @module
 */

import { z } from 'zod';

/** Public parser contract exposed by Aspire schema constants. */
export interface AspireSchema<Output> {
  /** Structural metadata consumed by Zod inference utilities. */
  readonly _zod: {
    /** Schema input type. */
    readonly input: unknown;
    /** Schema output type. */
    readonly output: Output;
  };
  /** Parse and validate unknown input into the schema output type. */
  parse(data: unknown): Output;
  /** Parse unknown input without throwing on validation failure. */
  safeParse(data: unknown): AspireSafeParseResult<Output>;
}

/** Successful result from `AspireSchema.safeParse`. */
export interface AspireSafeParseSuccess<Output> {
  /** Whether parsing succeeded. */
  readonly success: true;
  /** Parsed output value. */
  readonly data: Output;
}

/** Failed result from `AspireSchema.safeParse`. */
export interface AspireSafeParseFailure {
  /** Whether parsing succeeded. */
  readonly success: false;
  /** Validation error object from the underlying schema engine. */
  readonly error: unknown;
}

/** Result from `AspireSchema.safeParse`. */
export type AspireSafeParseResult<Output> =
  | AspireSafeParseSuccess<Output>
  | AspireSafeParseFailure;

/** Common fields shared by resource entries. */
export interface BaseEntry {
  /** Whether the resource should be included in AppHost composition. */
  Enabled: boolean;
  /** Optional human-readable resource description. */
  Description?: string;
  /** Optional Deno permission flags for the resource. */
  Permissions?: string[];
}

/** Common Zod fields shared by all resource entries. */
export const BaseEntryFields: {
  readonly Enabled: z.ZodDefault<z.ZodBoolean>;
  readonly Description: z.ZodOptional<z.ZodString>;
  readonly Permissions: z.ZodOptional<z.ZodArray<z.ZodString>>;
} = {
  Enabled: z.boolean().default(true),
  Description: z.string().optional(),
  Permissions: z.array(z.string()).optional(),
};
