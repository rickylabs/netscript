import { JSR_API_BASE_URL, JSR_REGISTRY_BASE_URL } from './config/endpoints.ts';
import { discoverWorkspaceMembers } from './publish-workspace.ts';

export interface MemberProvenanceCheck {
  readonly packageName: string;
  readonly version: string;
  readonly integrityOk: boolean;
  readonly provenanceOk: boolean;
  readonly manifestFileCount: number;
  readonly manifestDigestSha256: string;
  readonly attestedCommitSha?: string;
  readonly attestedRunId?: string;
  readonly rekorLogId?: string;
  readonly errors: readonly string[];
}

export interface ProvenanceVerificationReport {
  readonly schemaVersion: 1;
  readonly version: string;
  readonly expectedCommitSha: string;
  readonly expectedRunId: string;
  readonly expectedRepository: string;
  readonly passed: boolean;
  readonly verifiedCount: number;
  readonly failedCount: number;
  readonly members: readonly MemberProvenanceCheck[];
}

export interface ReleaseReceiptRecord {
  readonly schemaVersion: 1;
  readonly tag: string;
  readonly tagObjectSha: string;
  readonly manifestSha256: string;
  readonly version: string;
  readonly commitSha: string;
  readonly runId: string;
  readonly runAttempt: string;
  readonly uploaded: readonly string[];
  readonly missing: readonly string[];
  readonly provenance: ProvenanceVerificationReport;
  readonly e2eVerdict: 'pending' | 'passed' | 'failed' | 'skipped';
  readonly e2eRunId?: string;
  readonly consumerGraphSha256?: string;
  readonly consumerLockSha256?: string;
  readonly knownBlockers?: readonly string[];
  readonly recordedAt: string;
}

export interface VerifyMemberOptions {
  readonly packageName: string;
  readonly version: string;
  readonly expectedCommitSha: string;
  readonly expectedRunId: string;
  readonly expectedRepository: string;
  readonly fetcher?: typeof fetch;
}

interface JsrVersionMeta {
  readonly manifest?: Record<string, { readonly size?: number; readonly checksum?: string }>;
}

interface JsrApiVersionDetails {
  readonly version?: string;
  readonly yanked?: boolean;
  readonly rekorLogId?: string | null;
  readonly meta?: {
    readonly hasProvenance?: boolean;
  };
  readonly provenance?: {
    readonly commitSha?: string;
    readonly githubActionsRunId?: string;
    readonly repository?: string;
  };
}

/**
 * Verify one published JSR package version's manifest checksum table and OIDC
 * provenance claim against the detached release commit R (`^{commit}`) and
 * publishing GitHub Actions run ID.
 */
