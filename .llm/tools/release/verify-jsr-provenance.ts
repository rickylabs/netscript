import { JSR_API_BASE_URL, JSR_REGISTRY_BASE_URL, REKOR_API_BASE_URL } from './config/endpoints.ts';
import { discoverWorkspaceMembers } from './publish-workspace.ts';

export interface MemberProvenanceCheck {
  readonly packageName: string;
  readonly version: string;
  readonly integrityOk: boolean;
  readonly provenanceOk: boolean;
  readonly manifestFileCount: number;
  readonly verifiedFileCount: number;
  readonly rawMetaSha256: string;
  readonly rekorLogId?: string;
  readonly attestedSubjectSha256?: string;
  readonly attestedCommitSha?: string;
  readonly attestedRunId?: string;
  readonly attestedRepository?: string;
  readonly attestedWorkflowRef?: string;
  readonly attestedWorkflowPath?: string;
  readonly errors: readonly string[];
}

export interface ProvenanceVerificationReport {
  readonly schemaVersion: 1;
  readonly version: string;
  readonly expectedCommitSha: string;
  readonly expectedRunId: string;
  readonly expectedRepository: string;
  readonly expectedTag?: string;
  readonly expectedWorkflowPath?: string;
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
  readonly expectedTag?: string;
  readonly expectedWorkflowPath?: string;
  readonly fetcher?: typeof fetch;
  /** Bounded retries for transient JSR/Rekor CDN propagation 404/429/5xx errors. Default `0`. */
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
}

interface JsrVersionMeta {
  readonly manifest?: Record<string, { readonly size?: number; readonly checksum?: string }>;
}

interface JsrApiVersionDetails {
  readonly version?: string;
  readonly yanked?: boolean;
  readonly rekorLogId?: string | null;
}

interface InTotoStatementV1 {
  readonly type?: string;
  readonly subject?: readonly {
    readonly name?: string;
    readonly digest?: { readonly sha256?: string };
  }[];
  readonly predicateType?: string;
  readonly predicate?: {
    readonly buildDefinition?: {
      readonly resolvedDependencies?: readonly {
        readonly uri?: string;
        readonly digest?: { readonly gitCommit?: string };
      }[];
      readonly externalParameters?: {
        readonly workflow?: {
          readonly ref?: string;
          readonly repository?: string;
          readonly path?: string;
        };
      };
    };
    readonly runDetails?: {
      readonly metadata?: {
        readonly invocationId?: string;
      };
    };
  };
}

/**
 * Verify one published JSR package version end-to-end and fail closed:
 * 1. Downloads raw `<version>_meta.json`, computes `rawMetaSha256`, validates
 *    every manifest entry, and downloads + SHA-256 hashes every declared file
 *    against its manifest checksum and byte size.
 * 2. Queries JSR API for `rekorLogId` and non-yanked status.
 * 3. Fetches the Sigstore Rekor log entry, decodes the in-toto/SLSA v1
 *    attestation, and strictly requires:
 *    - subject `pkg:jsr/<packageName>@<version>` digest === `rawMetaSha256`
 *    - `resolvedDependencies[].digest.gitCommit` === `expectedCommitSha` (R)
 *    - `externalParameters.workflow.repository` === `https://github.com/<expectedRepository>`
 *    - `runDetails.metadata.invocationId` matches `expectedRunId`
 *    - optional `expectedTag` (`refs/tags/<tag>`) and `expectedWorkflowPath` match.
 */
