/**
 * Host-owned installation record persisted by `plugin install`.
 *
 * The record lives under `netscriptInstall.installation` in the installed `scaffold.plugin.json`
 * copy. It binds an installation to the exact package source the host installed, so later commands
 * load that installation's modules through the same version-bound source instead of the project
 * import map.
 *
 * @module
 */

/** Identity and source of one installed plugin, assigned by the host at install time. */
export interface PluginInstallationRecord {
  /** Host-assigned installation id; the install `--name`. */
  readonly installationId: string;
  /** Host-assigned mount id; equal to `installationId` until multi-mount installs exist. */
  readonly mountId: string;
  /** Published package name, kept as provenance, such as `@acme/plugin-crons`. */
  readonly packageName: string;
  /** Exact installed package version. */
  readonly version: string;
  /**
   * Installed source: the exact `jsr:<packageName>@<version>` specifier, or the absolute,
   * symlink-resolved root of a local package.
   */
  readonly source: string;
}

/** An exact semantic version, optionally with prerelease and build metadata; never a range. */
const EXACT_VERSION =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Where an installation's modules come from. */
export type PluginInstallationSource =
  | { readonly kind: 'jsr'; readonly specifier: string }
  | { readonly kind: 'local'; readonly root: string };

/** Parse a persisted installation record, or explain why it is unusable. */
export function parsePluginInstallationRecord(
  value: unknown,
): { readonly ok: true; readonly record: PluginInstallationRecord } | {
  readonly ok: false;
  readonly issues: readonly string[];
} {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, issues: ['installation: expected an object'] };
  }
  const record = value as Readonly<Record<string, unknown>>;
  const issues: string[] = [];
  const text = (key: keyof PluginInstallationRecord): string => {
    const field = record[key];
    if (typeof field === 'string' && field.length > 0) return field;
    issues.push(`installation.${key}: expected a non-empty string`);
    return '';
  };
  const parsed: PluginInstallationRecord = {
    installationId: text('installationId'),
    mountId: text('mountId'),
    packageName: text('packageName'),
    version: text('version'),
    source: text('source'),
  };
  if (issues.length === 0 && !EXACT_VERSION.test(parsed.version)) {
    issues.push(
      `installation.version: expected an exact version such as 1.2.3, found ${parsed.version}`,
    );
  }
  if (issues.length === 0) {
    const source = installationSource(parsed);
    if ('issue' in source) issues.push(source.issue);
  }
  return issues.length === 0 ? { ok: true, record: parsed } : { ok: false, issues };
}

/** Classify a record's source; a JSR source must name exactly the recorded package and version. */
export function installationSource(
  record: PluginInstallationRecord,
): PluginInstallationSource | { readonly issue: string } {
  if (record.source.startsWith('jsr:')) {
    const expected = installedJsrSpecifier(record.packageName, record.version);
    return record.source === expected
      ? { kind: 'jsr', specifier: record.source }
      : { issue: `installation.source: expected ${expected}, found ${record.source}` };
  }
  return isAbsolutePath(record.source) ? { kind: 'local', root: record.source } : {
    issue: 'installation.source: expected a jsr: specifier or an absolute local package root',
  };
}

/** The exact, version-bound JSR specifier for an installed package. */
export function installedJsrSpecifier(packageName: string, version: string): string {
  return `jsr:${packageName}@${version}`;
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}
