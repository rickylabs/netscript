import type { CssTokenContrastReport } from '@netscript/fresh-ui/tokens';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import { readUiConfig } from '../ui/v2/config-lock.ts';
import { assertTokenApp, createTokenContainment, resolveRecordedAppPreset } from './token-files.ts';

/** Dependencies for checking WCAG AA foreground and focus-ring contrast in an app. */
export interface CheckAppTokensDependencies {
  readonly fs: FileSystemPort;
  readonly tokenEngine?: TokenEnginePort;
}

/** Input for checking contrast in a Fresh application's `assets/tokens.css`. */
export interface CheckAppTokensInput {
  readonly root: string;
  /** Optional app-relative path to a token stylesheet (defaults to `<assets>/tokens.css`). */
  readonly file?: string;
}

/** Result returned by checking an application's compiled token stylesheet. */
export interface CheckAppTokensResult {
  readonly target: string;
  readonly pass: boolean;
  readonly report: CssTokenContrastReport;
}

/** Format failing contrast pairs into an actionable multi-line diagnostic. */
export function formatTokenContrastFailures(
  target: string,
  report: CssTokenContrastReport,
): string {
  const lines = report.failures.map((failure) =>
    failure.reason
      ? `  - [${failure.scheme}] ${failure.pair}: ${failure.reason}`
      : `  - [${failure.scheme}] ${failure.pair}: ${
        failure.ratio.toFixed(2)
      }:1 < ${failure.minimum}:1 (${failure.foreground} on ${failure.background})`
  );
  return [
    `Token contrast check failed for ${target}: ${report.failures.length} of ${report.checks} pairs fell below WCAG AA thresholds (>= 4.5:1 text, >= 3:1 focus ring).`,
    ...lines,
  ].join('\n');
}

/**
 * Validate every `*-fg` foreground pairing (>= 4.5:1) and focus ring against both backgrounds
 * (>= 3:1) in a Fresh application's `assets/tokens.css`.
 *
 * All config and stylesheet reads are proven inside the app through the shared path-containment
 * resolver before reading.
 */
export async function checkAppTokens(
  input: CheckAppTokensInput,
  dependencies: CheckAppTokensDependencies,
): Promise<CheckAppTokensResult> {
  const { fs, tokenEngine } = dependencies;
  const project = await createTokenContainment(input.root, fs);
  await assertTokenApp(input.root, fs, project);

  let target = input.file;
  let assetsAlias: string | undefined;
  if (!target) {
    const config = await readUiConfig(input.root, fs);
    assetsAlias = config.aliases.assets;
    target = `${assetsAlias}/tokens.css`;
  }

  const contained = await project.resolve(target);
  if (!await fs.exists(contained.path)) {
    throw new Error(
      `Missing ${target}. Run \`netscript ui:init\` or \`netscript tokens build\` first.`,
    );
  }
  const preset = !input.file
    ? await resolveRecordedAppPreset(input.root, fs, project, assetsAlias)
    : undefined;
  const css = await fs.readFile(contained.path);
  const options = preset ? { preset } : undefined;
  const report = tokenEngine?.checkCssContrast
    ? await tokenEngine.checkCssContrast(css, options)
    : (await import('@netscript/fresh-ui/tokens')).checkTokensCssContrast(css, options);

  return {
    target,
    pass: report.failures.length === 0,
    report,
  };
}
