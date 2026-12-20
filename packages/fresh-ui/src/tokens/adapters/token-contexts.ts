import StyleDictionary from 'npm:style-dictionary@5.7.1';
import { assertRegisteredTokenNames, type TokenRoleRegistry } from '../domain/check-token-names.ts';
import {
  assertSemanticAliases,
  assertTokenReferences,
  resolveTokenSources,
  type TokenSources,
} from '../domain/resolve-tokens.ts';
import {
  TOKEN_DENSITIES,
  TOKEN_SCHEMES,
  type TokenDocument,
  type TokenPreset,
} from '../domain/token-contract.ts';
import type { TokenContextOutput } from '../domain/token-output.ts';
import { formatTokenContext } from './format-context.ts';

/** Resolve every scheme and density of the presets, with one shared result for equal densities. */
export async function buildTokenContexts(
  sources: TokenSources,
  presets: readonly TokenPreset[],
  registry: TokenRoleRegistry,
  override?: TokenDocument,
): Promise<TokenContextOutput[]> {
  const contexts: TokenContextOutput[] = [];
  for (const preset of presets) {
    for (const scheme of TOKEN_SCHEMES) {
      let previous: { source: string; context: TokenContextOutput } | undefined;
      for (const density of TOKEN_DENSITIES) {
        const document = resolveTokenSources(
          sources,
          { theme: preset.id, scheme, density },
          override,
        );
        assertSemanticAliases({ semantic: document.semantic, context: document.context });
        assertTokenReferences(document);
        assertRegisteredTokenNames(document, registry);
        const signature = JSON.stringify(document);
        if (previous?.source === signature) {
          contexts.push({ ...previous.context, requestedDensity: density });
          continue;
        }
        const dictionary = new StyleDictionary({
          tokens: document,
          usesDtcg: true,
          log: { verbosity: 'silent', errors: { brokenReferences: 'throw' } },
          hooks: {
            formats: {
              'netscript/context': ({ dictionary }) =>
                formatTokenContext(dictionary, document, {
                  preset,
                  scheme,
                  requestedDensity: density,
                }),
            },
          },
          platforms: { resolved: { transforms: [], files: [{ format: 'netscript/context' }] } },
        });
        const [formatted] = await dictionary.formatPlatform('resolved');
        const context = formatted.output as TokenContextOutput;
        previous = { source: signature, context };
        contexts.push(context);
      }
    }
  }
  return contexts;
}
