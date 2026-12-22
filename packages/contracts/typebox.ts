/**
 * Opt-in TypeBox `Compile()` contract validator subpath (`@netscript/contracts/typebox`).
 *
 * Zod 4 (`@netscript/contracts`) remains NetScript's default validator across all routes and
 * services. Import this subpath when building contracts with large (100 KB+) batch payloads
 * that benefit from JIT-compiled JSON Schema validation (`typebox@1.4.10` `Compile()`).
 *
 * @example Define an oRPC contract route using compiled TypeBox schemas
 * ```typescript
 * import { routeMeta, baseContract } from '@netscript/contracts';
 * import { typeboxSchema } from '@netscript/contracts/typebox';
 * import Type from 'typebox';
 *
 * const BatchItem = Type.Object({ id: Type.String(), amount: Type.Number({ minimum: 0 }) });
 * const BatchInput = typeboxSchema(Type.Object({ items: Type.Array(BatchItem) }));
 *
 * export const ingestBatch = baseContract
 *   .meta(routeMeta({ method: 'POST', path: '/ingest' }))
 *   .input(BatchInput)
 *   .output(typeboxSchema(Type.Object({ accepted: Type.Integer() })));
 * ```
 *
 * @module
 */

export type { ContractParseResult, ContractSchema } from './src/domain/schema-types.ts';
export {
  createTypeBoxOpenApiConverter,
  type TypeBoxContractSchema,
  type TypeBoxObjectContractSchema,
  typeboxObjectSchema,
  type TypeBoxOpenApiConverter,
  typeboxSchema,
  type TypeBoxStandardJsonSchema,
  TypeBoxValidationError,
  type TypeBoxValidationIssue,
} from './src/typebox/typebox-contract-schema.ts';