export async function verifyMemberJsrProvenance(
  options: VerifyMemberOptions,
): Promise<MemberProvenanceCheck> {
  const fetcher = options.fetcher ?? fetch;
  const errors: string[] = [];
  const scopeAndName = parseScopedPackage(options.packageName);

  const versionMetaUrl =
    `${JSR_REGISTRY_BASE_URL}/${options.packageName}/${options.version}_meta.json`;
  const metaResponse = await fetcher(versionMetaUrl, {
    headers: { accept: 'application/json' },
  });

  let manifestFileCount = 0;
  let manifestDigestSha256 = '';
  let integrityOk = false;

  if (!metaResponse.ok) {
    errors.push(
      `Version metadata lookup failed (${versionMetaUrl}): HTTP ${metaResponse.status} ${metaResponse.statusText}`,
    );
  } else {
    const meta = (await metaResponse.json()) as JsrVersionMeta;
    const manifestEntries = isRecord(meta?.manifest) ? Object.entries(meta.manifest) : [];
    manifestFileCount = manifestEntries.length;
    if (manifestFileCount === 0) {
      errors.push(
        `Version metadata for ${options.packageName}@${options.version} has an empty manifest.`,
      );
    } else {
      const canonicalLines: string[] = [];
      let allChecksumsValid = true;
      for (const [filePath, entry] of manifestEntries.sort(([a], [b]) => a.localeCompare(b))) {
        const checksum = entry?.checksum;
        if (typeof checksum !== 'string' || !/^sha256-[0-9a-f]{64}$/i.test(checksum)) {
          errors.push(`Invalid or missing sha256 checksum for ${options.packageName}:${filePath}`);
          allChecksumsValid = false;
          continue;
        }
        if (typeof entry?.size !== 'number' || !Number.isInteger(entry.size) || entry.size < 0) {
          errors.push(`Invalid byte size for ${options.packageName}:${filePath}`);
          allChecksumsValid = false;
          continue;
        }
        canonicalLines.push(`${filePath}\t${entry.size}\t${checksum.toLowerCase()}`);
      }
      manifestDigestSha256 = await sha256Hex(canonicalLines.join('\n'));
      integrityOk = allChecksumsValid;
    }
  }

  const apiUrl =
    `${JSR_API_BASE_URL}/scopes/${scopeAndName.scope}/packages/${scopeAndName.name}/versions/${options.version}`;
  const apiResponse = await fetcher(apiUrl, {
    headers: { accept: 'application/json' },
  });

  let provenanceOk = false;
  let attestedCommitSha: string | undefined;
  let attestedRunId: string | undefined;
  let rekorLogId: string | undefined;

  if (!apiResponse.ok) {
    errors.push(
      `JSR API version lookup failed (${apiUrl}): HTTP ${apiResponse.status} ${apiResponse.statusText}`,
    );
  } else {
    const details = (await apiResponse.json()) as JsrApiVersionDetails;
    if (details.yanked === true) {
      errors.push(`${options.packageName}@${options.version} is yanked on JSR.`);
    }
    if (typeof details.rekorLogId === 'string' && details.rekorLogId.trim().length > 0) {
      rekorLogId = details.rekorLogId.trim();
    } else if (details.meta?.hasProvenance !== true) {
      errors.push(
        `${options.packageName}@${options.version} has no JSR Rekor/OIDC provenance record.`,
      );
    }

    if (details.provenance) {
      attestedCommitSha = details.provenance.commitSha;
      attestedRunId = details.provenance.githubActionsRunId;
      if (
        attestedCommitSha &&
        attestedCommitSha.toLowerCase() !== options.expectedCommitSha.toLowerCase()
      ) {
        errors.push(
          `Attested commit ${attestedCommitSha} does not match expected release commit R ${options.expectedCommitSha}.`,
        );
      }
      if (attestedRunId && String(attestedRunId) !== String(options.expectedRunId)) {
        errors.push(
          `Attested run ID ${attestedRunId} does not match expected publishing run ${options.expectedRunId}.`,
        );
      }
      if (
        details.provenance.repository &&
        details.provenance.repository.toLowerCase() !== options.expectedRepository.toLowerCase()
      ) {
        errors.push(
          `Attested repository ${details.provenance.repository} does not match ${options.expectedRepository}.`,
        );
      }
    }

    provenanceOk = (Boolean(rekorLogId) || details.meta?.hasProvenance === true) &&
      details.yanked !== true &&
      errors.filter((message) => message.startsWith('Attested ')).length === 0;
  }

  return {
    packageName: options.packageName,
    version: options.version,
    integrityOk,
    provenanceOk,
    manifestFileCount,
    manifestDigestSha256,
    ...(attestedCommitSha ? { attestedCommitSha } : {}),
    ...(attestedRunId ? { attestedRunId } : {}),
    ...(rekorLogId ? { rekorLogId } : {}),
    errors,
  };
}

