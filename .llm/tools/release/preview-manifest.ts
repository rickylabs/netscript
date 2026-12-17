import {
  auditPublishSet,
  INTENTIONAL_PUBLISH_EXCLUSIONS,
  type IntentionalPublishExclusion,
} from './preflight-release.ts';
import type { PublishableMember } from './publish-workspace.ts';
import { type ReleaseCommandRunner, runCommand } from './prepare-release.ts';
import { formatPreviewTag, parsePreviewTagVersion, type PreviewStage } from './preview.ts';

const JSR_SCOPE = '@netscript/';
const SCOPED_IMPORT_PATTERN = /@netscript\/[a-z0-9-]+/g;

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
    readonly migrationNotes: readonly string[];
  };
  readonly inputs: {
    readonly trustedWorkflowRevision: string;
    readonly denoVersion: string;
    readonly rootLockSha256?: string;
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
  readonly migrationNotes?: readonly string[];
}): Promise<
  {
    readonly manifest: PreviewTagManifest;
    readonly manifestJson: string;
    readonly manifestSha256: string;
  }
> {
  const tag = formatPreviewTag(options.version);
  assertFullSha(options.sourceCommitSha, 'sourceCommitSha');
  assertFullSha(options.releaseCommitSha, 'releaseCommitSha');
  assertFullSha(options.releaseTreeSha, 'releaseTreeSha');
  assertFullSha(options.trustedWorkflowRevision, 'trustedWorkflowRevision');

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
      migrationNotes: options.migrationNotes ?? [],
    },
    inputs: {
      trustedWorkflowRevision: options.trustedWorkflowRevision,
      denoVersion: options.denoVersion,
      ...(rootLockSha256 ? { rootLockSha256 } : {}),
    },
    members: memberEntries,
    exclusions: audit.excluded,
  };

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestSha256 = await sha256HexBytes(new TextEncoder().encode(manifestJson));
  return { manifest, manifestJson, manifestSha256 };
}

/**
 * Verify an annotated `preview-<version>` tag fail-closed before approval/upload:
 * - Tag matches `preview-*` (never `v*`) and carries valid semver prerelease.
 * - Resolves `refs/tags/<tag>^{commit}` to commit R (not raw tag object SHA).
 * - Confirms R has sole parent S (`manifest.identity.sourceCommitSha`), tree matches
 *   `manifest.identity.releaseTreeSha`, and manifest version/tag match the ref.
 */
export async function verifyPreviewTagIdentity(
  root: string,
  tagRef: string,
  runner: ReleaseCommandRunner = runCommand,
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
  if (
    manifest.identity.previousManifestSha256 !== undefined &&
    !/^[0-9a-f]{64}$/i.test(manifest.identity.previousManifestSha256)
  ) {
    throw new Error(
      `Tag ${tag} declares invalid previousManifestSha256: ${manifest.identity.previousManifestSha256}`,
    );
  }

  // Confirm R is detached (off both main and next branches when those refs exist).
  for (const branchRef of ['refs/heads/main', 'refs/heads/next']) {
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

  // Re-verify workspace topological member order against the checked-out commit when HEAD === R.
  const headCheck = await runner('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], root);
  if (
    headCheck.code === 0 &&
    headCheck.stdout.trim().toLowerCase() === dereferencedCommitSha.toLowerCase()
  ) {
    const recomputed = await computeTopologicalPublishOrder(root);
    const expectedOrder = recomputed.map((e) => e.member.name);
    const declaredOrder = manifest.members.map((m) => m.name);
    if (JSON.stringify(declaredOrder) !== JSON.stringify(expectedOrder)) {
      throw new Error(
        `Tag ${tag} member order mismatch: manifest declares [${
          declaredOrder.join(', ')
        }], workspace topological order is [${expectedOrder.join(', ')}].`,
      );
    }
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
    typeof identity.tag !== 'string' ||
    typeof identity.sourceCommitSha !== 'string' ||
    typeof identity.releaseCommitSha !== 'string' ||
    typeof identity.releaseTreeSha !== 'string'
  ) {
    throw new Error('Preview tag manifest is missing required identity fields.');
  }
  if (!Array.isArray(obj.members) || obj.members.length === 0) {
    throw new Error('Preview tag manifest must include a non-empty members list.');
  }
  return value as PreviewTagManifest;
}

function assertFullSha(sha: string, field: string): void {
  if (!/^[0-9a-f]{40,64}$/i.test(sha)) {
    throw new Error(`${field} must be a full Git SHA: ${sha || '<empty>'}`);
  }
}

async function computeMemberStagedInputDigest(root: string, memberPath: string): Promise<string> {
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
