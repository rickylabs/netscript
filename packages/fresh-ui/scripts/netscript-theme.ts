import theme from '../tokens/netscript.tokens.json' with { type: 'json' };
import roleRegistry from '../tokens/role-manifest.json' with { type: 'json' };
import contrast from '../tokens/netscript-contrast.json' with { type: 'json' };
import { defaultContrastCoverage } from '../src/tokens/adapters/default-token-quality.ts';
import { defaultTokenSources } from '../src/tokens/adapters/default-token-sources.ts';
import {
  declarations,
  isPackToken,
  isSharedRamp,
  selectTokens,
} from '../src/tokens/adapters/format-css.ts';
import { presetConfiguration } from '../src/tokens/adapters/format-data.ts';
import { buildTokenContexts } from '../src/tokens/adapters/token-contexts.ts';
import { validateDtcgSources } from '../src/tokens/adapters/dtcg-validation.ts';
import type { TokenRoleRegistry } from '../src/tokens/domain/check-token-names.ts';
import {
  CONTROL_CONTRAST_MINIMUM,
  TEXT_CONTRAST_MINIMUM,
  type TokenContrastCoverage,
  type TokenContrastPair,
} from '../src/tokens/domain/contrast-contract.ts';
import type { TokenSources } from '../src/tokens/domain/resolve-tokens.ts';
import {
  type DesignToken,
  TOKEN_SCHEMES,
  tokenAlias,
  type TokenDocument,
  type TokenPreset,
  type TokenScheme,
} from '../src/tokens/domain/token-contract.ts';
import type { BuiltToken, TokenContextOutput } from '../src/tokens/domain/token-output.ts';
import { tokenPreset } from '../src/tokens/domain/token-presets.ts';

const SOURCE = 'netscript.tokens.json';

/**
 * The theme of the documentation site. `TOKEN_PRESETS` lists the themes that an app can choose, so
 * this one is not in it. Its source names only the values that differ from Studio Utility.
 */
export const NETSCRIPT_THEME: TokenPreset = {
  ...tokenPreset('studio-utility'),
  id: 'netscript',
  language: 'netscript',
  flavor: undefined,
  sourceDensity: 'Comfortable',
  density: 'comfortable',
  style: 'style-netscript',
};

/** Studio Utility keeps a light and a dark input for some roles. Here the scheme selects the role. */
const SCHEME_INPUT = /(?:^|-)[ld](?:-|$)/;

/** The text of the source as a token document. */
const document = theme as unknown as TokenDocument;

/** Roles of this theme that the shared components do not know, with their types. */
export const NETSCRIPT_ROLES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries((document.context as TokenDocument).light as TokenDocument).flatMap(
    ([name, token]) =>
      Object.hasOwn(roleRegistry.roles, `--ns-${name}`)
        ? []
        : [[`--ns-${name}`, (token as DesignToken).$type]],
  ),
);

/** A new role needs one exported entry for each scheme; shared roles have theirs already. */
function exportedRoles(scheme: TokenScheme): TokenDocument {
  return {
    semantic: Object.fromEntries(
      Object.entries(NETSCRIPT_ROLES).map(([cssVar, type]) => {
        const name = cssVar.slice('--ns-'.length);
        return [
          name,
          tokenAlias(`context.${scheme}.${name}`, type, { cssVar, category: ['semantic', name] }),
        ];
      }),
    ),
  };
}

/** Put the source behind Studio Utility as one more context of the resolver. */
export function netscriptSources(): TokenSources {
  const base = defaultTokenSources();
  const { theme: themes, scheme: schemes } = base.resolver.modifiers;
  return {
    documents: { ...base.documents, [SOURCE]: document },
    resolver: {
      ...base.resolver,
      modifiers: {
        ...base.resolver.modifiers,
        theme: {
          ...themes,
          contexts: {
            ...themes.contexts,
            [NETSCRIPT_THEME.id]: [...themes.contexts['studio-utility'], { $ref: SOURCE }],
          },
        },
        scheme: {
          ...schemes,
          contexts: Object.fromEntries(
            TOKEN_SCHEMES.map((scheme) => [
              scheme,
              [...schemes.contexts[scheme], exportedRoles(scheme)],
            ]),
          ),
        },
      },
    },
  };
}

/** Light and dark, checked against the schemas, the alias rules and the registered names. */
export async function netscriptContexts(
  sources: TokenSources = netscriptSources(),
): Promise<readonly TokenContextOutput[]> {
  validateDtcgSources(sources);
  const registry: TokenRoleRegistry = {
    roles: { ...roleRegistry.roles as Record<string, string>, ...NETSCRIPT_ROLES },
  };
  const contexts = await buildTokenContexts(sources, [NETSCRIPT_THEME], registry);
  return contexts.filter((context) => context.requestedDensity === NETSCRIPT_THEME.density);
}

/** Every foreground of a table in `tokens/netscript-contrast.json`, on each of its surfaces. */
function contrastPairs(
  table: Readonly<Record<string, readonly string[]>>,
  minimum: TokenContrastPair['minimum'],
): TokenContrastPair[] {
  return Object.entries(table).flatMap(([foreground, surfaces]) =>
    surfaces.map((surface) => ({
      id: `netscript/${foreground}/${surface}/${minimum}`,
      foreground,
      background: [surface],
      minimum,
    }))
  );
}

/** The pairs that every theme has to pass, and the surfaces of this one. */
export function netscriptContrastCoverage(): TokenContrastCoverage {
  return {
    decorativeRoles: {},
    pairs: [
      ...defaultContrastCoverage().pairs.filter((pair) => !pair.presets),
      ...contrastPairs(contrast.text, TEXT_CONTRAST_MINIMUM),
      ...contrastPairs(contrast.control, CONTROL_CONTRAST_MINIMUM),
    ],
  };
}

/** One stylesheet: light on the root, then only the values that dark changes. */
export function formatNetscriptCss(contexts: readonly TokenContextOutput[]): string {
  const tokens = (scheme: TokenScheme): Readonly<Record<string, BuiltToken>> =>
    selectTokens(
      contexts.find((context) => context.scheme === scheme)!,
      (name, token) => !isPackToken(name) && !SCHEME_INPUT.test(name) && isSharedRamp(name, token),
    );
  const light = tokens('light');
  const dark = Object.fromEntries(
    Object.entries(tokens('dark')).filter(([name, token]) =>
      declarations({ [name]: token }) !== declarations({ [name]: light[name] })
    ),
  );
  const selector = `[data-theme='${NETSCRIPT_THEME.language}']`;
  return `/* Generated by scripts/build-netscript-theme.ts from tokens/${SOURCE}. */

:root,
${selector} {
  color-scheme: light;
${declarations(light)}
}

${selector}[data-scheme='dark'] {
  color-scheme: dark;
${declarations(dark)}
}
`;
}

/** The two files of the registry item, by path below `registry/theme/presets`. */
export function netscriptFiles(
  contexts: readonly TokenContextOutput[],
): Readonly<Record<string, string>> {
  return {
    'netscript.css': formatNetscriptCss(contexts),
    'netscript.json': JSON.stringify(presetConfiguration(contexts[0]), null, 2) + '\n',
  };
}
