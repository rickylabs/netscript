import { compare as compareSemver, parse as parseStdSemver } from 'jsr:@std/semver@^1.0.8';
import {
  auditPublishSet,
  INTENTIONAL_PUBLISH_EXCLUSIONS,
  type IntentionalPublishExclusion,
} from './preflight-release.ts';
import type { PublishableMember } from './publish-workspace.ts';
import {
  PREPARED_RELEASE_GENERATED_OUTPUTS,
  type ReleaseCommandRunner,
  runCommand,
} from './prepare-release.ts';
import {
  formatPreviewTag,
  parsePreviewStage,
  parsePreviewTagVersion,
  PREVIEW_TAG_PREFIX,
  type PreviewStage,
  validatePreviewStageVersion,
} from './preview-stage.ts';

const JSR_SCOPE = '@netscript/';
const SCOPED_IMPORT_PATTERN = /@netscript\/[a-z0-9-]+/g;

/**
 * Privileged workflow and release-helper paths that must match the reviewed
 * `main` revision (`trustedWorkflowRevision`) byte-for-byte before tagging or
 * publishing a preview from `next`.
 */
export const TRUSTED_PREVIEW_PATHS: readonly string[] = [
  '.github/workflows/release-preview-controller.yml',
  '.github/workflows/release-preview-publish.yml',
  '.llm/tools/release/preview-stage.ts',
  '.llm/tools/release/preview-manifest.ts',
  '.llm/tools/release/preview.ts',
  '.llm/tools/release/cut-preview.ts',
  '.llm/tools/release/verify-jsr-provenance.ts',
  '.llm/tools/release/archive-release-receipt.ts',
  '.llm/tools/release/check-jsr-publish-budget.ts',
  '.llm/tools/release/report-jsr-publish-outcome.ts',
  '.llm/tools/release/publish-workspace.ts',
  '.llm/tools/release/run-publish.ts',
  '.llm/tools/release/jsr-provision-packages.ts',
  '.llm/tools/release/preflight-release.ts',
  '.llm/tools/release/canary.ts',
  '.llm/tools/release/config/endpoints.ts',
  '.llm/tools/release/watch-canary-e2e.sh',
];

export interface PreviewMemberManifestEntry {
  readonly name: string;
  readonly path: string;
  readonly version: string;
  readonly stagedInputDigestSha256: string;
  readonly dependencies: readonly string[];
  readonly publishOrderIndex: number;
}

export interface PreviewTagManifest {
  readonly schemaVersion: 1;
  readonly identity: {
    readonly version: string;
    readonly stage: PreviewStage;
    readonly tag: string;
    readonly sourceCommitSha: string;
    readonly releaseCommitSha: string;
    readonly releaseTreeSha: string;
    readonly stableBaseSha?: string;
    readonly previousManifestSha256?: string;
  };
  readonly scope: {
    readonly includedPrs: readonly string[];
    readonly excludedFeatures: readonly string[];
    readonly reversions: readonly string[];
    readonly migrationNotes: readonly string[];
    readonly sourceTestEvidence: readonly string[];
  };
  readonly inputs: {
    readonly trustedWorkflowRevision: string;
    readonly denoVersion: string;
    readonly rootLockSha256?: string;
    readonly externalPreviewPins: Readonly<Record<string, string>>;
    readonly generatedAssetHashes: Readonly<Record<string, string>>;
  };
  readonly members: readonly PreviewMemberManifestEntry[];
  readonly exclusions: readonly IntentionalPublishExclusion[];
}

export interface PreviewTagVerificationResult {
  readonly tag: string;
  readonly version: string;
  readonly tagObjectSha: string;
  readonly dereferencedCommitSha: string;
  readonly parentCommitSha: string;
  readonly treeSha: string;
  readonly manifestSha256: string;
  readonly manifest: PreviewTagManifest;
}

export interface VerifyPreviewTagOptions {
  /** When provided (e.g. `$GITHUB_SHA`), require `refs/tags/<tag>^{commit}` to equal this SHA. */
  readonly expectedCommitSha?: string;
  /**
   * When true, assert that every path in `trustedPaths` has an identical git object
   * in commit R and in `manifest.inputs.trustedWorkflowRevision`, and that
   * `trustedWorkflowRevision` is reachable from `origin/main` or `main` if present.
   */
  readonly verifyTrustedWorkflow?: boolean;
  readonly trustedPaths?: readonly string[];
}

/**
 * Compute deterministic topological publish order across all publishable workspace
 * members from actual `deno.json` imports and source imports (dependencies first —
 * e.g. `@netscript/mcp` strictly before `@netscript/cli`). Fails closed on cycles.
 */
