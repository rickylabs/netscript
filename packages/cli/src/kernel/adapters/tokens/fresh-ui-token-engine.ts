import type {
  BrandThemeInput,
  BrandThemeResult,
  CheckTokensCssContrastOptions,
  CssTokenContrastReport,
  ManagedTokensMergeResult,
  RebuiltTokensPreserveResult,
} from '@netscript/fresh-ui/tokens';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';
import type {
  TokenEngineBuildOptions,
  TokenEngineDefaults,
  TokenEnginePort,
} from '../../ports/token-engine-port.ts';

/** Keep Style Dictionary and its source documents out of other command startup paths. */
export class FreshUiTokenEngine implements TokenEnginePort {
  /** Format only the engine's generated sheets, before restoring any app-owned CSS. */
  constructor(private readonly formatter?: Pick<GeneratedSourceFormatterPort, 'formatContent'>) {}

  async figmaSources(bundle: unknown): Promise<Readonly<Record<string, string>>> {
    const engine = await import('@netscript/fresh-ui/tokens');
    const snapshot = engine.importFigmaTokenBundle(bundle);
    const sources = engine.figmaTokenSources(snapshot);
    return Object.fromEntries(
      Object.entries({ 'tokens.resolver.json': sources.resolver, ...sources.documents }).map((
        [name, document],
      ) => [name, JSON.stringify(document, null, 2) + '\n']),
    );
  }

  async checkCssContrast(
    css: string,
    options?: CheckTokensCssContrastOptions,
  ): Promise<CssTokenContrastReport> {
    const engine = await import('@netscript/fresh-ui/tokens');
    return engine.checkTokensCssContrast(css, options);
  }

  async generateBrandTheme(input: BrandThemeInput): Promise<BrandThemeResult> {
    const engine = await import('@netscript/fresh-ui/tokens');
    return engine.generateBrandTheme(input);
  }

  async mergeManagedTokens(
    existingCss: string,
    upstreamCss: string,
  ): Promise<ManagedTokensMergeResult> {
    const engine = await import('@netscript/fresh-ui/tokens');
    return engine.mergeManagedTokensCss(existingCss, upstreamCss);
  }

  async preserveRebuiltTokens(
    existingCss: string,
    rebuiltCss: string,
  ): Promise<RebuiltTokensPreserveResult> {
    const engine = await import('@netscript/fresh-ui/tokens');
    return engine.preserveRebuiltTokensCss(existingCss, rebuiltCss);
  }

  async outputFiles(
    previews = false,
    options?: { readonly guestTokens?: boolean },
  ): Promise<readonly string[]> {
    const metadata = await import('@netscript/fresh-ui/token-config');
    return [
      ...metadata.APP_TOKEN_FILES,
      ...(options?.guestTokens === false ? [] : metadata.GUEST_TOKEN_FILES),
      ...(previews ? metadata.PREVIEW_TOKEN_FILES : []),
    ];
  }

  async defaults(): Promise<TokenEngineDefaults> {
    const engine = await import('@netscript/fresh-ui/tokens');
    const sources = engine.defaultTokenSources();
    const preset = sources.resolver.modifiers.theme.default;
    if (!preset) throw new Error('The token resolver must select a default theme');
    return {
      preset,
      presets: engine.TOKEN_PRESETS.map((entry) => entry.id),
      sources: Object.fromEntries(
        Object.entries({ 'tokens.resolver.json': sources.resolver, ...sources.documents })
          .map(([name, document]) => [name, JSON.stringify(document, null, 2) + '\n']),
      ),
    };
  }

  async build(options: TokenEngineBuildOptions) {
    const engine = await import('@netscript/fresh-ui/tokens');
    const documents = { ...options.sources };
    const resolver = documents['tokens.resolver.json'];
    delete documents['tokens.resolver.json'];
    const result = await engine.buildTokens({
      preset: options.preset,
      target: 'app',
      previews: options.previews,
      guestTokens: options.guestTokens ?? true,
      sources: options.sources
        ? {
          resolver: JSON.parse(resolver),
          documents: Object.fromEntries(
            Object.entries(documents).map(([name, value]) => [name, JSON.parse(value)]),
          ),
        }
        : undefined,
      override: options.override === undefined ? undefined : JSON.parse(options.override),
    });
    const files = { ...result.files };
    if (this.formatter) {
      for (const name of ['tokens.css', 'guest-tokens.css']) {
        if (files[name] !== undefined) {
          files[name] = await this.formatter.formatContent(name, files[name]);
        }
      }
    }
    return { preset: result.preset.id, files };
  }
}
