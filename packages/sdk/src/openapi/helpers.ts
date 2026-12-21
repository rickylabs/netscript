/**
 * OpenAPI Helpers
 *
 * Utilities for generating OpenAPI specifications.
 *
 * @module
 */

import type { RouterContract } from '@orpc/contract';
import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod';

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
  generate(router: RouterContract, document?: Record<string, unknown>): Promise<OpenAPIDocument>;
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

/**
 * Create an OpenAPI generator for Zod and NetScript TypeBox contracts.
 *
 * @returns OpenAPI generator.
 */
export function createOpenAPIGenerator(): OpenAPIGeneratorLike {
  const generator = new OpenAPIGenerator({ converters: [new ZodToJsonSchemaConverter()] });
  return {
    async generate(router, document) {
      return { ...await generator.generate(router, { base: document }) };
    },
  };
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
  router: RouterContract,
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