/** Verify every coordinated workspace member at the exact release version and fail closed on any error. */
export async function verifyWorkspaceJsrProvenance(options: {
  readonly packageNames: readonly string[];
  readonly version: string;
  readonly expectedCommitSha: string;
  readonly expectedRunId: string;
  readonly expectedRepository: string;
  readonly fetcher?: typeof fetch;
}): Promise<ProvenanceVerificationReport> {
  if (options.packageNames.length === 0) {
    throw new Error('Cannot verify JSR provenance for an empty package list.');
  }
  assertCommitSha(options.expectedCommitSha, 'expectedCommitSha');
  if (!options.expectedRunId.trim()) {
    throw new Error('expectedRunId is required for provenance verification.');
  }

  const members: MemberProvenanceCheck[] = [];
  for (const packageName of options.packageNames) {
    members.push(
      await verifyMemberJsrProvenance({
        packageName,
        version: options.version,
        expectedCommitSha: options.expectedCommitSha,
        expectedRunId: options.expectedRunId,
        expectedRepository: options.expectedRepository,
        fetcher: options.fetcher,
      }),
    );
  }
  const verifiedCount =
    members.filter((m) => m.integrityOk && m.provenanceOk && m.errors.length === 0).length;
  const failedCount = members.length - verifiedCount;
  return {
    schemaVersion: 1,
    version: options.version,
    expectedCommitSha: options.expectedCommitSha,
    expectedRunId: options.expectedRunId,
    expectedRepository: options.expectedRepository,
    passed: failedCount === 0,
    verifiedCount,
    failedCount,
    members,
  };
}

/** Build the deterministic append-only receipt path under `refs/heads/release-receipts`. */
export function buildReleaseReceiptPath(
  tag: string,
  tagObjectSha: string,
  runId: string,
  runAttempt: string,
): string {
  const safeTag = tag.replace(/[^A-Za-z0-9._-]/g, '_');
  const shortTagSha = tagObjectSha.slice(0, 12);
  return `receipts/${safeTag}/${shortTagSha}-run-${runId}-attempt-${runAttempt}.json`;
}

/** Validate and serialize an append-only release receipt record. */
export function serializeReleaseReceipt(receipt: ReleaseReceiptRecord): string {
  if (receipt.schemaVersion !== 1) {
    throw new Error(`Unsupported release receipt schemaVersion: ${String(receipt.schemaVersion)}`);
  }
  if (!receipt.tag.startsWith('preview-')) {
    throw new Error(`Preview release receipt tag must start with preview-: ${receipt.tag}`);
  }
  assertCommitSha(receipt.tagObjectSha, 'tagObjectSha');
  assertCommitSha(receipt.commitSha, 'commitSha');
  if (!/^[0-9a-f]{64}$/i.test(receipt.manifestSha256)) {
    throw new Error(`Invalid manifestSha256: ${receipt.manifestSha256}`);
  }
  return `${JSON.stringify(receipt, null, 2)}\n`;
}

function parseScopedPackage(name: string): { readonly scope: string; readonly name: string } {
  const match = /^@([a-z0-9-]+)\/([a-z0-9-]+)$/i.exec(name);
  if (!match) {
    throw new Error(`Expected a scoped JSR package name (@scope/name), got: ${name}`);
  }
  return { scope: match[1], name: match[2] };
}

function assertCommitSha(sha: string, field: string): void {
  if (!/^[0-9a-f]{40,64}$/i.test(sha)) {
    throw new Error(`${field} must be a full Git SHA: ${sha || '<empty>'}`);
  }
}

async function sha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

if (import.meta.main) {
  let version = '';
  let commitSha = '';
  let runId = '';
  let repository = 'rickylabs/netscript';
  let output: string | undefined;
  let requirePass = false;

  for (let i = 0; i < Deno.args.length; i++) {
    const arg = Deno.args[i];
    if (arg === '--version') version = Deno.args[++i] ?? '';
    else if (arg === '--commit') commitSha = Deno.args[++i] ?? '';
    else if (arg === '--run-id') runId = Deno.args[++i] ?? '';
    else if (arg === '--repo') repository = Deno.args[++i] ?? repository;
    else if (arg === '--output') output = Deno.args[++i];
    else if (arg === '--require-pass') requirePass = true;
    else if (arg === '--') continue;
    else throw new Error(`Unexpected argument: ${arg}`);
  }

  const members = await discoverWorkspaceMembers();
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: members.map((m) => m.name),
    version,
    expectedCommitSha: commitSha,
    expectedRunId: runId,
    expectedRepository: repository,
  });
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (output) await Deno.writeTextFile(output, json);
  console.log(json);
  if (requirePass && !report.passed) {
    throw new Error(
      `JSR provenance verification FAILED: ${report.failedCount}/${report.members.length} members failed.`,
    );
  }
}
