---
layout: layouts/base.vto
title: "@netscript/contracts"
---

# `@netscript/contracts`

Contract vocabulary shared across NetScript packages and plugins: the oRPC base contract, common
error data, pagination schemas, result types and schema helper factories. A contract's input schema
is enforced at the transport boundary, so a handler never parses `req.json()` itself: a request
that doesn't match is rejected before your code runs, and the same contract types the client.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/contracts` | `./mod.ts` | Core surface: [base contract](#base-contract), [schema helpers](#schema-helper-factories), [errors](#errors), [pagination schemas](#pagination-schemas) and types. |
| `@netscript/contracts/commands` | `./commands.ts` | [Opt-in command transport errors](#command-contracts). |
| `@netscript/contracts/crud` | `./crud.ts` | [CRUD contract generators](#netscriptcontractscrud). |
| `@netscript/contracts/mcp` | `./src/mcp/mod.ts` | [Browser-safe MCP tool opt-in metadata, UI resource descriptors, and types](#netscriptcontractsmcp). |
| `@netscript/contracts/query` | `./query.ts` | [Query, filter, and pagination helpers](#netscriptcontractsquery). |
| `@netscript/contracts/streams` | `./streams.ts` | [Runtime-free stream endpoint contracts and canonical offset grammar](#netscriptcontractsstreams). |
| `@netscript/contracts/transform` | `./transform.ts` | [Typed transformer factories](#netscriptcontractstransform). |
| `@netscript/contracts/typebox` | `./typebox.ts` | [Opt-in JIT-compiled TypeBox contract schema and OpenAPI converter](#netscriptcontractstypebox). |

## Base contract

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `baseContract` | const | `const baseContract: BaseContract` | Common oRPC contract primitive with NetScript's standard error map applied. |
| `BaseContract` | type alias | `type BaseContract = typeof baseContract` | Common oRPC contract primitive with NetScript's standard error map applied. |
| `BaseContractErrors` | type alias | `type BaseContractErrors = MergedErrorMap<Record<never, never>, CommonErrorMap>` | NetScript-owned name for the exact standard error map carried by every base route. Its error codes, HTTP statuses, message literals, and data schemas are the stable compatibility contract. |
| `BaseContractMeta` | interface | `interface BaseContractMeta extends NetScriptProcedureMeta` | Metadata shared by contract plugins. |
| `ContractRoute` | interface | `interface ContractRoute` | The HTTP method, path, prefix and OpenAPI operation details. |
| `ContractMetaCarrier` | interface | `interface ContractMetaCarrier` | A procedure that exposes resolved metadata. |
| `ContractMetaPlugin` | interface | `interface ContractMetaPlugin<TName>` | A named metadata plugin accepted by a procedure builder. |
| `routeMeta` | const | `routeMeta(value: ContractRoute)` | Declare the HTTP operation with `.meta(routeMeta(value))`. |
| `getRouteMeta` | const | `getRouteMeta(procedure)` | Read the HTTP operation. |
| `accessMeta` | const | `accessMeta(value)` | Set authentication and authorization requirements. |
| `getAccessMeta` | const | `getAccessMeta(procedure)` | Read the access requirements. |
| `policyMeta` | const | `policyMeta(value)` | Declare the cache policy. |
| `getPolicyMeta` | const | `getPolicyMeta(procedure)` | Read the cache policy. |
| `ContractErrorDefinition` | interface | `interface ContractErrorDefinition` | A status from 400 to 599 with an optional message and data schema. |
| `defineContractErrors` | function | `defineContractErrors(definitions)` | Return typed definitions for the builder and an HTTP error status map for a handler. |
| `BaseContractRoute` | type alias | `type BaseContractRoute<TIn, TOut> = ContractBuilderWithInputOutput<...>` | Sound type of a route built via baseContract.meta(routeMeta(...)).input(TIn).output(TOut). |
| `BaseContractOutputRoute` | type alias | `type BaseContractOutputRoute<TOut> = ContractBuilderWithOutput<...>` | Sound type of an output-only route built via baseContract.meta(routeMeta(...)).output(TOut) (no .input(...)). |
| `NetScriptAuthenticationRequirement` | type alias | `type NetScriptAuthenticationRequirement = "none" \| "optional" \| "required"` | NetScript-owned authentication vocabulary used by procedure metadata. Existing literals remain stable; metadata capabilities evolve through additive optional readonly fields. |
| `NetScriptProcedureAudience` | type alias | `type NetScriptProcedureAudience = "internal"` | Caller audience a procedure is restricted to. `"internal"` admits only service-to-service callers presenting the internal service credential. |
| `NetScriptProcedureMeta` | interface | `interface NetScriptProcedureMeta` | NetScript-owned semantic procedure metadata, independent of the upstream contract-library representation. Consumers treat absent fields as unspecified; compatibility evolves through additive optional readonly fields. |

### Procedure access metadata

`NetScriptProcedureMeta.access` is the single access-policy vocabulary. Attach it to the procedure
with `.meta()`; don't create a second policy object keyed by a router name or URL.

```ts
import { accessMeta, routeMeta, baseContract } from '@netscript/contracts';
import { z } from 'zod';

export const readOrder = baseContract
  .meta(routeMeta({ method: 'GET', path: '/orders/{id}' }))
  .meta(accessMeta({
    authentication: 'required',
    authorization: {
      scopes: ['orders:read'],
      roles: ['operator'],
    },
  }))
  .input(z.object({ id: z.string() }))
  .output(z.object({ id: z.string() }));
```

| Field | Meaning |
| --- | --- |
| `access.authentication` | Optional `'none' \| 'optional' \| 'required'` declaration. An absent access field is unspecified. |
| `access.audience` | Optional `'internal'`: only service-to-service callers presenting the internal service credential. Implies required authentication. |
| `access.authorization.scopes` | Optional readonly scope requirements. |
| `access.authorization.roles` | Optional readonly role requirements. |

The metadata is contract-local, so it follows the procedure when the router key is renamed. The
renamed SDK method keeps the metadata, and a reference to the old SDK key fails to type-check.
Runtime enforcement is a separate opt-in through `@netscript/service`.

> [!WARNING]
> The vocabulary includes `'optional'`, but `createContractAuthorizer()` rejects it during
> construction with the stable
> `[netscript.service.contract-policy] optional authentication is unsupported: <procedure>` error.

## Schema helper factories

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `boundedString` | function | `function boundedString(options: BoundedStringSchemaOptions): ContractStringSchema` | Creates a bounded string schema. |
| `positiveInt` | function | `function positiveInt(options: IntegerSchemaOptions): ContractNumberSchema` | Creates a positive integer schema with NetScript's default integer cap. |
| `nonNegativeInt` | function | `function nonNegativeInt(options: IntegerSchemaOptions): ContractNumberSchema` | Creates a non-negative integer schema with NetScript's default integer cap. |
| `positiveNumber` | function | `function positiveNumber(options: StringSchemaOptions): ContractNumberSchema` | Creates a positive decimal-number schema. |
| `nonNegativeNumber` | function | `function nonNegativeNumber(options: StringSchemaOptions): ContractNumberSchema` | Creates a non-negative decimal-number schema. |
| `paginationLimit` | function | `function paginationLimit(options: DefaultedIntegerSchemaOptions): ContractNumberSchema` | Creates a defaulted pagination-limit schema. |
| `paginationOffset` | function | `function paginationOffset(options: DefaultedIntegerSchemaOptions): ContractNumberSchema` | Creates a defaulted pagination-offset schema. |
| `stringToInt` | function | `function stringToInt(outputSchema: ContractDefaultableSchema<number>): ContractSchema<number>` | Coerces an integer string into a number and validates it with `outputSchema`. |
| `stringToNumber` | function | `function stringToNumber(outputSchema: ContractDefaultableSchema<number>): ContractSchema<number>` | Coerces a numeric string into a number and validates it with `outputSchema`. |

## Errors

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `notFound` | function | `function notFound(options: NotFoundOptions): never` | Throws the contract `NOT_FOUND` oRPC error with inferred resource context. |
| `validationFailed` | function | `function validationFailed(options: ValidationFailedOptions): never` | Throws the contract `VALIDATION_ERROR` oRPC error. |
| `getResourceType` | function | `function getResourceType(options: { path?: readonly string[]; }): string` | Resolves a singular resource name from an oRPC handler path. |
| `COMMON_ERROR_CODES` | const | `const COMMON_ERROR_CODES: Readonly<{ notFound; validationError; unauthorized; forbidden; rateLimited; serviceUnavailable; }>` | Common oRPC error codes shared by NetScript service contracts. |
| `CommonErrorMap` | type alias | `type CommonErrorMap = Readonly<{ ... }>` | The standard NetScript error map carried by every base route. Its error codes, HTTP statuses, message literals, and data schemas are stable compatibility commitments. |
| `NotFoundErrorSchema` | const | `const NotFoundErrorSchema: ContractSchema<NotFoundError>` | Common not-found error schema. |
| `ValidationErrorSchema` | const | `const ValidationErrorSchema: ContractSchema<ValidationError>` | Common validation error schema. |
| `UnauthorizedErrorSchema` | const | `const UnauthorizedErrorSchema: ContractSchema<UnauthorizedError>` | Common unauthorized error schema. |
| `ForbiddenErrorSchema` | const | `const ForbiddenErrorSchema: ContractSchema<ForbiddenError>` | Common forbidden error schema. |
| `RateLimitErrorSchema` | const | `const RateLimitErrorSchema: ContractSchema<RateLimitError>` | Common rate-limit error schema. |
| `ServiceUnavailableErrorSchema` | const | `const ServiceUnavailableErrorSchema: ContractSchema<ServiceUnavailableError>` | Common service-unavailable error schema. |
| `SuccessSchema` | const | `const SuccessSchema: ContractSchema<SuccessResponse>` | Common success response schema. |
| `ValidationFailedOptions` | type alias | `type ValidationFailedOptions = Readonly<{ errors: unknown; message: string; fieldErrors?: Record<string, string[]>; formErrors?: string[]; }>` | Options for throwing a contract `VALIDATION_ERROR` oRPC error. |

## Pagination schemas

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `OffsetPaginationQuerySchema` | const | `const OffsetPaginationQuerySchema: ContractObjectSchema<OffsetPaginationQuery>` | Offset pagination schema for URL query parameters. |
| `OffsetPaginationInputSchema` | const | `const OffsetPaginationInputSchema: ContractObjectSchema<OffsetPaginationInput>` | Offset pagination schema for request bodies. |
| `OffsetPaginationMetaSchema` | const | `const OffsetPaginationMetaSchema: ContractObjectSchema<OffsetPaginationMeta>` | Offset pagination metadata schema for responses. |
| `CursorPaginationQuerySchema` | const | `const CursorPaginationQuerySchema: ContractObjectSchema<CursorPaginationQuery>` | Cursor pagination schema for URL query parameters. |
| `CursorPaginationInputSchema` | const | `const CursorPaginationInputSchema: ContractObjectSchema<CursorPaginationInput>` | Cursor pagination schema for request bodies. |
| `CursorPaginationMetaSchema` | const | `const CursorPaginationMetaSchema: ContractObjectSchema<CursorPaginationMeta>` | Cursor pagination metadata schema for responses. |

## Constants

| Symbol | Kind | Value | Description |
| --- | --- | --- | --- |
| `DEFAULT_INTEGER_MAX` | const | `2147483647` | Maximum integer used by contract numeric schemas. |
| `DEFAULT_PAGINATION_LIMIT` | const | `10` | Default page size for contract pagination schemas. |
| `DEFAULT_PAGINATION_LIMIT_MAX` | const | `1000` | Maximum page size accepted by contract pagination schemas. |
| `DEFAULT_PAGINATION_OFFSET` | const | `0` | Default offset for contract offset-pagination schemas. |

## Diagnostics

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `inspectContracts` | function | `function inspectContracts(target: ContractsInspectionTarget): InspectionReport` | Builds a JSON-stable inspection report for a contract primitive. |

## Result and error types

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `Result` | type alias | `type Result<TValue, TError> = OkResult<TValue> \| ErrorResult<TError>` | Discriminated success/error result union. |
| `OkResult` | type alias | `type OkResult<TValue> = Readonly<{ ok: true; value: TValue; }>` | Success arm of `Result`. |
| `ErrorResult` | type alias | `type ErrorResult<TError> = Readonly<{ ok: false; error: TError; }>` | Error arm of `Result`. |
| `SuccessResponse` | type alias | `type SuccessResponse = Readonly<{ success: boolean; message?: string; }>` | Common success response payload. |
| `NotFoundError` | type alias | `type NotFoundError = Readonly<{ resourceType: string; resourceId: string \| number; }>` | Not-found error data. |
| `ValidationError` | type alias | `type ValidationError = Readonly<{ formErrors: string[]; fieldErrors: Record<string, string[] \| undefined>; }>` | Validation error data. |
| `UnauthorizedError` | type alias | `type UnauthorizedError = Readonly<{ reason?: "missing_token" \| "invalid_token" \| "expired_token"; }>` | Unauthorized error data. |
| `ForbiddenError` | type alias | `type ForbiddenError = Readonly<{ requiredRole?: string; userRole?: string; }>` | Forbidden error data. |
| `RateLimitError` | type alias | `type RateLimitError = Readonly<{ retryAfter: number; limit: number; }>` | Rate-limit error data. |
| `ServiceUnavailableError` | type alias | `type ServiceUnavailableError = Readonly<{ retryAfter?: number; reason?: string; }>` | Service-unavailable error data. |

## Schema and pagination types

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `ContractSchema` | interface | `type ContractSchema<TOutput = unknown>` | Minimal schema contract (`parse`, `safeParse`, `optional`, `describe`). |
| `ContractObjectSchema` | type alias | `type ContractObjectSchema<TOutput = unknown>` | Object schema contract with `extend`/`merge`. |
| `ContractDefaultableSchema` | type alias | `type ContractDefaultableSchema<TOutput>` | Schema contract with a `default(value)` helper. |
| `ContractNumberSchema` | type alias | `type ContractNumberSchema = ContractDefaultableSchema<number>` | Numeric schema contract. |
| `ContractStringSchema` | type alias | `type ContractStringSchema = ContractDefaultableSchema<string>` | String schema contract. |
| `ContractParseResult` | type alias | `type ContractParseResult<TOutput>` | Result returned by `safeParse`. |
| `ContractSchemaInput` | type alias | `type ContractSchemaInput<T>` | Infer the accepted input value type from a Zod-compatible schema. |
| `ContractSchemaOutput` | type alias | `type ContractSchemaOutput<T>` | Infer the parsed output value type from a Zod-compatible schema. |
| `ContractSchemaLike` | type alias | `type ContractSchemaLike` | Cross-resolution schema constraint used at consumer-supplied boundaries. |
| `ContractObjectSchemaLike` | type alias | `type ContractObjectSchemaLike` | Cross-resolution object-schema constraint for consumer-supplied shapes. |
| `OffsetPaginationQuery` | type alias | `type OffsetPaginationQuery = Readonly<{ limit: number; offset: number; }>` | Offset pagination query shape. |
| `OffsetPaginationInput` | type alias | `type OffsetPaginationInput = Readonly<{ limit: number; offset: number; }>` | Offset pagination input shape. |
| `OffsetPaginationMeta` | type alias | `type OffsetPaginationMeta = Readonly<{ total: number; limit: number; offset: number; hasMore: boolean; }>` | Offset pagination response metadata. |
| `CursorPaginationQuery` | type alias | `type CursorPaginationQuery = Readonly<{ limit: number; cursor?: string; }>` | Cursor pagination query shape. |
| `CursorPaginationInput` | type alias | `type CursorPaginationInput = Readonly<{ limit: number; cursor?: string; }>` | Cursor pagination input shape. |
| `CursorPaginationMeta` | type alias | `type CursorPaginationMeta = Readonly<{ limit: number; nextCursor: string \| null; hasMore: boolean; }>` | Cursor pagination response metadata. |

## Schema option types

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `StringSchemaOptions` | type alias | `type StringSchemaOptions = Readonly<{ description?: string; }>` | Options for string-derived schema factories. |
| `BoundedStringSchemaOptions` | type alias | `type BoundedStringSchemaOptions = StringSchemaOptions & Readonly<{ min?: number; max: number; }>` | Options for `boundedString`. |
| `IntegerSchemaOptions` | type alias | `type IntegerSchemaOptions = Readonly<{ min?: number; max?: number; description?: string; }>` | Options for integer schema factories. |
| `DefaultedIntegerSchemaOptions` | type alias | `type DefaultedIntegerSchemaOptions = IntegerSchemaOptions & Readonly<{ default?: number; }>` | Options for defaulted integer factories. |
| `NotFoundOptions` | type alias | `type NotFoundOptions = Readonly<{ errors: unknown; path?: readonly string[]; resourceId?: string \| number; message?: string; }>` | Options accepted by `notFound`. |
| `ContractsInspectionTarget` | type alias | `type ContractsInspectionTarget = unknown` | Target accepted by `inspectContracts`. |
| `InspectionReport` | type alias | `type InspectionReport` | JSON-stable report returned by `inspectContracts`. |
| `InspectionStatus` | type alias | `type InspectionStatus = "ok" \| "warning" \| "error"` | Status field of `InspectionReport`. |

## `@netscript/contracts/crud`

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `createCrudContract` | function | `function createCrudContract<TEntity, TCreate, TUpdate>(options: CrudContractOptions<...>): CrudContract` | Generates a full list/get/create/update/delete oRPC CRUD contract. |
| `createReadOnlyContract` | function | `function createReadOnlyContract<TEntity>(options: { resource; entitySchema; idSchema?; filterSchema?; }): CrudContract` | Generates a read-only (list + get) CRUD contract. |
| `createListOnlyContract` | function | `function createListOnlyContract<TEntity>(options: { resource; entitySchema; filterSchema?; }): CrudContract` | Generates a list-only CRUD contract. |
| `CrudContract` | type alias | `type CrudContract = Readonly<{ list?; getById?; create?; update?; delete?; }>` | The generated CRUD contract map of operations. |
| `CrudContractOperation` | type alias | `type CrudContractOperation = BaseContractProcedure` | A single generated CRUD operation procedure. |
| `CrudContractOptions` | interface | `interface CrudContractOptions<TEntity, TCreate, TUpdate>` | Options accepted by `createCrudContract`. |
| `CrudRoute` | type alias | `type CrudRoute` | Concrete sound route type produced by every CRUD operation builder. |
| `CrudOperationDisable` | type alias | `type CrudOperationDisable` | Operation flags used when generating partial CRUD contracts. |
| `CrudIdInput` | type alias | `type CrudIdInput` | Input schema shape for CRUD operations addressed by identifier. |
| `CrudListInput` | type alias | `type CrudListInput` | Input schema shape for list operations with pagination and filters. |
| `CrudListOutput` | type alias | `type CrudListOutput` | Output schema shape for list operations with paginated entities. |
| `CrudUpdateInput` | type alias | `type CrudUpdateInput` | Input schema shape for update operations addressed by identifier. |
| `PartialCrudContract` | type alias | `type PartialCrudContract` | Generated CRUD contract shape when selected operations are disabled. |

## `@netscript/contracts/query`

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `paginatedQuery` | function | `function paginatedQuery<T>(model: QueryModelDelegate, options?: PaginatedQueryOptions): Promise<PaginatedResult<T>>` | Executes a page-based paginated query on a model delegate. |
| `offsetPaginatedQuery` | function | `function offsetPaginatedQuery<T>(model: QueryModelDelegate, options?: OffsetPaginatedQueryOptions): Promise<{ data: T[]; total: number; hasMore: boolean; }>` | Executes an offset-based paginated query on a model delegate. |
| `cursorPaginatedQuery` | function | `function cursorPaginatedQuery<T extends { id: string \| number }>(model: QueryModelDelegate, options?: CursorPaginatedQueryOptions): Promise<{ data: T[]; nextCursor: string \| null; hasMore: boolean; }>` | Executes a cursor-based paginated query on a model delegate. |
| `buildFilterWhere` | function | `function buildFilterWhere(filters: FilterCondition[]): Record<string, unknown>` | Builds a structured `where` clause from filter conditions. |
| `buildSearchCondition` | function | `function buildSearchCondition(query: string, fields: string[]): Record<string, unknown> \| null` | Builds a structured search condition across the given fields. |
| `combineConditions` | function | `function combineConditions(options: { filters?; search?; searchFields?; }): Record<string, unknown>` | Combines filter and search conditions into one `where` clause. |
| `createPaginatedOutput` | function | `function createPaginatedOutput<T>(itemSchema: ContractSchema<T>): ContractObjectSchema<PaginatedResult<T>>` | Wraps an item schema in an offset-paginated output schema. |
| `createCursorPaginatedOutput` | function | `function createCursorPaginatedOutput<T>(itemSchema: ContractSchema<T>): ContractObjectSchema<CursorPaginatedResult<T>>` | Wraps an item schema in a cursor-paginated output schema. |
| `PaginationInputSchema` | const | `const PaginationInputSchema: ContractObjectSchema<PaginationInput>` | Page/limit pagination input schema. |
| `PaginationOutputSchema` | const | `const PaginationOutputSchema: ContractObjectSchema<PaginationOutput>` | Page pagination output metadata schema. |
| `OffsetPaginationInputSchema` | const | `const OffsetPaginationInputSchema: ContractObjectSchema<OffsetPaginationInput>` | Offset/limit pagination input schema. |
| `CursorPaginationInputSchema` | const | `const CursorPaginationInputSchema: ContractObjectSchema<CursorPaginationInput>` | Cursor pagination input schema. |
| `CursorPaginationOutputSchema` | const | `const CursorPaginationOutputSchema: ContractObjectSchema<CursorPaginationOutput>` | Cursor pagination output metadata schema. |
| `SearchInputSchema` | const | `const SearchInputSchema: ContractObjectSchema<SearchInput>` | Search/filter input schema. |
| `FilterConditionSchema` | const | `const FilterConditionSchema: ContractObjectSchema<FilterCondition>` | Single filter condition schema. |
| `FiltersSchema` | const | `const FiltersSchema: ContractSchema<Filters>` | Array-of-filters schema. |
| `FilterOperatorSchema` | const | `const FilterOperatorSchema: ContractSchema<FilterOperator>` | Filter operator enum schema. |
| `PaginationInput` | type alias | `type PaginationInput = Readonly<{ page; limit; sortBy?; sortOrder; }>` | Page/limit pagination input. |
| `PaginationOutput` | type alias | `type PaginationOutput = Readonly<{ page; limit; total; totalPages; hasNext; hasPrev; }>` | Page pagination output metadata. |
| `OffsetPaginationInput` | type alias | `type OffsetPaginationInput = Readonly<{ offset; limit; sortBy?; sortOrder; }>` | Offset/limit pagination input. |
| `CursorPaginationInput` | type alias | `type CursorPaginationInput = Readonly<{ cursor?; limit; direction; }>` | Cursor pagination input. |
| `CursorPaginationOutput` | type alias | `type CursorPaginationOutput = Readonly<{ nextCursor; prevCursor; hasMore; }>` | Cursor pagination output metadata. |
| `FilterCondition` | type alias | `type FilterCondition = Readonly<{ field; operator; value?; }>` | Single filter condition. |
| `Filters` | type alias | `type Filters = readonly FilterCondition[]` | Ordered list of filter conditions. |
| `FilterOperator` | type alias | `type FilterOperator` | Supported filter operators (equals, contains, gt, in, isNull, and so on). |
| `SearchInput` | type alias | `type SearchInput = Readonly<{ search?; searchFields?; filters?; }>` | Search + filter input. |
| `PaginatedResult` | interface | `interface PaginatedResult<T>` | Offset-paginated result shape. |
| `CursorPaginatedResult` | interface | `interface CursorPaginatedResult<T>` | Cursor-paginated result shape. |
| `PaginatedQueryOptions` | interface | `interface PaginatedQueryOptions extends Partial<PaginationInput>` | Options for an offset-paginated query. |
| `OffsetPaginatedQueryOptions` | interface | `interface OffsetPaginatedQueryOptions` | Options for an offset-paginated query. |
| `CursorPaginatedQueryOptions` | interface | `interface CursorPaginatedQueryOptions` | Options for a cursor-paginated query. |
| `QueryModelDelegate` | interface | `interface QueryModelDelegate` | Minimal model delegate contract used by query helpers. |

The three executors apply validated pagination parameters to a query delegate:

| Executor | Input | Returns |
| --- | --- | --- |
| `paginatedQuery` | page, limit | Total count and pages. |
| `offsetPaginatedQuery` | offset, limit | Total count and whether more items exist. |
| `cursorPaginatedQuery` | cursor, limit, direction | The next cursor. |

See the [pagination examples](#examples).

## `@netscript/contracts/transform`

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `createTransformer` | function | `function createTransformer<TInput, TOutput>(transform: TransformFn<TInput, TOutput>): Transformer<TInput, TOutput>` | Wraps a transform function into a composable `Transformer`. |
| `composeTransformers` | function | `function composeTransformers(...transformers): Transformer` | Composes 2-4 transformers left-to-right into one transformer. |
| `createPickTransformer` | function | `function createPickTransformer<T>(): PickTransformerFactory<T>` | Creates a factory producing transformers that pick keys. |
| `createOmitTransformer` | function | `function createOmitTransformer<T>(): OmitTransformerFactory<T>` | Creates a factory producing transformers that omit keys. |
| `Transformer` | interface | `interface Transformer<TInput, TOutput>` | A composable input-to-output transformer. |
| `TransformFn` | type alias | `type TransformFn<TInput, TOutput> = (input: TInput) => TOutput` | The underlying transform function signature. |
| `PickTransformerFactory` | type alias | `type PickTransformerFactory<T> = (...keys) => Transformer<T, Pick<T, K>>` | Factory returned by `createPickTransformer`. |
| `OmitTransformerFactory` | type alias | `type OmitTransformerFactory<T> = (...keys) => Transformer<T, Omit<T, K>>` | Factory returned by `createOmitTransformer`. |

## Command contracts

`@netscript/contracts/commands` adds three command codes to the six base errors and keeps procedure
metadata. Importing the root contract keeps its own error map.

| Symbol                       | Kind       | Description                                         |
| ---------------------------- | ---------- | --------------------------------------------------- |
| `commandBaseContract`        | const      | Opt-in builder with exact base and command errors.  |
| `CommandContractErrors`      | type alias | Nine-code error vocabulary of the opt-in builder.   |
| `CommandContractRoute`       | type alias | Input route retaining exact errors and metadata.    |
| `CommandContractOutputRoute` | type alias | Output route retaining exact errors and metadata.   |
| `CommandErrorConstructors`   | type alias | Typed constructors for command transport failures.  |
| `throwCommandContractError`  | function   | Maps three safe failures and rethrows other errors. |
| `CommandConflictData`        | type alias | Redacted optimistic conflict data.                  |
| `CommandConflictSchema`      | const      | Strict conflict data schema.                        |
| `CommandContractFailure`     | type alias | Three failures supported by transport translation.  |
| `CommandErrorMap`            | type alias | Exact command code, status, message and schema map. |
| `commandErrorMap`            | const      | Three opt-in command error declarations.            |
| `CommandInProgressData`      | type alias | Bounded retry information.                          |
| `CommandInProgressSchema`    | const      | Strict in-progress data schema.                     |
| `IdempotencyKeyReuseData`    | type alias | Redacted reused-key data.                           |
| `IdempotencyKeyReuseSchema`  | const      | Strict reused-key data schema.                      |

## `@netscript/contracts/streams`

Runtime-free Durable Streams SSE endpoint contracts and canonical offset/cursor validation, shared
across servers, clients, and Fresh routes without importing oRPC or runtime adapters.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `defineStreamEndpoint` | function | `function defineStreamEndpoint<TParams, TQuery>(definition: StreamEndpointDefinition<TParams, TQuery>): StreamEndpointContract<TParams, TQuery>` | Validates and freezes a parameterized stream proxy endpoint contract. |
| `buildStreamEndpointUrl` | function | `function buildStreamEndpointUrl<TParams, TQuery>(endpoint: StreamEndpointContract<TParams, TQuery>, input: StreamEndpointUrlInput<TParams, TQuery>): string` | Builds a validated SSE proxy URL with encoded path params, non-reserved query params, and canonical `offset`/`cursor`. |
| `isValidStreamOffset` | function | `function isValidStreamOffset(value: string): boolean` | Canonical Durable Streams offset/cursor grammar guard (non-empty printable ASCII without whitespace/NUL, max 512 bytes). |
| `STREAM_OFFSET_MAX_BYTES` | const | `512` | Maximum accepted byte length for an opaque stream offset or cursor token. |
| `STREAM_ENDPOINT_PROTOCOL_V1` | const | `Readonly<{ family: 'netscript.durable-stream-sse'; major: 1 }>` | Canonical protocol version metadata for v1 Durable Streams SSE endpoints. |
| `STREAM_ENDPOINT_CLIENT_AUTH_MODES` | const | `readonly ['bearer', 'cookie', 'bearer-or-cookie']` | Finite set of valid client credential transport modes. |
| `RESERVED_STREAM_QUERY_PARAMS` | const | `readonly ['offset', 'live', 'cursor']` | Query parameter names reserved by the Durable Streams SSE proxy protocol. |
| `StreamEndpointClientAuthMode` | type alias | `'bearer' \| 'cookie' \| 'bearer-or-cookie'` | Allowed client credential transport mode declared on an endpoint. |
| `StreamEndpointProtocol` | interface | `interface StreamEndpointProtocol { readonly family: 'netscript.durable-stream-sse'; readonly major: 1; }` | Protocol discriminator identifying a NetScript Durable Streams SSE endpoint contract. |
| `StreamEndpointDefinition` | interface | `interface StreamEndpointDefinition<TParams, TQuery>` | Input definition accepted by `defineStreamEndpoint`. |
| `StreamEndpointContract` | interface | `interface StreamEndpointContract<TParams, TQuery>` | Immutable validated stream endpoint contract returned by `defineStreamEndpoint`. |
| `StreamEndpointUrlInput` | interface | `interface StreamEndpointUrlInput<TParams, TQuery>` | Input options accepted by `buildStreamEndpointUrl`. |

## `@netscript/contracts/typebox`

Opt-in TypeBox `Compile()` validator and Standard Schema v1 adapter for large (100 KB+) batch
ingestion routes. Zod 4 (`@netscript/contracts`) remains NetScript's default validator across all
routes and services. Re-exports `ContractParseResult` and `ContractSchema`.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `typeboxSchema` | function | `function typeboxSchema<T extends TSchema>(schema: T): TypeBoxContractSchema<Static<T>>` | Compile a TypeBox schema once into a reusable `ContractSchema` and Standard Schema v1 adapter. |
| `typeboxObjectSchema` | function | `function typeboxObjectSchema<T extends TObject<TProperties>>(schema: T): TypeBoxObjectContractSchema<Static<T>, T['properties']>` | Compile a TypeBox `Type.Object(...)` schema preserving `.shape` for object-shape builders. |
| `createTypeBoxOpenApiConverter` | function | `function createTypeBoxOpenApiConverter(): TypeBoxOpenApiConverter` | Create a structural `@orpc/openapi` schema converter matching `'~standard'.vendor === 'typebox'`. |
| `TypeBoxContractSchema` | interface | `interface TypeBoxContractSchema<TOutput = unknown>` | Compiled TypeBox contract schema implementing `ContractSchema` with `toJSONSchema()`. |
| `TypeBoxObjectContractSchema` | interface | `interface TypeBoxObjectContractSchema<TOutput, TShape>` | Object-specialized `TypeBoxContractSchema` exposing `.shape`. |
| `TypeBoxOpenApiConverter` | interface | `interface TypeBoxOpenApiConverter` | Structural `@orpc/openapi` `SchemaConverter` exposing `condition()` and `convert()`. |
| `TypeBoxStandardJsonSchema` | interface | `interface TypeBoxStandardJsonSchema` | Standard Schema v1 `jsonSchema` hook exposing `input()` and `output()`. |
| `TypeBoxValidationError` | class | `class TypeBoxValidationError extends Error` | Error thrown by `.parse()` carrying structured `issues`. |
| `TypeBoxValidationIssue` | interface | `interface TypeBoxValidationIssue` | Validation diagnostic extracted from TypeBox `Compiled.Errors()`. |

## `@netscript/contracts/mcp`

Browser-safe, fail-closed MCP tool opt-in metadata helpers, MCP Apps (`ui://`) and A2UI-over-MCP
(`a2ui://`) resource descriptors, and structural types for oRPC contracts, without importing any
server, OpenAPI, or MCP runtime package. Repeated `.meta(mcpMeta(...))` calls replace the stored
`mcp` metadata wholesale, clearing any omitted limits, UI bindings, or annotations while preserving
sibling `access` and `policy` metadata. Tool `ui` metadata accepts only `resourceUri` (`ui://...`)
and `visibility` (`('model' | 'app')[]`, defaulting to `['model', 'app']`), while security and
rendering metadata (`csp`, `permissions`, `prefersBorder`, `domain`) lives exclusively on resource
descriptors built with `defineMcpUiResource`.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `mcpMeta` | function | `function mcpMeta(incoming: NetScriptMcpMeta): { readonly mcp: NetScriptMcpMeta }` | Creates fail-closed MCP tool opt-in metadata with wholesale replace semantics for `.meta(...)`, validating and lowering optional `ui` into `_meta.ui` (plus `_meta['ui/resourceUri']` when `resourceUri` is set). |
| `getMcpMeta` | function | `function getMcpMeta(procedure: NetScriptMcpProcedureCarrier): NetScriptMcpMeta \| undefined` | Reads `NetScriptMcpMeta` from a contract or procedure carrier, returning `undefined` when absent or malformed. |
| `defineMcpUiResource` | function | `function defineMcpUiResource(input: NetScriptMcpUiResourceInput): NetScriptMcpUiResourceDescriptor` | Validates and freezes a `ui://` MCP Apps resource descriptor (`text/html;profile=mcp-app`) with resource-level `_meta.ui` (`csp`, `permissions`, `prefersBorder`, `domain`). |
| `defineA2uiResource` | function | `function defineA2uiResource(input: NetScriptA2uiResourceInput): NetScriptA2uiResourceDescriptor` | Validates and freezes an `a2ui://` A2UI-over-MCP resource descriptor (`application/a2ui+json`) with optional deduplicated `catalogIds`. |
| `NetScriptMcpMeta` | interface | `interface NetScriptMcpMeta` | Contract-level MCP tool exposure metadata (`enabled`, naming, annotations, icons, extension metadata, tool `ui`, and result/progress caps). |
| `NetScriptMcpToolAnnotations` | interface | `interface NetScriptMcpToolAnnotations` | Structural MCP behavioral hint annotations (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). |
| `NetScriptMcpIcon` | interface | `interface NetScriptMcpIcon` | Public catalog icon descriptor (`src`, optional `mimeType` and `sizes`). |
| `NetScriptMcpUiToolVisibility` | type alias | `type NetScriptMcpUiToolVisibility = 'model' \| 'app'` | Caller audience authorized to discover or invoke an MCP tool (`'model'` or `'app'`). |
| `NetScriptMcpUiToolMeta` | interface | `interface NetScriptMcpUiToolMeta` | Tool-level MCP Apps UI metadata (`resourceUri`, `visibility`); forbids resource-only security and rendering fields. |
| `NetScriptMcpUiResourceCsp` | interface | `interface NetScriptMcpUiResourceCsp` | Content Security Policy origin allowlists (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`) on resource `_meta.ui.csp`. |
| `NetScriptMcpUiResourcePermissions` | interface | `interface NetScriptMcpUiResourcePermissions` | Wire-format sandbox permissions (`camera`, `microphone`, `geolocation`, `clipboardWrite`) lowered to `{}` on resource `_meta.ui.permissions`. |
| `NetScriptMcpUiResourceMeta` | interface | `interface NetScriptMcpUiResourceMeta` | Resource-level `_meta.ui` security and rendering metadata (`csp`, `permissions`, `prefersBorder`, `domain`). |
| `NetScriptMcpUiResourceInput` | interface | `interface NetScriptMcpUiResourceInput` | Input options accepted by `defineMcpUiResource` (supports ergonomic boolean `true` or `{}` permissions). |
| `NetScriptMcpUiResourceDescriptor` | interface | `interface NetScriptMcpUiResourceDescriptor` | Validated, immutable `ui://` MCP Apps resource descriptor returned by `defineMcpUiResource`. |
| `NetScriptA2uiResourceInput` | interface | `interface NetScriptA2uiResourceInput` | Input options accepted by `defineA2uiResource`. |
| `NetScriptA2uiResourceDescriptor` | interface | `interface NetScriptA2uiResourceDescriptor` | Validated, immutable `a2ui://` A2UI-over-MCP resource descriptor returned by `defineA2uiResource`. |
| `NetScriptMcpProcedureCarrier` | interface | `interface NetScriptMcpProcedureCarrier` | Structural carrier matching any contract or procedure leaf exposing `'~orpc'.meta`. |
| `NetScriptMcpMetaPlugin` | interface | `interface NetScriptMcpMetaPlugin` | Structural metadata plugin contract with `name: 'mcp'` and wholesale replace `init(meta)`. |

```typescript
import { accessMeta, routeMeta, baseContract } from '@netscript/contracts';
import {
  defineA2uiResource,
  defineMcpUiResource,
  getMcpMeta,
  mcpMeta,
} from '@netscript/contracts/mcp';
import { z } from 'zod';

export const editorResource = defineMcpUiResource({
  uri: 'ui://acme-whiteboard/editor',
  title: 'Interactive Diagram Editor',
  csp: { connectDomains: ['https://assets.example.com'] },
  permissions: { clipboardWrite: true },
  prefersBorder: true,
});

export const previewResource = defineA2uiResource({
  uri: 'a2ui://acme-workflows/draft-preview',
  title: 'Pipeline Draft Preview',
  catalogIds: ['https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'],
});

export const getOrder = baseContract
  .meta(routeMeta({ method: 'GET', path: '/orders/{id}', summary: 'Fetch an order by ID' }))
  .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
  .meta(mcpMeta({
    enabled: true,
    name: 'orders_get',
    maxResultBytes: 32_768,
    ui: { resourceUri: editorResource.uri, visibility: ['model', 'app'] },
  }))
  .input(z.object({ id: z.string().min(1) }))
  .output(z.object({ id: z.string(), status: z.string() }));

const mcp = getMcpMeta(getOrder);
```

## Examples

### Page pagination (page and limit)

Schema, contract, validated input, typed query execution and response metadata.

```typescript
import { z } from 'zod';
import { routeMeta, baseContract, type BaseContractRoute } from '@netscript/contracts';
import {
  paginatedQuery,
  PaginationInputSchema,
  createPaginatedOutput,
} from '@netscript/contracts/query';

const UserSchema = z.object({ id: z.number(), name: z.string() });

export const listUsersContract = baseContract
  .meta(routeMeta({ method: 'GET', path: '/users' }))
  .input(PaginationInputSchema)
  .output(createPaginatedOutput(UserSchema));

export async function handleListUsers(input: z.infer<typeof PaginationInputSchema>) {
  const result = await paginatedQuery(db.user, input);
  return result;
}
```

### Offset pagination (offset and limit)

For infinite scroll, or pagination that doesn't need total pages.

```typescript
import { z } from 'zod';
import { routeMeta, baseContract } from '@netscript/contracts';
import {
  offsetPaginatedQuery,
  OffsetPaginationInputSchema,
} from '@netscript/contracts/query';

const UserSchema = z.object({ id: z.number(), name: z.string() });

export const listUsersOffsetContract = baseContract
  .meta(routeMeta({ method: 'GET', path: '/users/offset' }))
  .input(OffsetPaginationInputSchema)
  .output(z.object({
    data: z.array(UserSchema),
    total: z.number(),
    hasMore: z.boolean(),
  }));

export async function handleListUsersOffset(input: z.infer<typeof OffsetPaginationInputSchema>) {
  const result = await offsetPaginatedQuery(db.user, input);
  return result;
}
```

### Cursor pagination

For large datasets and active feeds.

```typescript
import { z } from 'zod';
import { routeMeta, baseContract } from '@netscript/contracts';
import {
  cursorPaginatedQuery,
  CursorPaginationInputSchema,
} from '@netscript/contracts/query';

const UserSchema = z.object({ id: z.number(), name: z.string() });

export const listUsersCursorContract = baseContract
  .meta(routeMeta({ method: 'GET', path: '/users/cursor' }))
  .input(CursorPaginationInputSchema)
  .output(z.object({
    data: z.array(UserSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
  }));

export async function handleListUsersCursor(input: z.infer<typeof CursorPaginationInputSchema>) {
  const { data, nextCursor, hasMore } = await cursorPaginatedQuery<{ id: number; name: string }>(db.user, {
    cursor: input.cursor,
    limit: input.limit,
    direction: input.direction,
    cursorField: 'id',
  });
  return { data, nextCursor, hasMore };
}
```