export async function verifyMemberJsrProvenance(
  options: VerifyMemberOptions,
): Promise<MemberProvenanceCheck> {
  const baseFetcher = options.fetcher ?? fetch;
  const maxRetries = options.maxRetries ?? 0;
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 2000;
  const fetcher: typeof fetch = maxRetries > 0
    ? (input, init) =>
      fetchWithTransientRetry(baseFetcher, input, init, maxRetries, retryBaseDelayMs)
    : baseFetcher;
  const errors: string[] = [];
  const scopeAndName = parseScopedPackage(options.packageName);

  const versionMetaUrl =
    `${JSR_REGISTRY_BASE_URL}/${options.packageName}/${options.version}_meta.json`;
  const metaResponse = await fetcher(versionMetaUrl, {
    headers: { accept: 'application/json' },
  });

  let manifestFileCount = 0;
  let verifiedFileCount = 0;
  let rawMetaSha256 = '';
  let integrityOk = false;

  if (!metaResponse.ok) {
    errors.push(
      `Version metadata lookup failed (${versionMetaUrl}): HTTP ${metaResponse.status} ${metaResponse.statusText}`,
    );
  } else {
    const rawMetaBytes = new Uint8Array(await metaResponse.arrayBuffer());
    rawMetaSha256 = await sha256HexBytes(rawMetaBytes);

    let meta: JsrVersionMeta | null = null;
    try {
      meta = JSON.parse(new TextDecoder().decode(rawMetaBytes)) as JsrVersionMeta;
    } catch (error) {
      errors.push(
        `Failed to parse _meta.json for ${options.packageName}@${options.version}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const manifestEntries = meta && isRecord(meta.manifest) ? Object.entries(meta.manifest) : [];
    manifestFileCount = manifestEntries.length;
    if (manifestFileCount === 0) {
      errors.push(
        `Version metadata for ${options.packageName}@${options.version} has an empty manifest.`,
      );
    } else {
      let allFilesValid = true;
      for (const [filePath, entry] of manifestEntries.sort(([a], [b]) => a.localeCompare(b))) {
        const checksum = entry?.checksum;
        if (typeof checksum !== 'string' || !/^sha256-[0-9a-f]{64}$/i.test(checksum)) {
          errors.push(`Invalid or missing sha256 checksum for ${options.packageName}:${filePath}`);
          allFilesValid = false;
          continue;
        }
        if (typeof entry?.size !== 'number' || !Number.isInteger(entry.size) || entry.size < 0) {
          errors.push(`Invalid byte size for ${options.packageName}:${filePath}`);
          allFilesValid = false;
          continue;
        }
        if (!filePath.startsWith('/')) {
          errors.push(`Manifest path must be root-anchored for ${options.packageName}:${filePath}`);
          allFilesValid = false;
          continue;
        }
        const fileUrl =
          `${JSR_REGISTRY_BASE_URL}/${options.packageName}/${options.version}${filePath}`;
        const fileResp = await fetcher(fileUrl);
        if (!fileResp.ok) {
          errors.push(
            `Published file fetch failed (${fileUrl}): HTTP ${fileResp.status} ${fileResp.statusText}`,
          );
          allFilesValid = false;
          continue;
        }
        const fileBytes = new Uint8Array(await fileResp.arrayBuffer());
        if (fileBytes.byteLength !== entry.size) {
          errors.push(
            `Byte size mismatch for ${options.packageName}:${filePath}: downloaded ${fileBytes.byteLength}B, manifest declares ${entry.size}B.`,
          );
          allFilesValid = false;
          continue;
        }
        const actualDigest = `sha256-${await sha256HexBytes(fileBytes)}`;
        if (actualDigest.toLowerCase() !== checksum.toLowerCase()) {
          errors.push(
            `SHA-256 mismatch for ${options.packageName}:${filePath}: downloaded ${actualDigest}, manifest declares ${checksum}.`,
          );
          allFilesValid = false;
          continue;
        }
        verifiedFileCount++;
      }
      integrityOk = allFilesValid && verifiedFileCount === manifestFileCount;
    }
  }

  const apiUrl =
    `${JSR_API_BASE_URL}/scopes/${scopeAndName.scope}/packages/${scopeAndName.name}/versions/${options.version}`;
  const apiResponse = await fetcher(apiUrl, {
    headers: { accept: 'application/json' },
  });

  let provenanceOk = false;
  let rekorLogId: string | undefined;
  let attestedSubjectSha256: string | undefined;
  let attestedCommitSha: string | undefined;
  let attestedRunId: string | undefined;
  let attestedRepository: string | undefined;
  let attestedWorkflowRef: string | undefined;
  let attestedWorkflowPath: string | undefined;

  if (!apiResponse.ok) {
    errors.push(
      `JSR API version lookup failed (${apiUrl}): HTTP ${apiResponse.status} ${apiResponse.statusText}`,
    );
  } else {
    const details = (await apiResponse.json()) as JsrApiVersionDetails;
    if (details.yanked === true) {
      errors.push(`${options.packageName}@${options.version} is yanked on JSR.`);
    }
    const rawLogId = typeof details.rekorLogId === 'string' ? details.rekorLogId.trim() : '';
    if (!/^\d+$/.test(rawLogId)) {
      errors.push(
        `${options.packageName}@${options.version} is missing a numeric JSR rekorLogId; refusing fail-open provenance.`,
      );
    } else {
      rekorLogId = rawLogId;
      const rekorUrl = `${REKOR_API_BASE_URL}/api/v1/log/entries?logIndex=${rekorLogId}`;
      const rekorResp = await fetcher(rekorUrl, { headers: { accept: 'application/json' } });
      if (!rekorResp.ok) {
        errors.push(
          `Sigstore Rekor lookup failed (${rekorUrl}): HTTP ${rekorResp.status} ${rekorResp.statusText}`,
        );
      } else {
        const rekorBody: unknown = await rekorResp.json();
        const statement = extractInTotoStatementFromRekor(rekorBody);
        if (!statement) {
          errors.push(
            `Rekor entry ${rekorLogId} for ${options.packageName}@${options.version} is missing a valid in-toto SLSA attestation payload.`,
          );
        } else {
          const expectedSubjectName = `pkg:jsr/${options.packageName}@${options.version}`;
          const subject = statement.subject?.find((s) => s.name === expectedSubjectName);
          attestedSubjectSha256 = subject?.digest?.sha256;
          if (!attestedSubjectSha256) {
            errors.push(
              `Rekor attestation ${rekorLogId} does not contain subject '${expectedSubjectName}' with sha256 digest.`,
            );
          } else if (
            !rawMetaSha256 ||
            attestedSubjectSha256.toLowerCase() !== rawMetaSha256.toLowerCase()
          ) {
            errors.push(
              `Rekor subject digest ${attestedSubjectSha256} does not match _meta.json SHA-256 ${
                rawMetaSha256 || '<missing>'
              }.`,
            );
          }

          const buildDef = statement.predicate?.buildDefinition;
          const gitDep = buildDef?.resolvedDependencies?.find(
            (dep) => typeof dep.digest?.gitCommit === 'string',
          );
          attestedCommitSha = gitDep?.digest?.gitCommit;
          if (!attestedCommitSha) {
            errors.push(
              `Rekor attestation ${rekorLogId} is missing buildDefinition.resolvedDependencies[].digest.gitCommit.`,
            );
          } else if (
            attestedCommitSha.toLowerCase() !== options.expectedCommitSha.toLowerCase()
          ) {
            errors.push(
              `Attested commit ${attestedCommitSha} does not match expected release commit R ${options.expectedCommitSha}.`,
            );
          }

          const workflow = buildDef?.externalParameters?.workflow;
          attestedRepository = workflow?.repository;
          attestedWorkflowRef = workflow?.ref;
          attestedWorkflowPath = workflow?.path;
          const expectedRepoUrl = `https://github.com/${options.expectedRepository}`;
          if (!attestedRepository) {
            errors.push(
              `Rekor attestation ${rekorLogId} is missing externalParameters.workflow.repository.`,
            );
          } else if (attestedRepository.toLowerCase() !== expectedRepoUrl.toLowerCase()) {
            errors.push(
              `Attested repository ${attestedRepository} does not match expected ${expectedRepoUrl}.`,
            );
          }

          if (options.expectedTag) {
            const expectedRef = options.expectedTag.startsWith('refs/tags/')
              ? options.expectedTag
              : `refs/tags/${options.expectedTag}`;
            if (attestedWorkflowRef !== expectedRef) {
              errors.push(
                `Attested workflow ref '${
                  attestedWorkflowRef ?? '<missing>'
                }' does not match expected '${expectedRef}'.`,
              );
            }
          }

          if (options.expectedWorkflowPath) {
            if (attestedWorkflowPath !== options.expectedWorkflowPath) {
              errors.push(
                `Attested workflow path '${
                  attestedWorkflowPath ?? '<missing>'
                }' does not match expected '${options.expectedWorkflowPath}'.`,
              );
            }
          }

          const invocationId = statement.predicate?.runDetails?.metadata?.invocationId ?? '';
          const runMatch = /\/actions\/runs\/(\d+)(?:\/attempts\/\d+)?$/.exec(invocationId);
          attestedRunId = runMatch?.[1];
          if (!attestedRunId) {
            errors.push(
              `Rekor attestation ${rekorLogId} is missing GitHub Actions run ID in invocationId '${invocationId}'.`,
            );
          } else if (attestedRunId !== String(options.expectedRunId)) {
            errors.push(
              `Attested run ID ${attestedRunId} does not match expected publishing run ${options.expectedRunId}.`,
            );
          }

          const expectedInvocationPrefix =
            `${expectedRepoUrl}/actions/runs/${options.expectedRunId}`;
          if (
            invocationId &&
            !invocationId.toLowerCase().startsWith(expectedInvocationPrefix.toLowerCase())
          ) {
            errors.push(
              `Attested invocationId '${invocationId}' does not start with '${expectedInvocationPrefix}'.`,
            );
          }

          provenanceOk = details.yanked !== true &&
            Boolean(attestedSubjectSha256) &&
            Boolean(rawMetaSha256) &&
            attestedSubjectSha256!.toLowerCase() === rawMetaSha256.toLowerCase() &&
            Boolean(attestedCommitSha) &&
            attestedCommitSha!.toLowerCase() === options.expectedCommitSha.toLowerCase() &&
            Boolean(attestedRepository) &&
            attestedRepository!.toLowerCase() === expectedRepoUrl.toLowerCase() &&
            attestedRunId === String(options.expectedRunId) &&
            (!options.expectedTag ||
              attestedWorkflowRef ===
                (options.expectedTag.startsWith('refs/tags/')
                  ? options.expectedTag
                  : `refs/tags/${options.expectedTag}`)) &&
            (!options.expectedWorkflowPath ||
              attestedWorkflowPath === options.expectedWorkflowPath);
        }
      }
    }
  }

  return {
    packageName: options.packageName,
    version: options.version,
    integrityOk,
    provenanceOk,
    manifestFileCount,
    verifiedFileCount,
    rawMetaSha256,
    ...(rekorLogId ? { rekorLogId } : {}),
    ...(attestedSubjectSha256 ? { attestedSubjectSha256 } : {}),
    ...(attestedCommitSha ? { attestedCommitSha } : {}),
    ...(attestedRunId ? { attestedRunId } : {}),
    ...(attestedRepository ? { attestedRepository } : {}),
    ...(attestedWorkflowRef ? { attestedWorkflowRef } : {}),
    ...(attestedWorkflowPath ? { attestedWorkflowPath } : {}),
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
  readonly expectedTag?: string;
  readonly expectedWorkflowPath?: string;
  readonly fetcher?: typeof fetch;
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  /** Bounded worker concurrency across workspace members. Default `6`. */
  readonly concurrency?: number;
}): Promise<ProvenanceVerificationReport> {
  if (options.packageNames.length === 0) {
    throw new Error('Cannot verify JSR provenance for an empty package list.');
  }
  assertCommitSha(options.expectedCommitSha, 'expectedCommitSha');
  if (!options.expectedRunId.trim()) {
    throw new Error('expectedRunId is required for provenance verification.');
  }
  const concurrency = options.concurrency ?? 6;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`concurrency must be a positive integer, got: ${concurrency}`);
  }

  const members: MemberProvenanceCheck[] = new Array(options.packageNames.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, options.packageNames.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= options.packageNames.length) return;
        members[index] = await verifyMemberJsrProvenance({
          packageName: options.packageNames[index],
          version: options.version,
          expectedCommitSha: options.expectedCommitSha,
          expectedRunId: options.expectedRunId,
          expectedRepository: options.expectedRepository,
          expectedTag: options.expectedTag,
          expectedWorkflowPath: options.expectedWorkflowPath,
          fetcher: options.fetcher,
          maxRetries: options.maxRetries,
          retryBaseDelayMs: options.retryBaseDelayMs,
        });
      }
    }),
  );
  const verifiedCount = members.filter(
    (m) => m.integrityOk && m.provenanceOk && m.errors.length === 0,
  ).length;
  const failedCount = members.length - verifiedCount;
  return {
    schemaVersion: 1,
    version: options.version,
    expectedCommitSha: options.expectedCommitSha,
    expectedRunId: options.expectedRunId,
    expectedRepository: options.expectedRepository,
    ...(options.expectedTag ? { expectedTag: options.expectedTag } : {}),
    ...(options.expectedWorkflowPath ? { expectedWorkflowPath: options.expectedWorkflowPath } : {}),
    passed: failedCount === 0,
    verifiedCount,
    failedCount,
    members,
  };
}

