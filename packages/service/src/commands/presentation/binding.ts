import type { CacheKey } from '@netscript/kv/singleflight';
import type { Principal } from '../../auth/types.ts';
import type { CommandActor } from '../domain/values.ts';

/** A procedure projection is synchronous and runs with the authenticated principal. */
export type CommandProjection<From, To> = (value: From, principal: Principal) => To;

/** Require both projections whenever the procedure and command types differ incompatibly. */
export type CommandBindingOptions<
  Input,
  Output,
  Request = Input,
  Reply = Output,
  Errors = unknown,
> =
  & (
    | { readonly input: CommandProjection<Request, Input> }
    | ([Request] extends [Input] ? { readonly input?: never } : never)
  )
  & (
    | { readonly output: CommandProjection<Output, Exclude<Reply, PromiseLike<unknown>>> }
    | ([Output] extends [Reply] ? { readonly output?: never } : never)
  )
  & Readonly<{
    /** Use one encoding for the entire receipt namespace. Literal keys require 16–256 bytes. */
    keyMode?: 'literal' | 'sha256-hex';
    /** Supply the contract's conflict translator at the composition root. */
    mapConflict: (error: unknown, errors: Errors) => never;
    /** Derive up to 16 opaque keys after a confirmed commit or replay, before output projection. */
    invalidate?: (
      args: Readonly<{ input: Input; value: Output; principal: Principal }>,
    ) => readonly CacheKey[];
    /** Normalize the command's optimistic version before fingerprinting. */
    expectedVersion?: CommandProjection<Input, string>;
    /** Qualify tenant-local subjects with a stable, bounded tenant identity. */
    actor?: (principal: Principal) => Extract<CommandActor, { kind: 'principal' }>;
  }>;

/** oRPC handler for validated input. Direct local callers must supply an authenticated principal. */
export type BoundCommand<Request, Reply, Errors> = (args: {
  context: {
    readonly principal?: Principal;
    readonly requestId?: unknown;
    readonly idempotencyKey?: string;
  };
  input: Request;
  errors: Errors;
  signal?: AbortSignal;
  procedure?: { readonly '~orpc': { readonly errorMap: object } };
}) => Promise<Reply>;
