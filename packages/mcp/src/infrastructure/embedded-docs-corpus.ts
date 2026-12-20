import {
  compareDocsCodePoints,
  type DocsCorpusPort,
  type DocsDocument,
  type DocsDocumentTooLargeError,
  type DocsSearchMatch,
  docsSlugCandidates,
  type DocsSummary,
  MAX_INDEXED_DOC_LENGTH,
  normalizeDocsSlug,
} from '../domain/docs/docs-corpus-port.ts';
import { GuidanceIndex } from '../domain/docs/guidance-index.ts';
import type { GuidanceResult } from '../domain/docs/guidance-contract.ts';
import { processDocsSources, rankDocument, tokenize, toSummary } from './filesystem-docs-corpus.ts';

/** One Markdown asset shipped with the package. */
export interface EmbeddedDocsSource {
  /** Stable document slug. */
  readonly slug: string;
  /** Markdown source text. */
  readonly source: string;
}

/** Options for a package-shipped, in-memory documentation corpus. */
export interface EmbeddedDocsCorpusOptions {
  /** Markdown assets embedded by the package composition root. */
  readonly documents: readonly EmbeddedDocsSource[];
  /** Source admission ceiling; oversized documents are rejected individually, never truncated. */
  readonly maxDocumentLength?: number;
}

/** Immutable docs corpus backed by Markdown assets imported with the package. */
export class EmbeddedDocsCorpus implements DocsCorpusPort {
  readonly #documents: ReadonlyMap<string, DocsDocument>;
  readonly #aliases: ReadonlyMap<string, string>;
  readonly #rejected: ReadonlyMap<string, DocsDocumentTooLargeError>;
  readonly #guidance: GuidanceIndex;

  /** Parse the supplied package assets once at composition time. */
  constructor(options: EmbeddedDocsCorpusOptions) {
    const maxLength = options.maxDocumentLength ?? MAX_INDEXED_DOC_LENGTH;
    const { documents, aliases, rejected } = processDocsSources(options.documents, maxLength);
    this.#documents = documents;
    this.#aliases = aliases;
    this.#rejected = rejected;
    this.#guidance = new GuidanceIndex(documents.values());
  }

  /** List embedded document summaries in stable slug order. */
  list(): Promise<readonly DocsSummary[]> {
    return Promise.resolve(
      [...this.#documents.values()].map(toSummary).sort((left, right) =>
        compareDocsCodePoints(left.slug, right.slug)
      ),
    );
  }

  /** Rank embedded documents using the shared lexical index rules. */
  search(query: string): Promise<readonly DocsSearchMatch[]> {
    const terms = tokenize(query);
    if (terms.length === 0) {
      return Promise.resolve([]);
    }
    return Promise.resolve(
      [...this.#documents.values()].map((document) => rankDocument(document, terms))
        .filter((match): match is DocsSearchMatch => match !== undefined)
        .sort((left, right) =>
          right.score - left.score || compareDocsCodePoints(left.slug, right.slug)
        ),
    );
  }

  /** Retrieve an embedded document by normalized slug or alias. */
  get(slug: string): Promise<DocsDocument | undefined> {
    const normalized = normalizeDocsSlug(slug);
    const candidate =
      docsSlugCandidates(slug).find((key) =>
        this.#documents.has(key) || this.#aliases.has(key) || this.#rejected.has(key)
      ) ?? normalized;
    const canonicalSlug = this.#aliases.get(candidate) ?? candidate;
    const rejection = this.#rejected.get(canonicalSlug);
    if (rejection) return Promise.reject(rejection);
    const document = this.#documents.get(canonicalSlug);
    if (!document) return Promise.resolve(undefined);
    if (canonicalSlug !== normalized) {
      return Promise.resolve({ ...document, redirectedFrom: normalized });
    }
    return Promise.resolve(document);
  }

  /** Resolve embedded section-level guidance through the shared index. */
  findGuidance(intent: string): Promise<GuidanceResult> {
    return Promise.resolve(this.#guidance.find(intent));
  }
}
