import { discoverVersionFiles } from '../deps/bump-version.ts';
import {
  scanNetscriptJsrSpecifiers,
  type SpecifierScanResult,
} from '../validation/check-netscript-jsr-specifiers.ts';
import {
  type HardcodedVersionScanResult,
  scanHardcodedPackageVersions,
} from '../validation/check-hardcoded-package-versions.ts';
import {
  DESCRIPTION_MAX_BYTES,
  extractTagline,
  taglineBytes,
} from '../validation/check-jsr-tagline-length.ts';
import { validateReadmeStandard } from '../validation/check-readme-standard.ts';
import { exists } from '../deps/workspace.ts';
import { join, normalize, relative } from 'jsr:@std/path@^1.0.0';
import { readRegistryVersions } from './canary.ts';
import {
  auditMarkdownPins,
  auditPublishSet,
  type MarkdownPreflightResult,
  type PublishSetAuditResult,
} from './preflight-release.ts';
import type { PublishableMember } from './publish-workspace.ts';
import { type ReleaseCommandRunner, runCommand } from './prepare-release.ts';
import {
  createNetscriptJsrSpecifierRegExp,
  parseNetscriptJsrSpecifier,
} from '../netscript-jsr-specifier.ts';

export type ReadinessStatus = 'PASS' | 'FAIL' | 'SKIP';

export interface ReadinessCheckEvidence {
  readonly id: string;
  readonly status: ReadinessStatus;
  readonly summary: string;
  readonly details: readonly string[];
  readonly durationMs: number;
}

export interface PublishReadinessReport {
  readonly gate: 'publish-readiness';
  readonly ok: boolean;
  readonly version: string;
  readonly checks: readonly ReadinessCheckEvidence[];
}

export interface VersionFinding {
  readonly path: string;
  readonly message: string;
}

export interface FirstPublishViolation {
  readonly packageName: string;
  readonly path: string;
  readonly rule: string;
  readonly message: string;
}

export interface ReferencePageViolation {
  readonly packageName: string;
  readonly path: string;
  readonly rule: 'docs-reference';
  readonly message: string;
}

export interface PublishReadinessDependencies {
  readonly auditPublishSet: (root: string) => Promise<PublishSetAuditResult>;
  readonly auditMarkdownPins: (root: string, version: string) => Promise<MarkdownPreflightResult>;
  readonly auditVersions: (root: string, version: string) => Promise<readonly VersionFinding[]>;
  readonly scanSpecifiers: (roots: readonly string[], root: string) => Promise<SpecifierScanResult>;
  readonly scanHardcodedVersions: (
    roots: readonly string[],
    root: string,
  ) => Promise<HardcodedVersionScanResult>;
  readonly auditReferencePages: (
    root: string,
    members: readonly PublishableMember[],
  ) => Promise<readonly ReferencePageViolation[]>;
  readonly readRegistryVersions: (packageName: string) => Promise<readonly string[] | null>;
  readonly auditFirstPublish: (
    root: string,
    members: readonly PublishableMember[],
  ) => Promise<readonly FirstPublishViolation[]>;
  readonly runProvisioningDryCheck: (root: string) => Promise<void>;
  readonly runCanonicalPreflight: (root: string) => Promise<void>;
}

const defaultDependencies: PublishReadinessDependencies = {
  auditPublishSet,
  auditMarkdownPins,
  auditVersions: auditLockstepAndResidue,
  scanSpecifiers: scanNetscriptJsrSpecifiers,
  scanHardcodedVersions: scanHardcodedPackageVersions,
  auditReferencePages,
  readRegistryVersions,
  auditFirstPublish: auditFirstPublishPackages,
  runProvisioningDryCheck,
  runCanonicalPreflight,
};

const IMPORT_ATTRIBUTE_SUNSET =
  'Import-attribute publication remains prohibited until denoland/deno#35546 is fixed, merged, released, and an authenticated canary text-import probe is green.';

/** Declared package-name exceptions to the scoped-name reference path convention. */
export const REFERENCE_PAGE_ALIASES: Readonly<Record<string, string>> = {
  '@netscript/plugin-sagas': 'sagas',
  '@netscript/plugin-streams': 'streams',
  '@netscript/plugin-triggers': 'triggers',
  '@netscript/plugin-workers': 'workers',
};

