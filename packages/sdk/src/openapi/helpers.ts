/**
 * OpenAPI Helpers
 *
 * Utilities for generating OpenAPI specifications.
 *
 * @module
 */

import { type ConditionalSchemaConverter, OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import type { TypeBoxContractSchema } from '@netscript/contracts/typebox';

/**
 * Public OpenAPI document shape returned by the SDK.
 */
export type OpenAPIDocument = Record<string, unknown>;

/**
 * Minimal generator contract exposed by the SDK.
 */
export interface OpenAPIGeneratorLike {
  /**
   * Generate an OpenAPI document for a contract router.
   *
   * @param router - Contract router object.
   * @param document - Partial document definition.
   * @returns Generated OpenAPI document.
   */
  generate(router: object, document?: Record<string, unknown>): Promise<OpenAPIDocument>;
}

/**
 * Shared OpenAPI configuration contract used by higher-level packages.
 */
export interface OpenAPIConfig {
  /** API title. */
  title: string;
  /** API version string. */
  version: string;
  /** Optional API description. */
  description?: string;
  /** Optional server definitions. */
  servers?: Array<{ url: string; description?: string }>;
}

// Read the schema's own Standard JSON Schema adapter. A runtime import of
// @netscript/contracts/typebox would bundle its compiler even in Zod-only apps.
function typeBoxJson(schema: unknown) {
  const standard = (schema as TypeBoxContractSchema | undefined)?.['~standard'];
  return standard?.vendor === 'typebox' ? standard.jsonSchema : undefined;
}
const typeBox: ConditionalSchemaConverter = {
  condition: (schema, { strategy }) => typeof typeBoxJson(schema)?.[strategy] === 'function',
  convert(schema, { strategy }) {
    return [true, typeBoxJson(schema)![strategy]({ target: 'draft-2020-12' })];
  },
};

/**
 * Create an OpenAPI generator for Zod and NetScript TypeBox contracts.
 *
 * @returns OpenAPI generator.
 */
export function createOpenAPIGenerator(): OpenAPIGeneratorLike {
  return new OpenAPIGenerator({
    schemaConverters: [
      new ZodToJsonSchemaConverter(),
      typeBox,
    ],
  }) as OpenAPIGeneratorLike;
}

/**
 * Generate an OpenAPI document from a contract router.
 *
 * @param router - Contract router object.
 * @param generator - OpenAPI generator.
 * @param config - OpenAPI document metadata.
 * @returns Generated OpenAPI document.
 */
export async function generateOpenAPISpec(
  router: object,
  generator: OpenAPIGeneratorLike,
  config: OpenAPIConfig,
): Promise<OpenAPIDocument> {
  return await generator.generate(router, {
    info: {
      title: config.title,
      version: config.version,
      description: config.description,
    },
    servers: config.servers ?? [{ url: '/api' }],
  });
}
