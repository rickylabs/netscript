import type {
  BrandThemeInput,
  BrandThemeResult,
  CheckTokensCssContrastOptions,
  CssTokenContrastReport,
  ManagedTokensMergeResult,
  RebuiltTokensPreserveResult,
} from '@netscript/fresh-ui/tokens';

/** Raw DTCG documents keep compiler implementation types outside the CLI port. */
export interface TokenEngineBuildOptions {
  readonly preset?: string;
  readonly sources?: Readonly<Record<string, string>>;
  readonly override?: string;
  readonly previews?: boolean;
  /** Emit standalone guest-iframe CSS and 76-key MCP Apps styles alongside core app tokens. */
  readonly guestTokens?: boolean;
}

/** Bundled inputs and the web output contract, loaded only for token commands. */
export interface TokenEngineDefaults {
  readonly preset: string;
  readonly presets: readonly string[];
  readonly sources: Readonly<Record<string, string>>;
}

/** Build tokens through the public Fresh UI tooling entrypoint. */
export interface TokenEnginePort {
  /** Convert validated Figma transport with the public shared importer, without filesystem IO. */
  figmaSources?(bundle: unknown): Promise<Readonly<Record<string, string>>>;
  /** Validate foreground/background and focus-ring contrast in compiled `assets/tokens.css`. */
  checkCssContrast?(
    css: string,
    options?: CheckTokensCssContrastOptions,
  ): Promise<CssTokenContrastReport>;
  /** Rewrite only the brand settings in `assets/tokens.css`, enforcing WCAG AA contrast. */
  generateBrandTheme?(input: BrandThemeInput): Promise<BrandThemeResult>;
  /** Merge an upstream managed token block into `assets/tokens.css`, preserving app overrides. */
  mergeManagedTokens?(
    existingCss: string,
    upstreamCss: string,
  ): Promise<ManagedTokensMergeResult>;
  /** Preserve brand blocks and app-owned sections outside managed markers during token rebuilds. */
  preserveRebuiltTokens?(
    existingCss: string,
    rebuiltCss: string,
  ): Promise<RebuiltTokensPreserveResult>;
  outputFiles(
    previews?: boolean,
    options?: { readonly guestTokens?: boolean },
  ): Promise<readonly string[]>;
  defaults(): Promise<TokenEngineDefaults>;
  build(options: TokenEngineBuildOptions): Promise<{
    readonly preset: string;
    readonly files: Readonly<Record<string, string>>;
  }>;
}