/** Collect every pre-publish check without hiding later independent evidence. */
export async function collectPublishReadiness(
  root: string,
  version: string,
  dependencies: PublishReadinessDependencies = defaultDependencies,
): Promise<PublishReadinessReport> {
  const checks: ReadinessCheckEvidence[] = [];
  let publishSet: PublishSetAuditResult | undefined;
  let newPackages: PublishableMember[] | undefined;

  await capture(checks, 'publish-set', async () => {
    publishSet = await dependencies.auditPublishSet(root);
    const deltas = [...publishSet.missing, ...publishSet.extra];
    if (deltas.length > 0) {
      throw new Error(
        [
          ...publishSet.missing.map((member) => `MISSING ${member.name} (${member.path})`),
          ...publishSet.extra.map((member) => `EXTRA ${member.name} (${member.path})`),
        ].join('; '),
      );
    }
    return {
      summary: `${publishSet.effective.length} effective members match workspace declarations`,
      details: publishSet.excluded.map((entry) => `EXCLUDED ${entry.path}: ${entry.reason}`),
    };
  });

  if (!publishSet) {
    checks.push(skip('docs-reference', 'publish-set evidence unavailable'));
  } else {
    await capture(checks, 'docs-reference', async () => {
      const violations = await dependencies.auditReferencePages(root, publishSet!.effective);
      if (violations.length > 0) {
        throw new Error(
          violations.map((violation) =>
            `${violation.packageName} ${violation.path} [${violation.rule}] ${violation.message}`
          ).join('; '),
        );
      }
      return {
        summary: `${publishSet!.effective.length} publishable package reference page(s) present`,
        details: publishSet!.effective.map((member) =>
          `${member.name} (${referencePagePath(member.name)})`
        ),
      };
    });
  }

  await capture(checks, 'markdown-pins', async () => {
    const result = await dependencies.auditMarkdownPins(root, version);
    if (result.violations.length > 0) {
      throw new Error(
        result.violations.map((finding) =>
          `${finding.path}:${finding.line} ${finding.packageName}@${finding.pinnedVersion}`
        ).join('; '),
      );
    }
    return { summary: 'no stale NetScript version pins', details: [] };
  });

  await capture(checks, 'lockstep-residue', async () => {
    const findings = await dependencies.auditVersions(root, version);
    if (findings.length > 0) {
      throw new Error(findings.map((finding) => `${finding.path}: ${finding.message}`).join('; '));
    }
    return { summary: `all release version surfaces are ${version}`, details: [] };
  });

  await capture(checks, 'versionless-specifiers', async () => {
    const roots = publishSet ? publishRoots(publishSet) : ['packages', 'plugins'];
    const result = await dependencies.scanSpecifiers(roots, root);
    // `lockstep-residue` reads the same JSON-only file set the bump rewrites, so a stale pin left
    // in TypeScript reaches users instead (#953). This check is where that is caught.
    const failures = [
      ...result.findings.map((finding) => `${finding.path}:${finding.line} ${finding.message}`),
      ...result.staleVersions.map((finding) =>
        `${finding.path}:${finding.line} ${finding.specifier} pins ${finding.pinned} instead of ${finding.current}`
      ),
      ...result.unknownExports.map((finding) =>
        `${finding.path}:${finding.line} ${finding.specifier} names unexported './${finding.subpath}'`
      ),
      ...result.ranges.map((finding) =>
        `${finding.path}:${finding.line} ${finding.specifier} uses a range pin instead of the exact workspace release version`
      ),
    ];
    if (failures.length > 0) throw new Error(failures.join('; '));
    return {
      summary:
        `${result.scannedFiles} framework source files carry only versioned, current NetScript JSR specifiers`,
      details: [
        ...result.allowances.map((entry) => `${entry.path}:${entry.line} ALLOW ${entry.reason}`),
      ],
    };
  });

  await capture(checks, 'hardcoded-package-versions', async () => {
    const roots = publishSet ? publishRoots(publishSet) : ['packages', 'plugins'];
    const result = await dependencies.scanHardcodedVersions(roots, root);
    if (result.findings.length > 0) {
      throw new Error(
        result.findings.map((finding) =>
          `${finding.path}:${finding.line} [${finding.rule}] ${finding.message}`
        ).join('; '),
      );
    }
    return {
      summary:
        `${result.scannedFiles} published source files carry no fixed NetScript package version literals`,
      details: [
        ...result.allowances.map((entry) => `${entry.path}:${entry.line} ALLOW ${entry.reason}`),
      ],
    };
  });

  if (!publishSet) {
    checks.push(skip('new-packages', 'publish-set evidence unavailable'));
  } else {
    await capture(checks, 'new-packages', async () => {
      const discovered: PublishableMember[] = [];
      for (const member of publishSet!.effective) {
        if ((await dependencies.readRegistryVersions(member.name)) === null) {
          discovered.push(member);
        }
      }
      newPackages = discovered;
      return {
        summary: `${newPackages.length} first-publish package(s) detected from JSR metadata`,
        details: newPackages.map((member) => `${member.name} (${member.path})`),
      };
    });
  }

  if (!newPackages) {
    checks.push(skip('first-publish', 'new-package evidence unavailable'));
    checks.push(skip('provisioning-dry-check', 'new-package evidence unavailable'));
  } else {
    await capture(checks, 'first-publish', async () => {
      const violations = await dependencies.auditFirstPublish(root, newPackages!);
      if (violations.length > 0) {
        throw new Error(
          violations.map((violation) =>
            `${violation.packageName} ${violation.path} [${violation.rule}] ${violation.message}`
          ).join('; '),
        );
      }
      return {
        summary: `${newPackages!.length} first-publish package(s) satisfy the production checklist`,
        details: newPackages!.map((member) => member.name),
      };
    });

    await capture(checks, 'provisioning-dry-check', async () => {
      if (newPackages!.length === 0) {
        return { summary: 'no new packages require provisioning', details: [] };
      }
      await dependencies.runProvisioningDryCheck(root);
      return {
        summary: 'JSR provisioning dry-check completed for the workspace',
        details: newPackages!.map((member) => member.name),
      };
    });
  }

  await capture(checks, 'import-attribute-preflight', async () => {
    try {
      await dependencies.runCanonicalPreflight(root);
    } catch (error) {
      throw new Error(`${message(error)} ${IMPORT_ATTRIBUTE_SUNSET}`);
    }
    return {
      summary: 'canonical release:preflight passed',
      details: [IMPORT_ATTRIBUTE_SUNSET],
    };
  });

  return {
    gate: 'publish-readiness',
    ok: checks.every((check) => check.status !== 'FAIL'),
    version,
    checks,
  };
}

