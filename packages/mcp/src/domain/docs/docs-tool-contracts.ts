import type { JsonSchema } from '../schema.ts';
import {
  GUIDANCE_CONFIDENCE_LEVELS,
  GUIDANCE_LINK_RELATIONS,
  GUIDANCE_MAX_CODE_CHARACTERS,
  GUIDANCE_MAX_CODE_EXCERPTS_PER_RECOMMENDATION,
  GUIDANCE_MAX_EXCERPT_CHARACTERS,
  GUIDANCE_MAX_FALLBACK_CHARACTERS,
  GUIDANCE_MAX_INTENT_CHARACTERS,
  GUIDANCE_MAX_RECOMMENDATIONS,
  GUIDANCE_MAX_RELATED_LINKS,
  GUIDANCE_MAX_WHY_CHARACTERS,
  GUIDANCE_STAGES,
} from './guidance-contract.ts';

const objectSchema = (
  properties: Record<string, unknown> = {},
  required: string[] = [],
): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const stringProperty = { type: 'string' } as const;
const limitProperty = { type: 'integer', minimum: 1, maximum: 100 } as const;
const searchLimitProperty = { type: 'integer', minimum: 1, maximum: 20 } as const;

const docsCitationShape = objectSchema({
  frameworkVersion: stringProperty,
  sha256: { type: 'string', minLength: 64, maxLength: 64 },
}, ['frameworkVersion', 'sha256']);

const guidanceCitationShape = objectSchema({
  slug: stringProperty,
  section: stringProperty,
  heading: stringProperty,
}, ['slug', 'section', 'heading']);

const guidanceCodeShape = objectSchema({
  language: stringProperty,
  code: { type: 'string', maxLength: GUIDANCE_MAX_CODE_CHARACTERS },
  source: guidanceCitationShape,
}, ['language', 'code', 'source']);

const guidanceRecommendationShape = objectSchema({
  stage: { enum: [...GUIDANCE_STAGES] },
  slug: stringProperty,
  section: stringProperty,
  heading: stringProperty,
  why: { type: 'string', maxLength: GUIDANCE_MAX_WHY_CHARACTERS },
  excerpt: { type: 'string', maxLength: GUIDANCE_MAX_EXCERPT_CHARACTERS },
  code: {
    type: 'array',
    maxItems: GUIDANCE_MAX_CODE_EXCERPTS_PER_RECOMMENDATION,
    items: guidanceCodeShape,
  },
}, ['stage', 'slug', 'section', 'heading', 'why', 'excerpt', 'code']);

const guidanceRelatedShape = objectSchema({
  relation: { enum: [...GUIDANCE_LINK_RELATIONS] },
  slug: stringProperty,
  section: stringProperty,
  heading: stringProperty,
}, ['relation', 'slug', 'section', 'heading']);

/** Documentation and guidance tool names. */
export type DocsToolName = 'search_docs' | 'list_docs' | 'get_doc' | 'find_guidance';

/** Input JSON Schemas for documentation and guidance tools. */
export const DOCS_TOOL_INPUT_SHAPES: Readonly<Record<DocsToolName, JsonSchema>> = {
  search_docs: objectSchema({ query: stringProperty, limit: searchLimitProperty }, ['query']),
  list_docs: objectSchema({ limit: limitProperty }),
  get_doc: objectSchema({
    slug: { type: 'string', minLength: 1, maxLength: 2000 },
    section: { type: 'string', minLength: 1, maxLength: 2000 },
    full: { type: 'boolean' },
    cursor: { type: 'string', minLength: 1, maxLength: 128 },
  }, ['slug']),
  find_guidance: objectSchema({
    intent: {
      type: 'string',
      minLength: 1,
      maxLength: GUIDANCE_MAX_INTENT_CHARACTERS,
    },
    limit: { type: 'integer', minimum: 1, maximum: GUIDANCE_MAX_RECOMMENDATIONS },
  }, ['intent']),
};

/** Output JSON Schemas for documentation and guidance tools. */
export const DOCS_TOOL_OUTPUT_SHAPES: Readonly<Record<DocsToolName, JsonSchema>> = {
  search_docs: objectSchema({
    citation: docsCitationShape,
    confidence: { enum: ['low'] },
    fallback: { type: 'string', maxLength: GUIDANCE_MAX_FALLBACK_CHARACTERS },
    count: { type: 'integer' },
    matches: {
      type: 'array',
      maxItems: 20,
      items: objectSchema({
        slug: stringProperty,
        title: stringProperty,
        snippet: stringProperty,
        score: { type: 'number' },
      }, ['slug', 'title', 'snippet', 'score']),
    },
  }, ['count', 'matches']),
  list_docs: objectSchema({
    citation: docsCitationShape,
    count: { type: 'integer' },
    corpus: objectSchema({
      kind: { enum: ['filesystem', 'embedded'] },
      root: { type: ['string', 'null'] },
      documentCount: { type: 'integer' },
    }, ['kind', 'root', 'documentCount']),
    docs: {
      type: 'array',
      maxItems: 100,
      items: objectSchema({
        slug: stringProperty,
        title: stringProperty,
        description: stringProperty,
      }, ['slug', 'title', 'description']),
    },
  }, ['count', 'corpus', 'docs']),
  get_doc: objectSchema({
    citation: docsCitationShape,
    contractVersion: { enum: [2] },
    mode: { enum: ['verbatim', 'extract', 'full'] },
    description: stringProperty,
    outline: {
      type: 'array',
      items: objectSchema({
        heading: stringProperty,
        slug: stringProperty,
        characters: { type: 'integer', minimum: 0 },
      }, ['heading', 'slug', 'characters']),
    },
    omitted: objectSchema({
      blocks: { type: 'integer', minimum: 0 },
      characters: { type: 'integer', minimum: 0 },
    }, ['blocks', 'characters']),
    nextCursor: { type: 'string', maxLength: 128 },
    slug: stringProperty,
    title: stringProperty,
    section: stringProperty,
    content: stringProperty,
    redirectedFrom: stringProperty,
  }, ['slug', 'title', 'content', 'mode', 'contractVersion']),
  find_guidance: objectSchema({
    citation: docsCitationShape,
    intent: { type: 'string', maxLength: GUIDANCE_MAX_INTENT_CHARACTERS },
    confidence: { enum: [...GUIDANCE_CONFIDENCE_LEVELS] },
    recommendations: {
      type: 'array',
      maxItems: GUIDANCE_MAX_RECOMMENDATIONS,
      items: guidanceRecommendationShape,
    },
    related: {
      type: 'array',
      maxItems: GUIDANCE_MAX_RELATED_LINKS,
      items: guidanceRelatedShape,
    },
    fallback: { type: 'string', maxLength: GUIDANCE_MAX_FALLBACK_CHARACTERS },
    truncated: { type: 'boolean' },
  }, ['intent', 'confidence', 'recommendations', 'related', 'truncated']),
};
