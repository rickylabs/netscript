import { basename, dirname, join, resolve } from '@std/path';
import {
  type CommandPolicy,
  type CommandPolicyDecision,
  decideCommand,
  DEFAULT_COMMAND_POLICY,
} from '../../domain/command-policy.ts';
import {
  type CommandApprovalArtifactKind,
  type CommandApprovalNonceStore,
  computeCanonicalArgsDigest,
  MemoryApprovalNonceStore,
  type SignedCommandApproval,
  verifyCommandApproval,
} from '../../domain/db/command-approval.ts';
import { isRecord } from '../../domain/schema.ts';
import type { ToolFailure } from '../../domain/tool-types.ts';
import type {
  DbCommandArtifactContext,
  DbControlPlanePort,
} from '../../ports/db-control-plane-port.ts';

/** Audited summary of a verified human approval attached to a mutating execution. */
export interface VerifiedApprovalAudit {
  /** Principal identifier authorized by the approval. */
  readonly principal: string;
  /** Credential-free physical database target fingerprint. */
  readonly physicalTarget: string;
  /** Server-bound deployment environment name. */
  readonly environment: string;
  /** Artifact category bound into the verified approval. */
  readonly artifactKind: CommandApprovalArtifactKind;
  /** Lowercase SHA-256 hex digest of the verified artifact. */
  readonly artifactHash: string;
  /** Consumed single-use approval nonce. */
  readonly nonce: string;
}

/** Shared configuration for the single MCP database execution policy boundary. */
export interface DbPolicyBoundaryOptions {
  /** Three-tier command policy (defaults to `DEFAULT_COMMAND_POLICY`). */
  readonly policy?: CommandPolicy;
  /** Out-of-band HMAC-SHA256 secret used to verify `confirm`-tier approvals. */
  readonly approvalSecret?: string;
  /** Deployment environment bound into approval verification (defaults to `'development'`). */
  readonly approvalEnvironment?: string;
  /** Optional principal allowlist; when non-empty, approvals must be signed for an allowed principal. */
  readonly allowedPrincipals?: readonly string[];
  /** Shared single-use nonce store preventing approval replay across all MCP tools. */
  readonly nonceStore?: CommandApprovalNonceStore;
  /** Canonical project root bound to this MCP server for path confinement. */
  readonly projectRoot?: string;
  /** Optional control plane used to derive command artifacts on `confirm`-tier `execute_command`. */
  readonly controlPlane?: DbControlPlanePort;
  /** Optional clock provider for deterministic tests. */
  readonly now?: () => number;
}

/** Result returned by `DbPolicyBoundary.authorize`. */
export type PolicyAuthorizationResult =
  | {
    readonly ok: true;
    readonly tier: 'allow';
    readonly decision: CommandPolicyDecision;
    readonly canonicalCommand: string;
    readonly argsDigest: string;
  }
  | {
    readonly ok: true;
    readonly tier: 'confirm';
    readonly decision: CommandPolicyDecision;
    readonly canonicalCommand: string;
    readonly argsDigest: string;
    readonly approvalAudit: VerifiedApprovalAudit;
    readonly enforcedArgs: readonly string[];
  }
  | ToolFailure;

/** Parse an untrusted raw approval input object into `SignedCommandApproval` if structurally valid. */
export function parseSignedApprovalInput(raw: unknown): SignedCommandApproval | undefined {
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.signature !== 'string') return undefined;
  if (!isRecord(raw.binding)) return undefined;
  const b = raw.binding;
  if (
    typeof b.principal !== 'string' ||
    typeof b.physicalTarget !== 'string' ||
    typeof b.environment !== 'string' ||
    typeof b.command !== 'string' ||
    typeof b.argsDigest !== 'string' ||
    (b.artifactKind !== 'planHash' && b.artifactKind !== 'stagedDiffHash' &&
      b.artifactKind !== 'commandArgsHash') ||
    typeof b.artifactHash !== 'string' ||
    typeof b.expiresAt !== 'string' ||
    typeof b.nonce !== 'string'
  ) {
    return undefined;
  }
  return {
    version: 1,
    binding: {
      principal: b.principal,
      physicalTarget: b.physicalTarget,
      environment: b.environment,
      command: b.command,
      argsDigest: b.argsDigest,
      artifactKind: b.artifactKind,
      artifactHash: b.artifactHash,
      expiresAt: b.expiresAt,
      nonce: b.nonce,
    },
    signature: raw.signature,
  };
}