/** Validate lockstep manifests and versioned internal JSR references. */
export async function auditLockstepAndResidue(
  root: string,
  version: string,
): Promise<readonly VersionFinding[]> {
  const findings: VersionFinding[] = [];
  for (const absolutePath of await discoverVersionFiles(root)) {
    const path = normalize(relative(root, absolutePath));
    if (isFixturePath(path)) continue;
    const source = await Deno.readTextFile(absolutePath);
    if (path.endsWith('deno.json') || path.endsWith('scaffold.plugin.json')) {
      const manifest: unknown = JSON.parse(source);
      if (
        isJsonObject(manifest) && typeof manifest.version === 'string' &&
        manifest.version !== version
      ) {
        findings.push({ path, message: `manifest version ${manifest.version} is not ${version}` });
      }
    }
    for (const match of source.matchAll(createNetscriptJsrSpecifierRegExp())) {
      const pinned = parseNetscriptJsrSpecifier(match[0])?.version;
      if (pinned !== undefined && /^\d/.test(pinned) && pinned !== version) {
        findings.push({ path, message: `${match[0]} retains ${pinned} instead of ${version}` });
      }
    }
  }
  return findings.sort((left, right) => left.path.localeCompare(right.path));
}

/** Apply first-publish-only README, tagline, manifest, and export checks. */
export async function auditFirstPublishPackages(
  root: string,
  members: readonly PublishableMember[],
): Promise<readonly FirstPublishViolation[]> {
  const violations: FirstPublishViolation[] = [];
  for (const member of members) {
    const readmePath = join(root, member.path, 'README.md');
    let readme: string | undefined;
    try {
      readme = await Deno.readTextFile(readmePath);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      violations.push(violation(member, 'README.md', 'readme-missing', 'README.md is required'));
    }
    if (readme !== undefined) {
      for (const finding of validateReadmeStandard(readme)) {
        violations.push(violation(member, 'README.md', `readme-${finding.rule}`, finding.message));
      }
      const tagline = extractTagline(readme);
      const bytes = taglineBytes(readme);
      if (!tagline) {
        violations.push(
          violation(member, 'README.md', 'tagline-missing', 'JSR tagline is required'),
        );
      } else if (bytes > DESCRIPTION_MAX_BYTES) {
        violations.push(
          violation(
            member,
            'README.md',
            'tagline-bytes',
            `JSR tagline is ${bytes} bytes; maximum is ${DESCRIPTION_MAX_BYTES}`,
          ),
        );
      }
    }

    const manifestPath = join(root, member.path, 'deno.json');
    const manifest: unknown = JSON.parse(await Deno.readTextFile(manifestPath));
    if (
      !isJsonObject(manifest) || typeof manifest.license !== 'string' || !manifest.license.trim()
    ) {
      violations.push(violation(member, 'deno.json', 'license', 'non-empty license is required'));
    }
    if (!isJsonObject(manifest) || !hasExports(manifest.exports)) {
      violations.push(violation(member, 'deno.json', 'exports', 'non-empty exports are required'));
    }
  }
  return violations;
}

