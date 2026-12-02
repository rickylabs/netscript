/**
 * Deterministic LLM system-prompt snippet generator for A2UI v1.0 (`express` and `direct-json`).
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { ExpressCatalogError } from '../domain/errors.ts';
import { decompileToExpress } from './decompiler.ts';

/** Options controlling {@link generateA2uiPromptSnippet}. */
export interface A2uiPromptSnippetOptions {
  /** Target inference format (`'express'` default for token efficiency, or `'direct-json'`). */
  readonly format?: 'express' | 'direct-json';
  /** Optional A2UI message examples translated into the target format. */
  readonly examples?: readonly (readonly AgentToRendererMessage[])[];
}

/**
 * Generate a deterministic system-prompt instruction snippet describing active A2UI v1.0
 * catalogs, components, functions, and syntax rules for an LLM.
 */
export function generateA2uiPromptSnippet(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: A2uiPromptSnippetOptions = {},
): string {
  if (catalogs.length === 0) {
    throw new ExpressCatalogError(
      'At least one catalog is required for generateA2uiPromptSnippet.',
    );
  }
  const format = options.format ?? 'express';
  const sections: string[] = [];

  if (format === 'express') {
    sections.push(
      '## A2UI v1.0 Output Format (Express)',
      'Wrap UI declarations in `<a2ui>...</a2ui>` tags using double-quoted strings only (`"..."`).',
      'Assign the top-level root component to `root = ...` and bind data via `$` paths (`$/field` for root paths, `$field` for template-relative paths).',
      'Use `Event("name", { ... })` for actions, `?check` for checkable inputs, and `@index()` inside templates.',
    );
  } else {
    sections.push(
      '## A2UI v1.0 Output Format (Direct JSON)',
      'Wrap a JSON array of A2UI `"1.0"` `AgentToRendererMessage` objects inside `<a2ui>...</a2ui>` tags.',
    );
  }

  for (const cat of catalogs) {
    sections.push(`\n### Catalog: ${cat.title ?? cat.catalogId} (${cat.catalogId})`);
    if (cat.instructions) sections.push(cat.instructions);

    const compNames = Object.keys(cat.components ?? {}).sort();
    if (compNames.length > 0) {
      sections.push('Components:');
      for (const name of compNames) {
        const schema = cat.components![name]!;
        const props = Object.keys(schema.properties ?? {});
        const reqSet = new Set(schema.requiredProps ?? []);
        const sig = props.map((p) => (reqSet.has(p) ? p : `${p}?`)).join(', ');
        const desc = schema.description ? ` — ${schema.description}` : '';
        sections.push(`- ${name}(${sig})${desc}`);
      }
    }

    const fnNames = Object.keys(cat.functions ?? {}).sort();
    if (fnNames.length > 0) {
      sections.push('Functions:');
      for (const name of fnNames) {
        const fn = cat.functions![name]!;
        const args = (fn.argOrder ?? fn.requiredArgs ?? []).join(', ');
        sections.push(`- ${name}(${args}) -> ${fn.returnType}`);
      }
    }
  }

  if (options.examples && options.examples.length > 0) {
    sections.push('\n### Examples');
    for (const ex of options.examples) {
      const rendered = format === 'express'
        ? decompileToExpress(ex, catalogs)
        : JSON.stringify(ex, null, 2);
      sections.push(`<a2ui>\n${rendered}\n</a2ui>`);
    }
  }

  return sections.join('\n');
}