export async function computeTopologicalPublishOrder(
  root: string,
  members?: readonly PublishableMember[],
): Promise<
  readonly { readonly member: PublishableMember; readonly dependencies: readonly string[] }[]
> {
  const resolvedMembers = members ?? (await auditPublishSet(root)).effective;
  if (resolvedMembers.length === 0) {
    throw new Error('Cannot compute topological publish order for an empty publish set.');
  }

  const memberByName = new Map(resolvedMembers.map((m) => [m.name, m]));
  const depsByName = new Map<string, string[]>();

  for (const member of resolvedMembers) {
    const deps = await collectWorkspaceMemberDependencies(root, member, memberByName);
    depsByName.set(member.name, deps);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const member of resolvedMembers) {
    inDegree.set(member.name, 0);
    dependents.set(member.name, []);
  }
  for (const [name, deps] of depsByName.entries()) {
    inDegree.set(name, deps.length);
    for (const dep of deps) {
      dependents.get(dep)!.push(name);
    }
  }

  const ready = [...inDegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([name]) => name)
    .sort();
  const ordered: {
    readonly member: PublishableMember;
    readonly dependencies: readonly string[];
  }[] = [];

  while (ready.length > 0) {
    const current = ready.shift()!;
    ordered.push({
      member: memberByName.get(current)!,
      dependencies: depsByName.get(current)!,
    });
    for (const next of (dependents.get(current) ?? []).sort()) {
      const nextDegree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDegree);
      if (nextDegree === 0) {
        ready.push(next);
        ready.sort();
      }
    }
  }

  if (ordered.length !== resolvedMembers.length) {
    const remaining = [...inDegree.entries()]
      .filter(([, degree]) => degree > 0)
      .map(([name]) => name)
      .sort();
    throw new Error(
      `Circular @netscript/* publish dependency cycle detected: ${remaining.join(', ')}`,
    );
  }

  return ordered;
}

/** Build the immutable JSON manifest stored in the annotated `preview-<version>` tag message. */
export async function buildPreviewTagManifest(options: {
  readonly root: string;
  readonly version: string;
  readonly stage: PreviewStage;
  readonly sourceCommitSha: string;
  readonly releaseCommitSha: string;
  readonly releaseTreeSha: string;
  readonly trustedWorkflowRevision: string;
  readonly denoVersion: string;
  readonly stableBaseSha?: string;
  readonly previousManifestSha256?: string;
  readonly includedPrs?: readonly string[];
  readonly excludedFeatures?: readonly string[];
  readonly reversions?: readonly string[];
  readonly migrationNotes?: readonly string[];
  readonly sourceTestEvidence?: readonly string[];
  readonly externalPreviewPins?: Readonly<Record<string, string>>;
}): Promise<
  {
    readonly manifest: PreviewTagManifest;
    readonly manifestJson: string;
    readonly manifestSha256: string;
  }