/**
 * Build the deterministic append-only receipt path under `refs/heads/release-receipts`
 * keyed by tag object ID, manifest SHA-256, run ID, and run attempt (RFC 0025).
 */
export function buildReleaseReceiptPath(
  tag: string,
  tagObjectSha: string,
  manifestSha256: string,
  runId: string,
  runAttempt: string,
): string {
  assertCommitSha(tagObjectSha, 'tagObjectSha');
  if (!/^[0-9a-f]{64}$/i.test(manifestSha256)) {
    throw new Error(`Invalid manifestSha256: ${manifestSha256}`);
  }
  if (!/^\d+$/.test(runId)) {
    throw new Error(`Invalid runId (expected numeric GitHub Actions run ID): ${runId}`);
  }
  if (!/^[1-9]\d*$/.test(runAttempt)) {
    throw new Error(`Invalid runAttempt (expected positive integer): ${runAttempt}`);
  }
  const safeTag = tag.replace(/[^A-Za-z0-9._-]/g, '_');
  const shortTagSha = tagObjectSha.slice(0, 12);
  const shortManifestSha = manifestSha256.slice(0, 12);
  return `receipts/${safeTag}/${shortTagSha}-${shortManifestSha}-run-${runId}-attempt-${runAttempt}.json`;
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
  if (!/^\d+$/.test(receipt.runId)) {
    throw new Error(`Invalid receipt runId: ${receipt.runId}`);
  }
  if (!/^[1-9]\d*$/.test(receipt.runAttempt)) {
    throw new Error(`Invalid receipt runAttempt: ${receipt.runAttempt}`);
  }
  if (Number.isNaN(Date.parse(receipt.recordedAt))) {
    throw new Error(`Invalid receipt recordedAt timestamp: ${receipt.recordedAt}`);
  }
  if (
    receipt.e2eVerdict !== 'pending' &&
    receipt.e2eVerdict !== 'passed' &&
    receipt.e2eVerdict !== 'failed' &&
    receipt.e2eVerdict !== 'skipped'
  ) {
    throw new Error(`Invalid receipt e2eVerdict: ${String(receipt.e2eVerdict)}`);
  }
  if (receipt.e2eRunId !== undefined && !/^\d+$/.test(receipt.e2eRunId)) {
    throw new Error(`Invalid receipt e2eRunId: ${receipt.e2eRunId}`);
  }
  if (receipt.uploaded.length === 0 && receipt.missing.length === 0) {
    throw new Error('Release receipt must record at least one uploaded or missing package.');
  }
  const uploadedSet = new Set(receipt.uploaded);
  for (const pkg of receipt.uploaded) {
    parseScopedPackage(pkg);
  }
  for (const pkg of receipt.missing) {
    parseScopedPackage(pkg);
    if (uploadedSet.has(pkg)) {
      throw new Error(`Release receipt lists ${pkg} in both uploaded and missing.`);
    }
  }
  return `${JSON.stringify(receipt, null, 2)}\n`;
}