function extractAllOptionValues(
  tokens: readonly string[],
  optionName: string,
): { readonly present: boolean; readonly values: readonly string[] } {
  const values: string[] = [];
  let present = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === optionName) {
      present = true;
      const next = tokens[i + 1];
      if (next !== undefined) values.push(next);
      i += 1;
    } else if (token.startsWith(`${optionName}=`)) {
      present = true;
      values.push(token.slice(optionName.length + 1));
    }
  }
  return { present, values };
}

async function resolveCanonicalPath(baseDir: string, candidate: string): Promise<string> {
  const abs = resolve(baseDir, candidate);
  try {
    return await Deno.realPath(abs);
  } catch {
    let cursor = dirname(abs);
    const tail = [basename(abs)];
    while (true) {
      try {
        const realParent = await Deno.realPath(cursor);
        return resolve(realParent, ...tail.reverse());
      } catch {
        const parent = dirname(cursor);
        if (parent === cursor) return abs;
        tail.push(basename(cursor));
        cursor = parent;
      }
    }
  }
}

function isContainedWithin(rootReal: string, candidateReal: string): boolean {
  const normalized = rootReal.endsWith('/') ? rootReal : `${rootReal}/`;
  return candidateReal === rootReal || candidateReal.startsWith(normalized);
}

function findRuleByName(policy: CommandPolicy, name: string): readonly string[] | undefined {
  for (const list of [policy.deny, policy.confirm ?? [], policy.allow]) {
    const found = list.find((entry) => entry.name === name);
    if (found) return found.prefix;
  }
  return undefined;
}

/** Single shared policy & cryptographic approval enforcement boundary for `execute_command` and named DB tools. */
export class DbPolicyBoundary {
  /** Effective three-tier command policy enforced by this boundary. */
  readonly policy: CommandPolicy;
  /** Server-bound deployment environment name used in approval verification. */
  readonly environment: string;
  /** Single-use nonce store shared across all tools bound to this boundary. */
  readonly nonceStore: CommandApprovalNonceStore;
  readonly #approvalSecret?: string;
  readonly #allowedPrincipals?: readonly string[];
  readonly #projectRoot?: string;
  readonly #controlPlane?: DbControlPlanePort;
  readonly #now: () => number;

  /** Create a policy boundary shared by `execute_command` and all governed database tools. */
  constructor(options: DbPolicyBoundaryOptions = {}) {
    this.policy = options.policy ?? DEFAULT_COMMAND_POLICY;
    this.environment = options.approvalEnvironment ?? 'development';
    this.nonceStore = options.nonceStore ?? new MemoryApprovalNonceStore();
    this.#approvalSecret = options.approvalSecret;
    this.#allowedPrincipals = options.allowedPrincipals;
    this.#projectRoot = options.projectRoot ? resolve(options.projectRoot) : undefined;
    this.#controlPlane = options.controlPlane;
    this.#now = options.now ?? (() => Date.now());
  }