> {
  validatePreviewStageVersion(options.stage, options.version);
  const tag = formatPreviewTag(options.version);
  assertFullSha(options.sourceCommitSha, 'sourceCommitSha');
  assertFullSha(options.releaseCommitSha, 'releaseCommitSha');
  assertFullSha(options.releaseTreeSha, 'releaseTreeSha');
  assertFullSha(options.trustedWorkflowRevision, 'trustedWorkflowRevision');
  if (options.stableBaseSha !== undefined) {
    assertFullSha(options.stableBaseSha, 'stableBaseSha');
  }
  if (
    options.previousManifestSha256 !== undefined &&
    !/^[0-9a-f]{64}$/i.test(options.previousManifestSha256)
  ) {
    throw new Error(
      `previousManifestSha256 must be a 64-char hex SHA-256 digest: ${options.previousManifestSha256}`,
    );
  }

  const audit = await auditPublishSet(options.root, INTENTIONAL_PUBLISH_EXCLUSIONS);
  if (audit.missing.length > 0 || audit.extra.length > 0) {
    throw new Error(
      `Publish set audit failed before preview manifest generation: missing=${audit.missing.length} extra=${audit.extra.length}`,
    );
  }
  const ordered = await computeTopologicalPublishOrder(options.root, audit.effective);
  const memberEntries: PreviewMemberManifestEntry[] = [];
  for (let index = 0; index < ordered.length; index++) {
    const { member, dependencies } = ordered[index];
    const stagedInputDigestSha256 = await computeMemberStagedInputDigest(options.root, member.path);
    memberEntries.push({
      name: member.name,
      path: member.path,
      version: options.version,
      stagedInputDigestSha256,
      dependencies,
      publishOrderIndex: index,
    });
  }

  let rootLockSha256: string | undefined;
  try {
    const lockBytes = await Deno.readFile(`${options.root}/deno.lock`);
    rootLockSha256 = await sha256HexBytes(lockBytes);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  const generatedAssetHashes: Record<string, string> = {};
  for (const relPath of [...PREPARED_RELEASE_GENERATED_OUTPUTS].sort()) {
    try {
      const bytes = await Deno.readFile(`${options.root}/${relPath}`);
      generatedAssetHashes[relPath] = await sha256HexBytes(bytes);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }

  const manifest: PreviewTagManifest = {
    schemaVersion: 1,
    identity: {
      version: options.version,
      stage: options.stage,
      tag,
      sourceCommitSha: options.sourceCommitSha,
      releaseCommitSha: options.releaseCommitSha,
      releaseTreeSha: options.releaseTreeSha,
      ...(options.stableBaseSha ? { stableBaseSha: options.stableBaseSha } : {}),
      ...(options.previousManifestSha256
        ? { previousManifestSha256: options.previousManifestSha256 }
        : {}),
    },
    scope: {
      includedPrs: options.includedPrs ?? [],
      excludedFeatures: options.excludedFeatures ?? [],
      reversions: options.reversions ?? [],
      migrationNotes: options.migrationNotes ?? [],
      sourceTestEvidence: options.sourceTestEvidence ?? [],
    },
    inputs: {
      trustedWorkflowRevision: options.trustedWorkflowRevision,
      denoVersion: options.denoVersion,
      ...(rootLockSha256 ? { rootLockSha256 } : {}),
      externalPreviewPins: options.externalPreviewPins ?? {},
      generatedAssetHashes,
    },
    members: memberEntries,
    exclusions: audit.excluded,
  };

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestSha256 = await sha256HexBytes(new TextEncoder().encode(manifestJson));
  return { manifest, manifestJson, manifestSha256 };
}

/**
 * Verify that privileged preview workflows and release helpers in `candidateCommitSha`
 * match the reviewed `main` commit `trustedWorkflowRevision` byte-for-byte.
 */
export async function verifyTrustedWorkflowParity(
  root: string,
  candidateCommitSha: string,
  trustedWorkflowRevision: string,
  runner: ReleaseCommandRunner = runCommand,
  trustedPaths: readonly string[] = TRUSTED_PREVIEW_PATHS,
): Promise<void> {
  assertFullSha(candidateCommitSha, 'candidateCommitSha');
  assertFullSha(trustedWorkflowRevision, 'trustedWorkflowRevision');

  const trustedType = (
    await mustStdout(root, ['cat-file', '-t', trustedWorkflowRevision], runner)
  ).trim();
  if (trustedType !== 'commit') {
    throw new Error(
      `trustedWorkflowRevision ${trustedWorkflowRevision} is not a commit (got ${trustedType}).`,
    );
  }

  for (const mainRef of ['refs/remotes/origin/main', 'refs/heads/main']) {
    const refCheck = await runner('git', ['rev-parse', '--verify', '--quiet', mainRef], root);
    if (refCheck.code === 0) {
      const mainTip = refCheck.stdout.trim();
      const ancestor = await runner(
        'git',
        ['merge-base', '--is-ancestor', trustedWorkflowRevision, mainTip],
        root,
      );
      if (ancestor.code !== 0) {
        throw new Error(
          `trustedWorkflowRevision ${trustedWorkflowRevision} is not reachable from ${mainRef} (${mainTip}).`,
        );
      }
      break;
    }
  }

  for (const relPath of trustedPaths) {
    const expectedRes = await runner(
      'git',
      ['rev-parse', '--verify', '--quiet', `${trustedWorkflowRevision}:${relPath}`],
      root,
    );
    if (expectedRes.code !== 0) {
      throw new Error(
        `Trusted path '${relPath}' is missing from trustedWorkflowRevision ${trustedWorkflowRevision}.`,
      );
    }
    const candidateRes = await runner(
      'git',
      ['rev-parse', '--verify', '--quiet', `${candidateCommitSha}:${relPath}`],
      root,
    );
    if (candidateRes.code !== 0) {
      throw new Error(
        `Trusted path '${relPath}' is missing from candidate commit ${candidateCommitSha}. Sync main -> next before cutting a preview.`,
      );
    }
    const expectedObj = expectedRes.stdout.trim();
    const candidateObj = candidateRes.stdout.trim();
    if (expectedObj !== candidateObj) {
      throw new Error(
        `Trusted path '${relPath}' drifted between candidate ${candidateCommitSha} (${candidateObj}) and reviewed main ${trustedWorkflowRevision} (${expectedObj}). Sync main -> next before cutting or publishing.`,
      );
    }
  }
}

/**
 * Find the latest prior annotated `preview-*` tag whose SemVer is strictly less
 * than `currentVersion` and return its canonical manifest SHA-256 for chain linking.
 */
export async function findLatestPriorPreviewManifest(
  root: string,
  currentVersion: string,
  runner: ReleaseCommandRunner = runCommand,
): Promise<
  { readonly tag: string; readonly version: string; readonly manifestSha256: string } | null
> {
  const currentParsed = parseStdSemver(currentVersion);
  const tagListRes = await runner('git', ['tag', '--list', `${PREVIEW_TAG_PREFIX}*`], root);
  if (tagListRes.code !== 0) {
    throw new Error(`git tag --list failed with exit ${tagListRes.code}.`);
  }

  const candidates: Array<{ readonly tag: string; readonly version: string }> = [];
  for (
    const rawTag of tagListRes.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  ) {
    let version: string;
    try {
      version = parsePreviewTagVersion(rawTag);
    } catch {
      continue;
    }
    if (compareSemver(parseStdSemver(version), currentParsed) < 0) {
      candidates.push({ tag: rawTag, version });
    }
  }

  candidates.sort((a, b) => compareSemver(parseStdSemver(b.version), parseStdSemver(a.version)));

  for (const candidate of candidates) {
    const fullRef = `refs/tags/${candidate.tag}`;
    const typeRes = await runner('git', ['cat-file', '-t', fullRef], root);
    if (typeRes.code !== 0 || typeRes.stdout.trim() !== 'tag') continue;
    const msgRes = await runner('git', ['for-each-ref', '--format=%(contents)', fullRef], root);
    if (msgRes.code !== 0) continue;
    try {
      validateManifestShape(JSON.parse(msgRes.stdout));
    } catch {
      continue;
    }
    const canonical = `${msgRes.stdout.trimEnd()}\n`;
    const manifestSha256 = await sha256HexBytes(new TextEncoder().encode(canonical));
    return { tag: candidate.tag, version: candidate.version, manifestSha256 };
  }

  return null;
}

/**
 * Verify an annotated `preview-<version>` tag fail-closed before approval/upload:
 * - Tag matches `preview-*` (never `v*`) and carries valid semver prerelease matching `stage`.
 * - Resolves `refs/tags/<tag>^{commit}` to commit R (not raw tag object SHA).
 * - Confirms R has sole parent S (`manifest.identity.sourceCommitSha`), tree matches
 *   `manifest.identity.releaseTreeSha`, and R is detached off both `main` and `next`.
 * - Extracts R's actual git tree (independent of `HEAD` or working tree state) and
 *   re-verifies the full publish set, topological publish order (MCP before CLI),
 *   dependencies, member versions, and every member's `stagedInputDigestSha256`.
 * - Verifies `previousManifestSha256` resolves to an existing strictly-older annotated
 *   `preview-*` tag manifest when declared.
 * - Optionally verifies trusted workflow/helper parity against `trustedWorkflowRevision`.
 */
export async function verifyPreviewTagIdentity(
  root: string,
  tagRef: string,
  runner: ReleaseCommandRunner = runCommand,
  options: VerifyPreviewTagOptions = {},
): Promise<PreviewTagVerificationResult> {
  const version = parsePreviewTagVersion(tagRef);
  const tag = formatPreviewTag(version);
  const fullRef = `refs/tags/${tag}`;

  const objectType = (await mustStdout(root, ['cat-file', '-t', fullRef], runner)).trim();
  if (objectType !== 'tag') {
    throw new Error(
      `Preview tag ${tag} must be an annotated tag carrying the JSON manifest, got git object type '${objectType}'.`,
    );
  }

  const tagObjectSha = (await mustStdout(root, ['rev-parse', fullRef], runner)).trim();
  const dereferencedCommitSha = (
    await mustStdout(root, ['rev-parse', `${fullRef}^{commit}`], runner)
  ).trim();
  if (
    options.expectedCommitSha &&
    dereferencedCommitSha.toLowerCase() !== options.expectedCommitSha.toLowerCase()
  ) {
    throw new Error(
      `Tag ${tag} dereferenced commit ${dereferencedCommitSha} does not match expected commit ${options.expectedCommitSha}.`,
    );
  }

  const treeSha = (await mustStdout(root, ['rev-parse', `${fullRef}^{tree}`], runner)).trim();
  const parentsRaw = (
    await mustStdout(root, ['show', '-s', '--format=%P', dereferencedCommitSha], runner)
  ).trim();
  const parents = parentsRaw ? parentsRaw.split(/\s+/) : [];
  if (parents.length !== 1) {
    throw new Error(
      `Detached preview release commit ${dereferencedCommitSha} must have exactly one parent S, found ${parents.length}.`,
    );
  }
  const parentCommitSha = parents[0];

  const message = await mustStdout(
    root,
    ['for-each-ref', '--format=%(contents)', fullRef],
    runner,
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch (error) {
    throw new Error(
      `Annotated tag ${tag} message is not valid JSON manifest: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const manifest = validateManifestShape(parsed);
  if (manifest.identity.version !== version) {
    throw new Error(
      `Tag ${tag} version mismatch: derived '${version}', manifest says '${manifest.identity.version}'.`,
    );
  }
  if (manifest.identity.tag !== tag) {
    throw new Error(
      `Tag ${tag} identity mismatch: manifest declares '${manifest.identity.tag}'.`,
    );
  }
  if (manifest.identity.releaseCommitSha.toLowerCase() !== dereferencedCommitSha.toLowerCase()) {
    throw new Error(
      `Tag ${tag} commit mismatch: ^{commit} is ${dereferencedCommitSha}, manifest declares R=${manifest.identity.releaseCommitSha}.`,
    );
  }
  if (manifest.identity.sourceCommitSha.toLowerCase() !== parentCommitSha.toLowerCase()) {
    throw new Error(
      `Tag ${tag} parent mismatch: R's sole parent is ${parentCommitSha}, manifest declares S=${manifest.identity.sourceCommitSha}.`,
    );
  }
  if (manifest.identity.releaseTreeSha.toLowerCase() !== treeSha.toLowerCase()) {
    throw new Error(
      `Tag ${tag} tree mismatch: ^{tree} is ${treeSha}, manifest declares ${manifest.identity.releaseTreeSha}.`,
    );
  }

  // Confirm R is detached (off both main and next branches when those refs exist).
  for (
    const branchRef of [
      'refs/heads/main',
      'refs/heads/next',
      'refs/remotes/origin/main',
      'refs/remotes/origin/next',
    ]
  ) {
    const branchCheck = await runner('git', ['rev-parse', '--verify', '--quiet', branchRef], root);
    if (branchCheck.code === 0) {
      const branchTip = branchCheck.stdout.trim();
      const isAncestor = await runner(
        'git',
        ['merge-base', '--is-ancestor', dereferencedCommitSha, branchTip],
        root,
      );
      if (isAncestor.code === 0) {
        throw new Error(
          `Preview release commit R (${dereferencedCommitSha}) must be detached off ${branchRef}, not reachable from ${branchTip}.`,
        );
      }
    }
  }

  // Verify previousManifestSha256 chain against strictly older annotated preview-* tags.
  if (manifest.identity.previousManifestSha256 !== undefined) {
    await verifyPreviousManifestChain(
      root,
      version,
      manifest.identity.previousManifestSha256,
      runner,
    );
  }

  // Extract R's committed git tree (independent of HEAD/working tree) and re-verify
  // full publish set, topological publish order, dependencies, and stagedInputDigestSha256.
  await verifyManifestAgainstCommitTree(root, tag, dereferencedCommitSha, manifest, runner);

  if (options.verifyTrustedWorkflow) {
    await verifyTrustedWorkflowParity(
      root,
      dereferencedCommitSha,
      manifest.inputs.trustedWorkflowRevision,
      runner,
      options.trustedPaths,
    );
  }

  const canonicalMessage = `${message.trimEnd()}\n`;
  const manifestSha256 = await sha256HexBytes(new TextEncoder().encode(canonicalMessage));
  return {
    tag,
    version,
    tagObjectSha,
    dereferencedCommitSha,
    parentCommitSha,
    treeSha,
    manifestSha256,
    manifest,
  };
}

async function verifyPreviousManifestChain(
  root: string,
  currentVersion: string,
  expectedPreviousSha: string,
  runner: ReleaseCommandRunner,
): Promise<void> {
  const currentParsed = parseStdSemver(currentVersion);
  const tagListRes = await runner('git', ['tag', '--list', `${PREVIEW_TAG_PREFIX}*`], root);
  if (tagListRes.code !== 0) {
    throw new Error(`git tag --list failed with exit ${tagListRes.code}.`);
  }

  const expectedLower = expectedPreviousSha.toLowerCase();
  for (
    const rawTag of tagListRes.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  ) {
    let priorVersion: string;
    try {
      priorVersion = parsePreviewTagVersion(rawTag);
    } catch {
      continue;
    }
    if (compareSemver(parseStdSemver(priorVersion), currentParsed) >= 0) continue;

    const fullRef = `refs/tags/${rawTag}`;
    const typeRes = await runner('git', ['cat-file', '-t', fullRef], root);
    if (typeRes.code !== 0 || typeRes.stdout.trim() !== 'tag') continue;

    const msgRes = await runner('git', ['for-each-ref', '--format=%(contents)', fullRef], root);
    if (msgRes.code !== 0) continue;

    const canonical = `${msgRes.stdout.trimEnd()}\n`;
    const digest = await sha256HexBytes(new TextEncoder().encode(canonical));
    if (digest.toLowerCase() === expectedLower) {
      return;
    }
  }

  throw new Error(
    `previousManifestSha256 ${expectedPreviousSha} does not match any strictly older annotated preview-* tag manifest in repository.`,
  );
}

async function verifyManifestAgainstCommitTree(
  root: string,
  tag: string,
  commitSha: string,
  manifest: PreviewTagManifest,
  runner: ReleaseCommandRunner,
): Promise<void> {
  const extractedDir = await extractCommitTreeToTemp(root, commitSha, runner);
  try {
    const audit = await auditPublishSet(extractedDir, INTENTIONAL_PUBLISH_EXCLUSIONS);
    if (audit.missing.length > 0 || audit.extra.length > 0) {
      throw new Error(
        `Tag ${tag} commit tree ${commitSha} failed publish set audit: missing=${audit.missing.length} extra=${audit.extra.length}.`,
      );
    }
    const recomputed = await computeTopologicalPublishOrder(extractedDir, audit.effective);
    const expectedOrder = recomputed.map((e) => e.member.name);
    const declaredOrder = manifest.members.map((m) => m.name);
    if (JSON.stringify(declaredOrder) !== JSON.stringify(expectedOrder)) {
      throw new Error(
        `Tag ${tag} member order mismatch against commit ${commitSha}: manifest declares [${
          declaredOrder.join(', ')
        }], commit tree topological order is [${expectedOrder.join(', ')}].`,
      );
    }

    for (let index = 0; index < recomputed.length; index++) {
      const expected = recomputed[index];
      const declared = manifest.members[index];
      if (declared.path !== expected.member.path) {
        throw new Error(
          `Tag ${tag} member ${declared.name} path mismatch: manifest says '${declared.path}', commit tree has '${expected.member.path}'.`,
        );
      }
      if (declared.version !== manifest.identity.version) {
        throw new Error(
          `Tag ${tag} member ${declared.name} version mismatch: manifest says '${declared.version}', expected '${manifest.identity.version}'.`,
        );
      }
      if (declared.publishOrderIndex !== index) {
        throw new Error(
          `Tag ${tag} member ${declared.name} publishOrderIndex mismatch: got ${declared.publishOrderIndex}, expected ${index}.`,
        );
      }
      if (JSON.stringify(declared.dependencies) !== JSON.stringify(expected.dependencies)) {
        throw new Error(
          `Tag ${tag} member ${declared.name} dependency edge mismatch: manifest declares [${
            declared.dependencies.join(', ')
          }], commit tree has [${expected.dependencies.join(', ')}].`,
        );
      }
      const actualDigest = await computeMemberStagedInputDigest(extractedDir, expected.member.path);
      if (declared.stagedInputDigestSha256.toLowerCase() !== actualDigest.toLowerCase()) {
        throw new Error(
          `Tag ${tag} member ${declared.name} stagedInputDigestSha256 mismatch: manifest declares ${declared.stagedInputDigestSha256}, commit ${commitSha} tree computes ${actualDigest}.`,
        );
      }
    }
  } finally {
    await Deno.remove(extractedDir, { recursive: true });
  }
}

async function extractCommitTreeToTemp(
  root: string,
  commitSha: string,
  runner: ReleaseCommandRunner,
): Promise<string> {
  const topEntriesRaw = await mustStdout(root, ['ls-tree', '--name-only', commitSha], runner);
  const topEntries = new Set(
    topEntriesRaw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
  );
  if (!topEntries.has('deno.json')) {
    throw new Error(`Commit ${commitSha} is missing root deno.json.`);
  }

  const rootDenoRaw = await mustStdout(root, ['show', `${commitSha}:deno.json`], runner);
  const rootDeno = JSON.parse(rootDenoRaw) as { workspace?: unknown };
  const selectedPaths = new Set<string>(['deno.json']);
  if (Array.isArray(rootDeno.workspace)) {
    for (const entry of rootDeno.workspace) {
      if (typeof entry !== 'string') continue;
      const topDir = entry.replace(/^\.\//, '').split('/')[0];
      if (topDir && topEntries.has(topDir)) {
        selectedPaths.add(topDir);
      }
    }
  }
  for (const fallback of ['packages', 'plugins']) {
    if (topEntries.has(fallback)) selectedPaths.add(fallback);
  }

  const tmpDir = await Deno.makeTempDir({ prefix: 'netscript-preview-verify-tree-' });
  try {
    const archiveProc = new Deno.Command('git', {
      args: ['archive', commitSha, '--', ...[...selectedPaths].sort()],
      cwd: root,
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();
    const tarProc = new Deno.Command('tar', {
      args: ['-x', '-C', tmpDir],
      cwd: root,
      stdin: 'piped',
      stderr: 'piped',
    }).spawn();

    await archiveProc.stdout.pipeTo(tarProc.stdin);
    const [archiveOutput, tarOutput] = await Promise.all([
      archiveProc.output(),
      tarProc.output(),
    ]);
    if (!archiveOutput.success) {
      throw new Error(
        `git archive ${commitSha} failed: ${new TextDecoder().decode(archiveOutput.stderr).trim()}`,
      );
    }
    if (!tarOutput.success) {
      throw new Error(
        `tar extract for ${commitSha} failed: ${new TextDecoder().decode(tarOutput.stderr).trim()}`,
      );
    }
    for (const parentDir of ['packages', 'plugins']) {
      await Deno.mkdir(`${tmpDir}/${parentDir}`, { recursive: true });
    }
    return tmpDir;
  } catch (error) {
    await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
    throw error;
  }
}

async function collectWorkspaceMemberDependencies(
  root: string,
  member: PublishableMember,
  memberByName: ReadonlyMap<string, PublishableMember>,
): Promise<string[]> {
  const deps = new Set<string>();
  const configPath = `${root}/${member.path}/deno.json`;
  const raw = await Deno.readTextFile(configPath);
  const config = JSON.parse(raw) as { imports?: Record<string, string> };
  if (config.imports) {
    for (const [key, value] of Object.entries(config.imports)) {
      addScopedDepsFromText(key, member.name, memberByName, deps);
      addScopedDepsFromText(value, member.name, memberByName, deps);
    }
  }
  await scanMemberSourceForDeps(`${root}/${member.path}`, member.name, memberByName, deps);
  return [...deps].sort();
}

function stripCommentsAndTemplateStrings(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '""')
    .replace(/^\s*\/\/.*$/gm, '');
}

async function scanMemberSourceForDeps(
  dir: string,
  selfName: string,
  memberByName: ReadonlyMap<string, PublishableMember>,
  deps: Set<string>,
): Promise<void> {
  for await (const entry of Deno.readDir(dir)) {
    if (
      entry.name === 'tests' ||
      entry.name === 'e2e' ||
      entry.name === 'fixtures' ||
      entry.name === 'registry' ||
      entry.name === 'assets' ||
      entry.name === 'resources' ||
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name.startsWith('.')
    ) {
      continue;
    }
    const fullPath = `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      await scanMemberSourceForDeps(fullPath, selfName, memberByName, deps);
      continue;
    }
    if (
      !entry.isFile ||
      (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) ||
      entry.name.endsWith('_test.ts') ||
      entry.name.endsWith('_test.tsx') ||
      entry.name.endsWith('.test.ts') ||
      entry.name.endsWith('.test.tsx') ||
      entry.name.endsWith('_browser.ts') ||
      entry.name.endsWith('_browser.tsx') ||
      entry.name.endsWith('.stub.ts') ||
      entry.name.endsWith('.generated.ts')
    ) {
      continue;
    }
    const clean = stripCommentsAndTemplateStrings(await Deno.readTextFile(fullPath));
    for (
      const match of clean.matchAll(
        /^\s*(?:import|export)\s+(?:type\s+)?(?:[^;]*?\s+from\s+)?['"](@netscript\/[a-z0-9-]+)(?:\/[^'"]*)?['"]/gm,
      )
    ) {
      const target = match[1];
      if (target !== selfName && memberByName.has(target)) {
        deps.add(target);
      }
    }
  }
}

function addScopedDepsFromText(
  text: string,
  selfName: string,
  memberByName: ReadonlyMap<string, PublishableMember>,
  deps: Set<string>,
): void {
  for (const match of text.matchAll(SCOPED_IMPORT_PATTERN)) {
    const candidate = match[0];
    if (candidate.startsWith(JSR_SCOPE) && candidate !== selfName && memberByName.has(candidate)) {
      deps.add(candidate);
    }
  }
}

async function mustStdout(
  root: string,
  args: readonly string[],
  runner: ReleaseCommandRunner,
): Promise<string> {
  const result = await runner('git', args, root);
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (exit ${result.code}): ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function validateManifestShape(value: unknown): PreviewTagManifest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Preview tag manifest must be a JSON object.');
  }
  const obj = value as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error(`Unsupported preview tag manifest schemaVersion: ${String(obj.schemaVersion)}`);
  }
  const identity = obj.identity as Record<string, unknown> | undefined;
  if (
    !identity ||
    typeof identity.version !== 'string' ||
    typeof identity.stage !== 'string' ||
    typeof identity.tag !== 'string' ||
    typeof identity.sourceCommitSha !== 'string' ||
    typeof identity.releaseCommitSha !== 'string' ||
    typeof identity.releaseTreeSha !== 'string'
  ) {
    throw new Error('Preview tag manifest is missing required identity fields.');
  }
  const stage = parsePreviewStage(identity.stage);
  validatePreviewStageVersion(stage, identity.version);
  assertFullSha(identity.sourceCommitSha, 'manifest.identity.sourceCommitSha');
  assertFullSha(identity.releaseCommitSha, 'manifest.identity.releaseCommitSha');
  assertFullSha(identity.releaseTreeSha, 'manifest.identity.releaseTreeSha');
  if (
    identity.previousManifestSha256 !== undefined &&
    (typeof identity.previousManifestSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(identity.previousManifestSha256))
  ) {
    throw new Error(
      `Preview tag manifest declares invalid previousManifestSha256: ${
        String(identity.previousManifestSha256)
      }`,
    );
  }
  const inputs = obj.inputs as Record<string, unknown> | undefined;
  if (
    !inputs ||
    typeof inputs.trustedWorkflowRevision !== 'string' ||
    typeof inputs.denoVersion !== 'string'
  ) {
    throw new Error('Preview tag manifest is missing required inputs fields.');
  }
  assertFullSha(inputs.trustedWorkflowRevision, 'manifest.inputs.trustedWorkflowRevision');

  if (!Array.isArray(obj.members) || obj.members.length === 0) {
    throw new Error('Preview tag manifest must include a non-empty members list.');
  }
  for (let index = 0; index < obj.members.length; index++) {
    const member = obj.members[index] as Record<string, unknown> | undefined;
    if (
      !member ||
      typeof member !== 'object' ||
      typeof member.name !== 'string' ||
      !member.name.startsWith(JSR_SCOPE) ||
      typeof member.path !== 'string' ||
      member.path.length === 0 ||
      typeof member.version !== 'string' ||
      typeof member.stagedInputDigestSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(member.stagedInputDigestSha256) ||
      !Array.isArray(member.dependencies) ||
      !member.dependencies.every((dep) => typeof dep === 'string') ||
      typeof member.publishOrderIndex !== 'number' ||
      !Number.isInteger(member.publishOrderIndex)
    ) {
      throw new Error(
        `Preview tag manifest member[${index}] has invalid shape or stagedInputDigestSha256.`,
      );
    }
    if (member.version !== identity.version) {
      throw new Error(
        `Preview tag manifest member ${member.name} version '${member.version}' does not match manifest version '${identity.version}'.`,
      );
    }
    if (member.publishOrderIndex !== index) {
      throw new Error(
        `Preview tag manifest member ${member.name} publishOrderIndex ${member.publishOrderIndex} does not match index ${index}.`,
      );
    }
  }
  return value as PreviewTagManifest;
}

function assertFullSha(sha: string, field: string): void {
  if (!/^[0-9a-f]{40,64}$/i.test(sha)) {
    throw new Error(`${field} must be a full Git SHA: ${sha || '<empty>'}`);
  }
}

export async function computeMemberStagedInputDigest(
  root: string,
  memberPath: string,
): Promise<string> {
  const entries: Array<{ readonly rel: string; readonly digest: string }> = [];
  const memberRoot = `${root}/${memberPath}`;
  async function collect(dir: string, prefix: string): Promise<void> {
    for await (const entry of Deno.readDir(dir)) {
      if (
        entry.name === 'node_modules' ||
        entry.name === '.git' ||
        entry.name === 'tests' ||
        entry.name === 'e2e' ||
        entry.name.startsWith('.')
      ) {
        continue;
      }
      const fullPath = `${dir}/${entry.name}`;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory) {
        await collect(fullPath, rel);
      } else if (
        entry.isFile &&
        !entry.name.endsWith('_test.ts') &&
        !entry.name.endsWith('_test.tsx') &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.test.tsx') &&
        !entry.name.endsWith('_browser.ts') &&
        !entry.name.endsWith('_browser.tsx')
      ) {
        const bytes = await Deno.readFile(fullPath);
        entries.push({ rel, digest: await sha256HexBytes(bytes) });
      }
    }
  }
  await collect(memberRoot, '');
  entries.sort((a, b) => a.rel.localeCompare(b.rel));
  const summary = entries.map((e) => `${e.rel}\t${e.digest}`).join('\n');
  return await sha256HexBytes(new TextEncoder().encode(summary));
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