/** Audit reference-page existence for every member in the coordinated publish set. */
export async function auditReferencePages(
  root: string,
  members: readonly PublishableMember[],
): Promise<readonly ReferencePageViolation[]> {
  const violations: ReferencePageViolation[] = [];
  for (const member of members) {
    const path = referencePagePath(member.name);
    if (!(await exists(join(root, path)))) {
      violations.push({
        packageName: member.name,
        path,
        rule: 'docs-reference',
        message: 'docs-site reference page is required',
      });
    }
  }
  return violations;
}

async function runProvisioningDryCheck(root: string): Promise<void> {
  await requireSuccessfulCommand(
    'provisioning dry-check',
    'deno',
    [
      'run',
      '--allow-net=api.jsr.io',
      '--allow-read',
      '.llm/tools/release/jsr-provision-packages.ts',
      '--dry-run',
      '--root',
      root,
    ],
    root,
  );
}

async function runCanonicalPreflight(root: string): Promise<void> {
  await requireSuccessfulCommand(
    'canonical release:preflight',
    'deno',
    ['task', 'release:preflight'],
    root,
  );
}

async function requireSuccessfulCommand(
  label: string,
  command: string,
  args: readonly string[],
  root: string,
  runner: ReleaseCommandRunner = runCommand,
): Promise<void> {
  const result = await runner(command, args, root);
  if (result.stdout.trim()) console.log(result.stdout.trim());
  if (result.stderr.trim()) console.error(result.stderr.trim());
  if (result.code !== 0) {
    throw new Error(
      `${label} failed with exit ${result.code}: ${result.stderr.trim() || result.stdout.trim()}`,
    );
  }
}

async function capture(
  checks: ReadinessCheckEvidence[],
  id: string,
  action: () => Promise<{ readonly summary: string; readonly details: readonly string[] }>,
): Promise<void> {
  const started = performance.now();
  try {
    const result = await action();
    checks.push({
      id,
      status: 'PASS',
      summary: result.summary,
      details: result.details,
      durationMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    checks.push({
      id,
      status: 'FAIL',
      summary: `${id} failed`,
      details: [message(error)],
      durationMs: Math.round(performance.now() - started),
    });
  }
}

function skip(id: string, reason: string): ReadinessCheckEvidence {
  return { id, status: 'SKIP', summary: reason, details: [], durationMs: 0 };
}

function violation(
  member: PublishableMember,
  path: string,
  rule: string,
  text: string,
): FirstPublishViolation {
  return {
    packageName: member.name,
    path: normalize(join(member.path, path)),
    rule,
    message: text,
  };
}

function hasExports(value: unknown): boolean {
  return typeof value === 'string'
    ? value.trim().length > 0
    : isJsonObject(value) && Object.keys(value).length > 0;
}

function isFixturePath(path: string): boolean {
  const normalized = `/${path.replaceAll('\\', '/')}`;
  return normalized.includes('/tests/') || normalized.includes('/test/') ||
    normalized.includes('/fixtures/') || normalized.includes('/__fixtures__/');
}

function packageSegment(packageName: string): string {
  const segment = packageName.split('/').at(-1);
  if (!segment) throw new Error(`Invalid scoped package name: ${packageName}`);
  return segment;
}

function referencePagePath(packageName: string): string {
  const segment = REFERENCE_PAGE_ALIASES[packageName] ?? packageSegment(packageName);
  return `docs/site/reference/${segment}/index.md`;
}

function publishRoots(result: PublishSetAuditResult): readonly string[] {
  return [
    ...new Set(
      [...result.intended, ...result.effective].map((member) => member.path.split('/')[0]),
    ),
  ].filter(Boolean).sort();
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readRootVersion(root: string): Promise<string> {
  const value: unknown = JSON.parse(await Deno.readTextFile(join(root, 'deno.json')));
  if (!isJsonObject(value) || typeof value.version !== 'string') {
    throw new Error('Root deno.json requires a string version.');
  }
  return value.version;
}

function parseArgs(argv: readonly string[]): { root: string; version?: string } {
  let root = Deno.cwd();
  let version: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--') continue;
    if (arg === '--root') root = argv[++index] ?? '';
    else if (arg === '--version') version = argv[++index];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!root) throw new Error('--root requires a value.');
  return { root, version };
}

async function main(): Promise<void> {
  const args = parseArgs(Deno.args);
  const report = await collectPublishReadiness(
    args.root,
    args.version ?? await readRootVersion(args.root),
  );
  for (const check of report.checks) console.log(JSON.stringify({ gate: report.gate, ...check }));
  console.log(JSON.stringify({ gate: report.gate, ok: report.ok, version: report.version }));
  if (!report.ok) Deno.exit(1);
}

if (import.meta.main) await main();