  async #validateArgumentConfinement(
    tokens: readonly string[],
  ): Promise<ToolFailure | undefined> {
    const isDbCommand = tokens[0] === 'db';
    const isPluginDbEmit = tokens[0] === 'plugin' && tokens[1] === 'db' && tokens[2] === 'emit';

    if (isDbCommand) {
      const urlOpt = extractAllOptionValues(tokens, '--url');
      if (urlOpt.present) {
        return {
          ok: false,
          error: {
            code: 'untrusted_target_override',
            message:
              'Passing --url to database commands through MCP is forbidden; targets must resolve from trusted workspace configuration.',
          },
        };
      }
      const dbOpt = extractAllOptionValues(tokens, '--db');
      const targetOpt = extractAllOptionValues(tokens, '--target');
      if (
        (dbOpt.present && dbOpt.values.length === 0) ||
        (targetOpt.present && targetOpt.values.length === 0)
      ) {
        return {
          ok: false,
          error: {
            code: 'untrusted_target_override',
            message: '--db and --target require a non-empty database target value.',
          },
        };
      }
      const distinctTargets = new Set([...dbOpt.values, ...targetOpt.values]);
      if (distinctTargets.size > 1) {
        return {
          ok: false,
          error: {
            code: 'untrusted_target_override',
            message:
              'Conflicting --db / --target flags are forbidden; specify one consistent database target.',
          },
        };
      }
    }

    if (!this.#projectRoot) return undefined;
    const realRoot = await resolveCanonicalPath(this.#projectRoot, '.');

    const projectRootOpt = extractAllOptionValues(tokens, '--project-root');
    if (projectRootOpt.present) {
      if (projectRootOpt.values.length === 0) {
        return {
          ok: false,
          error: {
            code: 'untrusted_path_override',
            message: '--project-root requires a value matching the bound server project root.',
          },
        };
      }
      for (const value of projectRootOpt.values) {
        if ((await resolveCanonicalPath(realRoot, value)) !== realRoot) {
          return {
            ok: false,
            error: {
              code: 'untrusted_path_override',
              message: '--project-root must match the bound MCP server project root.',
            },
          };
        }
      }
    }

    if (isPluginDbEmit) {
      for (const optName of ['--plugin', '--emission']) {
        for (const value of extractAllOptionValues(tokens, optName).values) {
          if (!isContainedWithin(realRoot, await resolveCanonicalPath(realRoot, value))) {
            return {
              ok: false,
              error: {
                code: 'untrusted_path_override',
                message: `${optName} path must stay confined inside the bound MCP project root.`,
              },
            };
          }
        }
      }
    }

    if (isDbCommand && tokens[1] === 'pull') {
      const scratchRoot = join(realRoot, '.netscript', 'scratch', 'db-pull');
      for (const value of extractAllOptionValues(tokens, '--stage-dir').values) {
        const realCandidate = await resolveCanonicalPath(realRoot, value);
        if (!isContainedWithin(scratchRoot, realCandidate) || realCandidate === scratchRoot) {
          return {
            ok: false,
            error: {
              code: 'untrusted_path_override',
              message: '--stage-dir must stay confined under .netscript/scratch/db-pull/<stageId>.',
            },
          };
        }
      }
    }

    return undefined;
  }

  /** Authorize one CLI or named DB tool operation through the single three-tier policy boundary. */
  async authorize(input: {
    readonly path: readonly string[];
    readonly args: readonly string[];
    readonly approval?: SignedCommandApproval;
    readonly resolveArtifact?: (argsDigest: string) => Promise<DbCommandArtifactContext>;
  }): Promise<PolicyAuthorizationResult> {
    const allTokens = [...input.path, ...input.args];
    const confinementFailure = await this.#validateArgumentConfinement(allTokens);
    if (confinementFailure) return confinementFailure;

    const decision = decideCommand(this.policy, allTokens);
    const matchedPrefix = findRuleByName(this.policy, decision.rule);
    const canonicalPath = matchedPrefix && matchedPrefix.length > 0 &&
        matchedPrefix.every((token, index) => allTokens[index] === token)
      ? matchedPrefix
      : input.path;
    const normalizedArgs = matchedPrefix && matchedPrefix.length > 0 &&
        matchedPrefix.every((token, index) => allTokens[index] === token)
      ? allTokens.slice(matchedPrefix.length)
      : input.args;
    const canonicalCommand = canonicalPath.join(' ');
    const argsDigest = await computeCanonicalArgsDigest(normalizedArgs);

    if (decision.tier === 'deny') {
      return {
        ok: false,
        error: {
          code: 'command_denied',
          message: `Command '${canonicalCommand}' is denied by rule '${decision.rule}'.`,
          status: decision.rule,
        },
      };
    }

    if (decision.tier === 'allow') {
      return {
        ok: true,
        tier: 'allow',
        decision,
        canonicalCommand,
        argsDigest,
      };
    }

    // Refuse --mode aspire on confirm-tier db commands so approved executions cannot
    // route through Aspire and bypass direct digest/target enforcement.
    if (canonicalPath[0] === 'db') {
      const modeOpt = extractAllOptionValues(normalizedArgs, '--mode');
      if (
        (modeOpt.present && modeOpt.values.length === 0) ||
        modeOpt.values.some((v) => v.toLowerCase() === 'aspire')
      ) {
        return {
          ok: false,
          error: {
            code: 'untrusted_target_override',
            message:
              'Passing --mode aspire on confirm-tier database commands is forbidden; approved commands execute directly.',
            status: decision.rule,
          },
        };
      }
    }

    // Refuse raw `db pull` via execute_command without confined staging (must use staged db_pull).
    if (
      canonicalCommand === 'db pull' &&
      !input.resolveArtifact &&
      !extractAllOptionValues(normalizedArgs, '--stage-dir').present
    ) {
      return {
        ok: false,
        error: {
          code: 'staged_pull_required',
          message:
            'Direct db pull through execute_command is forbidden; stage and review via db_pull (action: "stage") before installing.',
          status: decision.rule,
        },
      };
    }

    // Refuse caller-supplied --expected-digest or --expected-target overrides on execute_command
    // since the server injects verified values after approval binding succeeds.
    if (
      !input.resolveArtifact &&
      (canonicalCommand === 'db migrate' || canonicalCommand === 'db deploy' ||
        canonicalCommand === 'db seed') &&
      (extractAllOptionValues(normalizedArgs, '--expected-digest').present ||
        extractAllOptionValues(normalizedArgs, '--expected-target').present)
    ) {
      return {
        ok: false,
        error: {
          code: 'untrusted_target_override',
          message:
            'Do not pass --expected-digest or --expected-target directly; the server derives and enforces them from the verified approval.',
          status: decision.rule,
        },
      };
    }

    if (!this.#approvalSecret || this.#approvalSecret.trim().length === 0) {
      return {
        ok: false,
        error: {
          code: 'confirmation_required',
          message:
            `Command '${canonicalCommand}' requires human confirmation (${decision.rule}), and no approval signing secret is configured.`,
          status: decision.rule,
        },
      };
    }

    if (!input.approval) {
      return {
        ok: false,
        error: {
          code: 'confirmation_required',
          message:
            `Command '${canonicalCommand}' requires a signed human approval (${decision.rule}) bound to physicalTarget, environment, argsDigest, and artifactHash.`,
          status: decision.rule,
        },
      };
    }

    let artifact: DbCommandArtifactContext;
    if (input.resolveArtifact) {
      artifact = await input.resolveArtifact(argsDigest);
    } else if (this.#controlPlane) {
      artifact = await this.#controlPlane.deriveCommandArtifact({
        path: canonicalPath,
        args: normalizedArgs,
        argsDigest,
      });
    } else {
      return {
        ok: false,
        error: {
          code: 'confirmation_required',
          message:
            `Command '${canonicalCommand}' cannot verify its target artifact without a wired database control plane.`,
          status: decision.rule,
        },
      };
    }

    const verification = await verifyCommandApproval({
      approval: input.approval,
      secret: this.#approvalSecret,
      expected: {
        physicalTarget: artifact.physicalTarget,
        environment: this.environment,
        command: canonicalCommand,
        argsDigest,
        artifactKind: artifact.artifactKind,
        artifactHash: artifact.artifactHash,
      },
      allowedPrincipals: this.#allowedPrincipals,
      nonceStore: this.nonceStore,
      nowMs: this.#now(),
    });

    if (!verification.ok) {
      return {
        ok: false,
        error: {
          code: verification.code,
          message: verification.message,
          status: decision.rule,
        },
      };
    }

    return {
      ok: true,
      tier: 'confirm',
      decision,
      canonicalCommand,
      argsDigest,
      approvalAudit: {
        principal: verification.binding.principal,
        physicalTarget: verification.binding.physicalTarget,
        environment: verification.binding.environment,
        artifactKind: verification.binding.artifactKind,
        artifactHash: verification.binding.artifactHash,
        nonce: verification.binding.nonce,
      },
      enforcedArgs: artifact.enforcedArgs ?? [],
    };
  }
}