async function fetchWithTransientRetry(
  baseFetcher: typeof fetch,
  input: string | URL | Request,
  init: RequestInit | undefined,
  maxRetries: number,
  retryBaseDelayMs: number,
): Promise<Response> {
  let attempt = 0;
  while (true) {
    try {
      const response = await baseFetcher(input, init);
      const transient = response.status === 404 || response.status === 429 ||
        response.status >= 500;
      if (!transient || attempt >= maxRetries) {
        return response;
      }
      await response.body?.cancel();
    } catch (error) {
      if (attempt >= maxRetries) throw error;
    }
    const delayMs = retryBaseDelayMs * Math.pow(2, attempt);
    attempt++;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

function extractInTotoStatementFromRekor(rekorBody: unknown): InTotoStatementV1 | null {
  if (!isRecord(rekorBody)) return null;
  const entries = Object.values(rekorBody);
  if (entries.length !== 1 || !isRecord(entries[0])) return null;
  const entry = entries[0];
  const attestation = isRecord(entry.attestation) ? entry.attestation : null;
  if (!attestation || typeof attestation.data !== 'string' || attestation.data.length === 0) {
    return null;
  }
  try {
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(attestation.data), (c) => c.charCodeAt(0)),
    );
    const parsed: unknown = JSON.parse(decoded);
    if (!isRecord(parsed)) return null;
    if (parsed.type !== 'https://in-toto.io/Statement/v1') return null;
    if (parsed.predicateType !== 'https://slsa.dev/provenance/v1') return null;
    return parsed as InTotoStatementV1;
  } catch {
    return null;
  }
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

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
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
  let expectedTag: string | undefined;
  let expectedWorkflowPath: string | undefined;
  let output: string | undefined;
  let requirePass = false;
  let maxRetries = 0;

  for (let i = 0; i < Deno.args.length; i++) {
    const arg = Deno.args[i];
    if (arg === '--version') version = Deno.args[++i] ?? '';
    else if (arg === '--commit') commitSha = Deno.args[++i] ?? '';
    else if (arg === '--run-id') runId = Deno.args[++i] ?? '';
    else if (arg === '--repo') repository = Deno.args[++i] ?? repository;
    else if (arg === '--tag') expectedTag = Deno.args[++i];
    else if (arg === '--workflow-path') expectedWorkflowPath = Deno.args[++i];
    else if (arg === '--output') output = Deno.args[++i];
    else if (arg === '--retries') maxRetries = Number(Deno.args[++i] ?? '0');
    else if (arg === '--require-pass') requirePass = true;
    else if (arg === '--') continue;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new Error(`--retries must be a non-negative integer, got: ${maxRetries}`);
  }

  const members = await discoverWorkspaceMembers();
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: members.map((m) => m.name),
    version,
    expectedCommitSha: commitSha,
    expectedRunId: runId,
    expectedRepository: repository,
    expectedTag,
    expectedWorkflowPath,
    maxRetries,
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
