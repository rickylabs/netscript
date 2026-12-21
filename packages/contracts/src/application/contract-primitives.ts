import { oc } from '@orpc/contract';
import type {
  AnySchema,
  ContractBuilder,
  ContractBuilderWithInputOutput,
  ContractBuilderWithOutput,
  MergedErrorMap,
} from '@orpc/contract';
import type { ContractObjectSchema } from '../domain/schema-types.ts';
import type {
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '../domain/schemas.ts';
import {
  forbiddenErrorSchema,
  notFoundErrorSchema,
  rateLimitErrorSchema,
  serviceUnavailableErrorSchema,
  unauthorizedErrorSchema,
  validationErrorSchema,
} from '../domain/schemas.ts';

/**
 * Exact NetScript-owned error definitions applied by {@link baseContract}.
 *
 * The type preserves every public error code, HTTP status, message literal, and data schema while
 * keeping the upstream oRPC merge machinery outside NetScript's public surface.
 */
export type CommonErrorMap = Readonly<{
  NOT_FOUND: Readonly<{
    status: 404;
    message: 'Resource not found';
    data: ContractObjectSchema<NotFoundError, NotFoundError>;
  }>;
  VALIDATION_ERROR: Readonly<{
    status: 422;
    message: 'Validation failed';
    data: ContractObjectSchema<ValidationError, ValidationError>;
  }>;
  UNAUTHORIZED: Readonly<{
    status: 401;
    message: 'Authentication required';
    data: ContractObjectSchema<UnauthorizedError, UnauthorizedError>;
  }>;
  FORBIDDEN: Readonly<{
    status: 403;
    message: 'Access denied';
    data: ContractObjectSchema<ForbiddenError, ForbiddenError>;
  }>;
  RATE_LIMITED: Readonly<{
    status: 429;
    message: 'Too many requests';
    data: ContractObjectSchema<RateLimitError, RateLimitError>;
  }>;
  SERVICE_UNAVAILABLE: Readonly<{
    status: 503;
    message: 'Service temporarily unavailable';
    data: ContractObjectSchema<ServiceUnavailableError, ServiceUnavailableError>;
  }>;
}>;

/**
 * NetScript's standard error definitions for contracts built from {@link baseContract}.
 *
 * The map is owned by NetScript and remains concretely typed so inferred oRPC builders preserve
 * the exact error codes, status literals, messages, and data schemas.
 */
export const commonErrorMap: CommonErrorMap = {
  NOT_FOUND: {
    status: 404,
    message: 'Resource not found',
    data: notFoundErrorSchema,
  },
  VALIDATION_ERROR: {
    status: 422,
    message: 'Validation failed',
    data: validationErrorSchema,
  },
  UNAUTHORIZED: {
    status: 401,
    message: 'Authentication required',
    data: unauthorizedErrorSchema,
  },
  FORBIDDEN: {
    status: 403,
    message: 'Access denied',
    data: forbiddenErrorSchema,
  },
  RATE_LIMITED: {
    status: 429,
    message: 'Too many requests',
    data: rateLimitErrorSchema,
  },
  SERVICE_UNAVAILABLE: {
    status: 503,
    message: 'Service temporarily unavailable',
    data: serviceUnavailableErrorSchema,
  },
};

/**
 * NetScript-owned error map carried by every route built from {@link baseContract}.
 *
 * `baseContract` applies `.errors(...)`, so each route's error map is the base vocabulary merged
 * onto an empty map. This public alias names the adapter boundary without re-exporting the upstream
 * oRPC builder types it composes. It mirrors the `BaseErrors` alias used by the first-party
 * `@netscript/plugin-*-core` contract definitions.
 */
export type BaseContractErrors = MergedErrorMap<Record<never, never>, CommonErrorMap>;

/**
 * Common oRPC contract primitive with NetScript's standard error map applied.
 *
 * Built with the real oRPC **contract** builder (`oc`), wired to NetScript's standard error map. Its error
 * codes, HTTP statuses, message literals, and data schemas form the stable compatibility contract.
 * Because the internal map uses real Zod schemas,
 * `oc.errors(...)` type-checks with no cast — the builder's `~orpc` marker is genuinely typed rather
 * than erased to `any`. Every route composed from this value
 * (`baseContract.meta(routeMeta(...)).input(...).output(...)`) therefore carries its precise metadata,
 * input/output schemas, and error map through to `implement<typeof contract>()`, so handler bodies
 * are type-checked against the contract.
 *
 * Annotate composed routes with {@link BaseContractRoute} (input + output) or
 * {@link BaseContractOutputRoute} (output only) to keep JSR
 * `--isolatedDeclarations` able to emit the route type without inferring the
 * builder chain.
 *
 * @example
 * ```typescript
 * import { accessMeta, routeMeta, baseContract } from '@netscript/contracts';
 * import { z } from 'zod';
 *
 * export const listItems = baseContract
 *   .meta(routeMeta({ method: 'GET', path: '/items' }))
 *   .meta(accessMeta({ authentication: 'required' }))
 *   .input(z.object({ limit: z.number() }))
 *   .output(z.object({ items: z.array(z.unknown()) }));
 * ```
 */
export const baseContract: ContractBuilder<BaseContractErrors> = oc.errors(commonErrorMap);

/**
 * Concrete type of {@link baseContract} — the real oRPC contract builder with
 * NetScript's standard error map applied. Exposed so downstream packages can
 * reference the base contract's type without re-deriving `ReturnType<typeof
 * oc.errors>`.
 */
export type BaseContract = typeof baseContract;

/**
 * Sound type of a route built via
 * `baseContract.meta(routeMeta(...)).input(TIn).output(TOut)`.
 *
 * Parameterized on the input and output schemas so `typeof <inputConst>` and
 * `typeof <outputConst>` (each an explicitly-annotated Zod schema) flow through
 * to `implement`, keeping every handler's input and output precisely typed.
 * This is the sound annotation for input + output routes; it superseded the
 * former erasing procedure alias whose `~orpc` marker was `any`.
 *
 * @example
 * ```typescript
 * import { routeMeta, baseContract, type BaseContractRoute } from '@netscript/contracts';
 * import { z } from 'zod';
 *
 * const InputSchema = z.object({ id: z.string() });
 * const OutputSchema = z.object({ ok: z.boolean() });
 *
 * const getItem: BaseContractRoute<typeof InputSchema, typeof OutputSchema> =
 *   baseContract
 *     .meta(routeMeta({ method: 'GET', path: '/items/{id}' }))
 *     .input(InputSchema)
 *     .output(OutputSchema);
 * ```
 */
export type BaseContractRoute<TIn extends AnySchema, TOut extends AnySchema> =
  ContractBuilderWithInputOutput<
    TIn,
    TOut,
    BaseContractErrors
  >;

/**
 * Sound type of an output-only route built via
 * `baseContract.meta(routeMeta(...)).output(TOut)` (no `.input(...)`).
 *
 * The input schema defaults to the initial `Schema<void, unknown>` the builder
 * carries before `.input(...)` is applied. This is the sound annotation for
 * routes that declare only an output schema (for example plugin `status` and
 * `health` routes); it superseded the former erasing procedure alias.
 *
 * @example
 * ```typescript
 * import { routeMeta, baseContract, type BaseContractOutputRoute } from '@netscript/contracts';
 * import { z } from 'zod';
 *
 * const StatusSchema = z.object({ status: z.literal('ready') });
 *
 * const status: BaseContractOutputRoute<typeof StatusSchema> = baseContract
 *   .meta(routeMeta({ method: 'GET', path: '/status' }))
 *   .output(StatusSchema);
 * ```
 */
export type BaseContractOutputRoute<TOut extends AnySchema> = ContractBuilderWithOutput<
  TOut,
  BaseContractErrors
>;
