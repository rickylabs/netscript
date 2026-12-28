#!/usr/bin/env -S deno run --frozen --no-prompt --allow-read --allow-env=LOG_TOKENS,LOG_STREAM,LOG_LEVEL
/**
 * F-23: CI Workflow Hygiene Linter.
 *
 * Parses every `.github/workflows/*.yml` file with a real YAML 1.2 parser and validates it against
 * the checked-in allowlist in `.llm/tools/fitness/ci-workflow-policy.json`:
 *   - Fail-closed registration: every `.github/workflows/*.yml` must be registered.
 *   - Concurrency contracts (workflow-level and job-level, incl. `queue: max` on repo-wide mutexes).
 *   - Draft-PR skip paired with `ready_for_review` in `pull_request.types`, accounting for every job.
 *   - `main`/`next` base parity and `pull_request`/`push` paths parity across PR workflows.
 *   - Forbidden triggers across all YAML `on:` shapes (scalar, sequence, or mapping).
 *   - Fail-closed `classify` guards with tautology/contradiction bypass rejection (`|| true`, `&& false`).
 *   - Required job `needs`, forbidden `if:`/`continue-on-error`, matrix parity, timeouts, and
 *     comment-stripped / exit-bypass-hardened step contracts and orderings.
 *   - Private-check security confinement (`docs-checks.yml`) covering `secrets.`/`secrets[...]`,
 *     workflow-level `env`, `permissions: write-all`, reusable workflow SHA pins & `secrets: inherit`,
 *     explicit `ref: main` + `github.ref == 'refs/heads/main'` on `workflow_dispatch`, and live
 *     `workflow_run` target name matching against `pages.yml`.
 */
import { join } from '@std/path';
import { parse as parseYaml } from 'jsr:@eemeli/yaml@^2.9.1';

export type ConcurrencyClassification = 'ref-templated' | 'entity-keyed' | 'repo-wide literal';

export interface ConcurrencySpec {
  readonly group: string;
  readonly classification: ConcurrencyClassification;
  readonly cancelInProgress: boolean | string;
  readonly queue?: string;
}

export interface PrPolicySpec {
  readonly requireReadyForReview: boolean;
  readonly expectedBranches: readonly string[] | 'all';
  readonly requirePathsFilter?: boolean;
  readonly requirePushPathsParity?: boolean;
  readonly draftGuardJobs: readonly string[];
  readonly delegatedToClassifyJobs?: readonly string[];
  readonly nonPrOnlyJobs?: readonly string[];
}

export interface FailClosedClassifySpec {
  readonly job: string;
  readonly envVar: string;
  readonly output: string;
}

export interface RequiredStepSpec {
  readonly label: string;
  readonly runIncludes?: readonly string[];
  readonly usesPrefix?: string;
  readonly withEquals?: Readonly<Record<string, unknown>>;
  readonly workingDirectory?: string;
  readonly requireIfTokens?: readonly string[];
  readonly requireIfRegexes?: readonly string[];
  readonly allowContinueOnError?: boolean;
  /** Permit explicit subshell `|| true` fallbacks (e.g. fail-closed `diff_unavailable` probes). */
  readonly allowShellFallback?: boolean;
}

export interface SecurityAuditSpec {
  readonly requireShaPinnedActions?: boolean;
  readonly requireMainRefOnly?: boolean;
  readonly requirePersistCredentialsFalse?: boolean;
  readonly requireEnvironmentForSecrets?: string;
  readonly requireWorkflowRunTarget?: string;
  readonly allowedWorkflowPermissions?: Readonly<Record<string, string>>;
  readonly forbidJobWriteScopes?: readonly string[];
  readonly forbidWorkingDirectory?: boolean;
  readonly forbiddenTokens?: readonly string[];
}

export interface TimeoutSpec {
  readonly exact?: number;
  readonly min?: number;
}

export interface WorkflowPolicy {
  readonly class: string;
  readonly concurrency: {
    readonly workflow?: ConcurrencySpec;
    readonly jobs?: Readonly<Record<string, ConcurrencySpec>>;
  };
  readonly prPolicy?: PrPolicySpec;
  readonly pushBranches?: readonly string[];
  readonly forbidEvents?: readonly string[];
  readonly requireScheduleCron?: boolean;
  readonly failClosedClassifyOutputs?: readonly FailClosedClassifySpec[];
  readonly forbidContinueOnErrorJobs?: readonly string[];
  readonly forbidJobIf?: readonly string[];
  readonly requiredJobNeeds?: Readonly<Record<string, readonly string[]>>;
  readonly requiredJobIfTokens?: Readonly<Record<string, readonly string[]>>;
  readonly requiredJobMatrix?: Readonly<
    Record<string, Readonly<Record<string, readonly string[]>>>
  >;
  readonly requiredJobTimeouts?: Readonly<Record<string, TimeoutSpec>>;
  readonly requiredStepOrdering?: Readonly<Record<string, readonly string[]>>;
  readonly requiredJobSteps?: Readonly<Record<string, readonly RequiredStepSpec[]>>;
  readonly requiredParsedJobTokens?: Readonly<Record<string, readonly string[]>>;
  readonly securityAudit?: SecurityAuditSpec;
}

export interface CiWorkflowPolicy {
  readonly schemaVersion: 1;
  readonly workflows: Readonly<Record<string, WorkflowPolicy>>;
}

export interface CiWorkflowFinding {
  readonly workflow: string;
  readonly rule: string;
  readonly message: string;
}

export interface CiWorkflowAuditReport {
  readonly gate: 'F-23';
  readonly ok: boolean;
  readonly workflowsChecked: number;
  readonly findings: readonly CiWorkflowFinding[];
}

type YamlRecord = Record<string, unknown>;

const SECRETS_REF_RE = /\bsecrets\s*(?:\.|\[)/;
const SECRETS_EXPR_RE = /\$\{\{(?:(?!\}\})[\s\S])*\bsecrets\b(?:(?!\}\})[\s\S])*\}\}/;
const CONDITION_BYPASS_RES = [
  /\|\|\s*true(?:\s*(?:\)|\||&|\}\})|$)/i,
  /(?:^|[(|&!{]\s*)true\s*\|\|/i,
  /&&\s*false(?:\s*(?:\)|\||&|\}\})|$)/i,
  /(?:^|[(|&!{]\s*)false\s*&&/i,
  /^\s*(?:\$\{\{\s*)?(?:true|false)(?:\s*\}\})?\s*$/i,
];
const SHELL_EXIT_BYPASS_RE =
  /(?:(?:\|\|\s*\S)|(?:\bset\s+\+[A-Za-z]*e\b)|(?:(?:;|&&)\s*(?:(?:exit\s+0|true)\b|:(?=$|[\s;|&)])))|(?:(?:^|;)\s*if\s+(?:!\s+)?))/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function referencesSecrets(text: string): boolean {
  return SECRETS_REF_RE.test(text) || SECRETS_EXPR_RE.test(text);
}

/** Normalize a GitHub Actions `if` expression into exact top-level `&&` terms when no `||` is present. */
function exactConjunctionTerms(rawIf: unknown): string[] | null {
  if (typeof rawIf !== 'string') return null;
  let expr = rawIf.trim();
  if (expr.startsWith('${{') && expr.endsWith('}}')) {
    expr = expr.slice(3, -2).trim();
  }
  if (expr.length === 0 || expr.includes('||') || hasConditionBypass(expr)) return null;
  return expr.split('&&').map((part) => part.replace(/\s+/g, ' ').trim());
}

function isRecord(value: unknown): value is YamlRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => String(item));
}

function asNeedsArray(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.map((item) => String(item));
  return [];
}

function extractOnEvents(rawOn: unknown): YamlRecord | null {
  if (typeof rawOn === 'string') {
    return { [rawOn]: null };
  }
  if (Array.isArray(rawOn)) {
    const out: YamlRecord = {};
    for (const item of rawOn) out[String(item)] = null;
    return out;
  }
  if (isRecord(rawOn)) {
    return rawOn;
  }
  return null;
}

function hasConditionBypass(expr: string): boolean {
  return CONDITION_BYPASS_RES.some((re) => re.test(expr));
}

function hasBlockingContinueOnError(node: YamlRecord): boolean {
  return 'continue-on-error' in node && node['continue-on-error'] !== false;
}

function executableShellLines(run: string): string[] {
  const withoutComments = run
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .join('\n');
  // Join line continuations and multiline `||\n <fallback>` so exit suppression across lines is visible.
  const normalized = withoutComments
    .replace(/\\\n\s*/g, ' ')
    .replace(/\|\|\s*\n\s*/g, '|| ');
  return normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function hasIfBypass(rawIf: unknown): boolean {
  if (rawIf === undefined) return false;
  if (typeof rawIf !== 'string') return true;
  if (rawIf.trim().length === 0) return true;
  return hasConditionBypass(rawIf);
}

function stepRunMatchesBlocking(
  step: YamlRecord,
  tokens: readonly string[],
  allowShellFallback = false,
): boolean {
  if (hasBlockingContinueOnError(step)) return false;
  if (hasIfBypass(step.if)) return false;
  if (typeof step.run !== 'string') return false;
  const lines = executableShellLines(step.run);
  if (lines.length === 0) return false;
  const joined = lines.join('\n');
  if (!allowShellFallback && /\bset\s+\+[A-Za-z]*e\b/.test(joined)) return false;
  for (const token of tokens) {
    if (!joined.includes(token)) return false;
    if (!allowShellFallback) {
      // Also ensure the executable line(s) carrying the token do not neutralize its exit code.
      const matchingLines = lines.filter((line) => line.includes(token));
      if (matchingLines.some((line) => SHELL_EXIT_BYPASS_RE.test(line))) return false;
    }
  }
  if (!allowShellFallback && lines.length === 1 && SHELL_EXIT_BYPASS_RE.test(lines[0])) {
    return false;
  }
  return true;
}

function classifyConcurrencyGroup(group: string): ConcurrencyClassification | 'unclassified' {
  if (
    group === 'pages-deploy' ||
    group === 'generated-carriers-main' ||
    group === 'refresh-test-shards-main'
  ) {
    return 'repo-wide literal';
  }
  if (
    group.includes('inputs.republish-version') ||
    group.includes('inputs.target-version') ||
    group.includes('github.event.pull_request.number')
  ) {
    return 'entity-keyed';
  }
  if (group.includes('github.ref')) return 'ref-templated';
  return 'unclassified';
}

function checkConcurrencyBlock(
  workflow: string,
  scope: string,
  raw: unknown,
  expected: ConcurrencySpec | undefined,
  findings: CiWorkflowFinding[],
): void {
  if (expected === undefined) {
    if (raw !== undefined) {
      findings.push({
        workflow,
        rule: 'F-23:concurrency-unlisted',
        message:
          `${scope} declares an unlisted concurrency block; register it in ci-workflow-policy.json`,
      });
    }
    return;
  }
  if (!isRecord(raw)) {
    findings.push({
      workflow,
      rule: 'F-23:concurrency-missing',
      message: `${scope} must declare a mapping concurrency block (group + cancel-in-progress)`,
    });
    return;
  }
  const group = raw.group;
  const cancelInProgress = raw['cancel-in-progress'];
  const queue = raw.queue;
  if (typeof group !== 'string' || group !== expected.group) {
    findings.push({
      workflow,
      rule: 'F-23:concurrency-group',
      message: `${scope} concurrency.group mismatch: expected ${
        JSON.stringify(expected.group)
      }, got ${JSON.stringify(group)}`,
    });
  } else {
    const actualClass = classifyConcurrencyGroup(group);
    if (actualClass !== expected.classification) {
      findings.push({
        workflow,
        rule: 'F-23:concurrency-class',
        message:
          `${scope} concurrency.group classification mismatch: expected ${expected.classification}, got ${actualClass}`,
      });
    }
    if (actualClass === 'repo-wide literal' && queue !== 'max') {
      findings.push({
        workflow,
        rule: 'F-23:concurrency-repo-wide-queue',
        message: `${scope} repo-wide literal concurrency group must declare queue: max`,
      });
    }
  }
  if (cancelInProgress !== expected.cancelInProgress) {
    findings.push({
      workflow,
      rule: 'F-23:concurrency-cancel',
      message: `${scope} concurrency.cancel-in-progress mismatch: expected ${
        JSON.stringify(expected.cancelInProgress)
      }, got ${JSON.stringify(cancelInProgress)}`,
    });
  }
  if (expected.queue !== undefined && queue !== expected.queue) {
    findings.push({
      workflow,
      rule: 'F-23:concurrency-queue',
      message: `${scope} concurrency.queue mismatch: expected ${
        JSON.stringify(expected.queue)
      }, got ${JSON.stringify(queue)}`,
    });
  }
}

function checkSecurityAudit(
  workflow: string,
  doc: YamlRecord,
  onBlock: YamlRecord,
  rawSource: string,
  parsedWorkflows: ReadonlyMap<string, YamlRecord>,
  spec: SecurityAuditSpec,
  findings: CiWorkflowFinding[],
): void {
  if (
    typeof doc.permissions === 'string' &&
    (doc.permissions === 'write-all' || doc.permissions === 'read-all')
  ) {
    findings.push({
      workflow,
      rule: 'F-23:security-permissions',
      message: `workflow permissions must not be ${JSON.stringify(doc.permissions)}`,
    });
  } else if (spec.allowedWorkflowPermissions) {
    if (!isRecord(doc.permissions)) {
      findings.push({
        workflow,
        rule: 'F-23:security-permissions',
        message: 'workflow must declare an explicit least-privilege permissions mapping',
      });
    } else {
      for (const [scope, level] of Object.entries(doc.permissions)) {
        if (spec.allowedWorkflowPermissions[scope] !== level) {
          findings.push({
            workflow,
            rule: 'F-23:security-permissions',
            message: `workflow permissions.${scope}=${
              JSON.stringify(level)
            } exceeds allowed policy (${JSON.stringify(spec.allowedWorkflowPermissions)})`,
          });
        }
      }
    }
  }
  if (doc.env !== undefined && referencesSecrets(JSON.stringify(doc.env))) {
    findings.push({
      workflow,
      rule: 'F-23:security-workflow-env-secrets',
      message:
        'workflow-level env must not reference secrets (confine secrets to environment-scoped jobs)',
    });
  }
  if (spec.requireWorkflowRunTarget) {
    const targetDoc = parsedWorkflows.get(spec.requireWorkflowRunTarget);
    const targetName = targetDoc && typeof targetDoc.name === 'string' ? targetDoc.name : undefined;
    const wfRun = isRecord(onBlock.workflow_run) ? onBlock.workflow_run : undefined;
    const wfRunList = asStringArray(wfRun?.workflows);
    if (!targetName || !wfRunList || !wfRunList.includes(targetName)) {
      findings.push({
        workflow,
        rule: 'F-23:security-workflow-run-target',
        message: `on.workflow_run.workflows must match ${spec.requireWorkflowRunTarget} name ${
          JSON.stringify(targetName)
        }; got ${JSON.stringify(wfRunList)}`,
      });
    }
  }

  const jobs = isRecord(doc.jobs) ? doc.jobs : {};
  for (const [jobName, rawJob] of Object.entries(jobs)) {
    if (!isRecord(rawJob)) continue;
    if (
      typeof rawJob.permissions === 'string' &&
      (rawJob.permissions === 'write-all' || rawJob.permissions === 'read-all')
    ) {
      findings.push({
        workflow,
        rule: 'F-23:security-permissions',
        message: `jobs.${jobName}.permissions must not be ${JSON.stringify(rawJob.permissions)}`,
      });
    } else if (spec.forbidJobWriteScopes && isRecord(rawJob.permissions)) {
      for (const scope of spec.forbidJobWriteScopes) {
        if (rawJob.permissions[scope] === 'write') {
          findings.push({
            workflow,
            rule: 'F-23:security-permissions',
            message: `jobs.${jobName}.permissions.${scope} must not be 'write'`,
          });
        }
      }
    }
    if (rawJob.secrets === 'inherit') {
      findings.push({
        workflow,
        rule: 'F-23:security-secrets-inherit',
        message: `jobs.${jobName} must not use secrets: inherit`,
      });
    }
    if (spec.requireShaPinnedActions && typeof rawJob.uses === 'string') {
      if (!/@[0-9a-f]{40}$/.test(rawJob.uses)) {
        findings.push({
          workflow,
          rule: 'F-23:security-sha-pin',
          message:
            `jobs.${jobName}.uses reusable workflow must be pinned to a 40-char commit SHA: ${rawJob.uses}`,
        });
      }
    }
    const jobText = JSON.stringify(rawJob);
    if (spec.requireEnvironmentForSecrets) {
      const usesSecrets = referencesSecrets(jobText) || 'secrets' in rawJob;
      const hasEnv = rawJob.environment === spec.requireEnvironmentForSecrets;
      if (usesSecrets !== hasEnv) {
        findings.push({
          workflow,
          rule: 'F-23:security-env',
          message:
            `jobs.${jobName} secrets usage (${usesSecrets}) must match environment: ${spec.requireEnvironmentForSecrets} (${hasEnv})`,
        });
      }
    }
    const hasWorkflowDispatchTrigger = 'workflow_dispatch' in onBlock;
    const conjunctionTerms = exactConjunctionTerms(rawJob.if);
    // A job is immune to workflow_dispatch ONLY if its `if` is a pure `&&` conjunction containing
    // an exact unnegated `github.event_name == 'workflow_run'` or `github.event_name == 'schedule'`.
    const strictlyNonDispatchJob = conjunctionTerms !== null &&
      (conjunctionTerms.includes("github.event_name == 'workflow_run'") ||
        conjunctionTerms.includes("github.event_name == 'schedule'"));
    const reachableByDispatch = hasWorkflowDispatchTrigger && !strictlyNonDispatchJob;
    if (spec.requireMainRefOnly && reachableByDispatch) {
      if (
        conjunctionTerms === null ||
        !conjunctionTerms.includes("github.ref == 'refs/heads/main'")
      ) {
        findings.push({
          workflow,
          rule: 'F-23:security-main-ref',
          message:
            `jobs.${jobName}.if is reachable by workflow_dispatch and must be a pure '&&' conjunction containing exact unnegated github.ref == 'refs/heads/main'`,
        });
      }
    }

    const steps = Array.isArray(rawJob.steps) ? rawJob.steps : [];
    for (const [index, rawStep] of steps.entries()) {
      if (!isRecord(rawStep)) continue;
      if (spec.forbidWorkingDirectory && 'working-directory' in rawStep) {
        findings.push({
          workflow,
          rule: 'F-23:security-workdir',
          message: `jobs.${jobName}.steps[${index}] must not set working-directory`,
        });
      }
      if (spec.requireShaPinnedActions && typeof rawStep.uses === 'string') {
        if (!/@[0-9a-f]{40}$/.test(rawStep.uses)) {
          findings.push({
            workflow,
            rule: 'F-23:security-sha-pin',
            message:
              `jobs.${jobName}.steps[${index}] action must be pinned to a 40-char commit SHA: ${rawStep.uses}`,
          });
        }
      }
      const withBlock = isRecord(rawStep.with) ? rawStep.with : undefined;
      const isCheckout = typeof rawStep.uses === 'string' &&
        rawStep.uses.startsWith('actions/checkout@');
      if (spec.requirePersistCredentialsFalse && isCheckout) {
        if (withBlock?.['persist-credentials'] !== false) {
          findings.push({
            workflow,
            rule: 'F-23:security-persist-credentials',
            message: `jobs.${jobName}.steps[${index}] checkout must set persist-credentials: false`,
          });
        }
      }
      if (spec.requireMainRefOnly && isCheckout) {
        if (reachableByDispatch) {
          if (withBlock?.ref !== 'main') {
            findings.push({
              workflow,
              rule: 'F-23:security-main-ref',
              message:
                `jobs.${jobName}.steps[${index}] workflow_dispatch-reachable checkout must explicitly set with.ref: main, got ${
                  JSON.stringify(withBlock?.ref)
                }`,
            });
          }
        } else if (withBlock && 'ref' in withBlock && withBlock.ref !== 'main') {
          findings.push({
            workflow,
            rule: 'F-23:security-main-ref',
            message: `jobs.${jobName}.steps[${index}] checkout ref must be main, got ${
              JSON.stringify(withBlock.ref)
            }`,
          });
        }
      }
    }
  }
  for (const token of spec.forbiddenTokens ?? []) {
    if (rawSource.includes(token)) {
      findings.push({
        workflow,
        rule: 'F-23:security-forbidden-token',
        message: `workflow contains forbidden token ${JSON.stringify(token)}`,
      });
    }
  }
}

/** Pure workflow-collection auditor for fast unit and seeded negative-control testing. */
export function auditWorkflowCollection(
  workflows: ReadonlyMap<string, string>,
  policy: CiWorkflowPolicy,
): CiWorkflowFinding[] {
  const findings: CiWorkflowFinding[] = [];
  const registeredNames = new Set(Object.keys(policy.workflows));

  for (const name of [...workflows.keys()].sort()) {
    if (!registeredNames.has(name)) {
      findings.push({
        workflow: name,
        rule: 'F-23:unlisted-workflow',
        message: `workflow .github/workflows/${name} is not registered in ci-workflow-policy.json`,
      });
    }
  }
  for (const name of [...registeredNames].sort()) {
    if (!workflows.has(name)) {
      findings.push({
        workflow: name,
        rule: 'F-23:missing-workflow',
        message: `registered workflow .github/workflows/${name} does not exist`,
      });
    }
  }

  // Parse all registered workflows up front so cross-workflow checks (e.g. docs-checks -> pages.yml) work.
  const parsedWorkflows = new Map<string, YamlRecord>();
  for (
    const [name] of Object.entries(policy.workflows).sort(([a], [b]) => a.localeCompare(b))
  ) {
    const source = workflows.get(name);
    if (source === undefined) continue;
    let parsed: unknown;
    try {
      parsed = parseYaml(source);
    } catch (error) {
      findings.push({
        workflow: name,
        rule: 'F-23:yaml-parse',
        message: `invalid YAML: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    if (!isRecord(parsed)) {
      findings.push({
        workflow: name,
        rule: 'F-23:yaml-root',
        message: 'workflow root must be a YAML mapping',
      });
      continue;
    }
    parsedWorkflows.set(name, parsed);
  }

  for (
    const [name, spec] of Object.entries(policy.workflows).sort(([a], [b]) => a.localeCompare(b))
  ) {
    const source = workflows.get(name);
    const parsed = parsedWorkflows.get(name);
    if (source === undefined || parsed === undefined) continue;

    const onBlock = extractOnEvents(parsed.on);
    if (onBlock === null) {
      findings.push({
        workflow: name,
        rule: 'F-23:yaml-on',
        message: 'workflow must declare a valid `on` trigger (string, array, or mapping)',
      });
      continue;
    }
    const jobs = isRecord(parsed.jobs) ? parsed.jobs : {};

    // 1. Forbidden trigger events
    for (const event of spec.forbidEvents ?? []) {
      if (event in onBlock) {
        findings.push({
          workflow: name,
          rule: 'F-23:forbidden-event',
          message: `trigger event '${event}' is forbidden by policy`,
        });
      }
    }

    // 1b. Required schedule cron
    if (spec.requireScheduleCron) {
      const schedule = Array.isArray(onBlock.schedule) ? onBlock.schedule : [];
      const hasCron = schedule.some(
        (entry) =>
          isRecord(entry) &&
          typeof entry.cron === 'string' &&
          /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(entry.cron.trim()),
      );
      if (!hasCron) {
        findings.push({
          workflow: name,
          rule: 'F-23:schedule-cron',
          message: 'workflow must declare a valid 5-field on.schedule cron trigger',
        });
      }
    }

    // 2. Push branch parity
    if (spec.pushBranches !== undefined) {
      const pushEvent = onBlock.push;
      const actualBranches = isRecord(pushEvent) ? asStringArray(pushEvent.branches) : undefined;
      if (JSON.stringify(actualBranches) !== JSON.stringify(spec.pushBranches)) {
        findings.push({
          workflow: name,
          rule: 'F-23:push-branches',
          message: `on.push.branches mismatch: expected ${JSON.stringify(spec.pushBranches)}, got ${
            JSON.stringify(actualBranches)
          }`,
        });
      }
    }

    // 3. Concurrency contracts (workflow + every job)
    checkConcurrencyBlock(
      name,
      'workflow',
      parsed.concurrency,
      spec.concurrency.workflow,
      findings,
    );
    const jobConcurrencySpecs = spec.concurrency.jobs ?? {};
    const allJobNames = new Set([...Object.keys(jobs), ...Object.keys(jobConcurrencySpecs)]);
    for (const jobName of [...allJobNames].sort()) {
      const jobObj = jobs[jobName];
      const expectedJobConcurrency = jobConcurrencySpecs[jobName];
      if (!isRecord(jobObj)) {
        if (expectedJobConcurrency !== undefined) {
          findings.push({
            workflow: name,
            rule: 'F-23:missing-job',
            message: `jobs.${jobName} missing (expected concurrency contract)`,
          });
        }
        continue;
      }
      checkConcurrencyBlock(
        name,
        `jobs.${jobName}`,
        jobObj.concurrency,
        expectedJobConcurrency,
        findings,
      );
    }

    // 4. PR policy (ready_for_review, main/next branch parity, paths + push parity, draft guards, complete job accounting)
    if (spec.prPolicy) {
      const prEvent = onBlock.pull_request;
      if (prEvent === undefined) {
        findings.push({
          workflow: name,
          rule: 'F-23:missing-pull-request',
          message: 'policy expects on.pull_request trigger',
        });
      } else {
        const prRecord = isRecord(prEvent) ? prEvent : {};
        const prTypes = asStringArray(prRecord.types);
        if (spec.prPolicy.requireReadyForReview) {
          if (!prTypes || !prTypes.includes('ready_for_review')) {
            findings.push({
              workflow: name,
              rule: 'F-23:ready-for-review',
              message:
                "on.pull_request.types must include 'ready_for_review' alongside draft gating",
            });
          }
        }
        if (spec.prPolicy.expectedBranches === 'all') {
          if ('branches' in prRecord || 'branches-ignore' in prRecord) {
            findings.push({
              workflow: name,
              rule: 'F-23:pr-branch-parity',
              message:
                'on.pull_request must admit all base branches (no branches or branches-ignore filter)',
            });
          }
        } else {
          const actual = asStringArray(prRecord.branches);
          if (JSON.stringify(actual) !== JSON.stringify(spec.prPolicy.expectedBranches)) {
            findings.push({
              workflow: name,
              rule: 'F-23:pr-branch-parity',
              message: `on.pull_request.branches mismatch: expected ${
                JSON.stringify(spec.prPolicy.expectedBranches)
              }, got ${JSON.stringify(actual)}`,
            });
          }
        }
        const prPaths = asStringArray(prRecord.paths);
        if (spec.prPolicy.requirePathsFilter) {
          if (!prPaths || prPaths.length === 0) {
            findings.push({
              workflow: name,
              rule: 'F-23:pr-paths-filter',
              message: 'on.pull_request must declare a non-empty paths filter',
            });
          }
        }
        if (spec.prPolicy.requirePushPathsParity) {
          const pushRecord = isRecord(onBlock.push) ? onBlock.push : {};
          const pushPaths = asStringArray(pushRecord.paths);
          if (
            !pushPaths || pushPaths.length === 0 ||
            JSON.stringify(pushPaths) !== JSON.stringify(prPaths)
          ) {
            findings.push({
              workflow: name,
              rule: 'F-23:push-paths-parity',
              message: 'on.push.paths must be non-empty and match on.pull_request.paths',
            });
          }
        }
      }

      const accountedJobs = new Set<string>([
        ...spec.prPolicy.draftGuardJobs,
        ...(spec.prPolicy.delegatedToClassifyJobs ?? []),
        ...(spec.prPolicy.nonPrOnlyJobs ?? []),
      ]);
      for (const jobName of Object.keys(jobs).sort()) {
        if (!accountedJobs.has(jobName)) {
          findings.push({
            workflow: name,
            rule: 'F-23:unguarded-pr-job',
            message:
              `jobs.${jobName} is not registered in prPolicy (draftGuardJobs / delegatedToClassifyJobs / nonPrOnlyJobs)`,
          });
        }
      }

      for (const jobName of spec.prPolicy.draftGuardJobs) {
        const jobObj = jobs[jobName];
        if (!isRecord(jobObj)) {
          findings.push({
            workflow: name,
            rule: 'F-23:missing-job',
            message: `draft-guarded job jobs.${jobName} does not exist`,
          });
          continue;
        }
        const jobIf = typeof jobObj.if === 'string' ? jobObj.if : '';
        if (
          !jobIf.includes('github.event.pull_request.draft == false') || hasConditionBypass(jobIf)
        ) {
          findings.push({
            workflow: name,
            rule: 'F-23:draft-guard',
            message:
              `jobs.${jobName}.if must guard against draft PRs (github.event.pull_request.draft == false) without bypass`,
          });
        }
      }

      for (const jobName of spec.prPolicy.delegatedToClassifyJobs ?? []) {
        const jobObj = jobs[jobName];
        if (!isRecord(jobObj)) {
          findings.push({
            workflow: name,
            rule: 'F-23:missing-job',
            message: `classify-delegated job jobs.${jobName} does not exist`,
          });
          continue;
        }
        const jobIf = typeof jobObj.if === 'string' ? jobObj.if : '';
        if (!jobIf.includes("needs.classify.result != 'skipped'") || hasConditionBypass(jobIf)) {
          findings.push({
            workflow: name,
            rule: 'F-23:classify-draft-delegation',
            message:
              `jobs.${jobName}.if must gate on needs.classify.result != 'skipped' without bypass`,
          });
        }
      }

      const nonPrSet = new Set(spec.prPolicy.nonPrOnlyJobs ?? []);
      const isExcludedFromPr = (jobName: string, seen = new Set<string>()): boolean => {
        if (seen.has(jobName)) return false;
        seen.add(jobName);
        const jobObj = jobs[jobName];
        if (!isRecord(jobObj)) return false;
        const jobIf = typeof jobObj.if === 'string' ? jobObj.if : '';
        if (jobIf.includes("github.event_name != 'pull_request'") && !hasConditionBypass(jobIf)) {
          return true;
        }
        if (jobIf.length === 0) {
          const needs = asNeedsArray(jobObj.needs);
          return needs.length > 0 &&
            needs.some((n) => nonPrSet.has(n) && isExcludedFromPr(n, seen));
        }
        return false;
      };
      for (const jobName of spec.prPolicy.nonPrOnlyJobs ?? []) {
        if (!isRecord(jobs[jobName])) {
          findings.push({
            workflow: name,
            rule: 'F-23:missing-job',
            message: `non-PR job jobs.${jobName} does not exist`,
          });
          continue;
        }
        if (!isExcludedFromPr(jobName)) {
          findings.push({
            workflow: name,
            rule: 'F-23:non-pr-job-guard',
            message:
              `jobs.${jobName} is listed in nonPrOnlyJobs and must exclude pull_request events without bypass`,
          });
        }
      }
    }

    // 5. Fail-closed classify output guards
    for (const guard of spec.failClosedClassifyOutputs ?? []) {
      const jobObj = jobs[guard.job];
      if (!isRecord(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:missing-job',
          message: `fail-closed guard job jobs.${guard.job} does not exist`,
        });
        continue;
      }
      const envObj = isRecord(jobObj.env) ? jobObj.env : {};
      const expr = typeof envObj[guard.envVar] === 'string' ? envObj[guard.envVar] as string : '';
      const disjunctionRe = new RegExp(
        `needs\\.classify\\.result\\s*!=\\s*'success'\\s*\\|\\|[\\s\\S]*?needs\\.classify\\.outputs\\.${
          escapeRegExp(guard.output)
        }\\s*!=\\s*'false'`,
      );
      const hasDisjunction = disjunctionRe.test(expr) && !expr.includes('&&');
      if (!hasDisjunction || hasConditionBypass(expr)) {
        findings.push({
          workflow: name,
          rule: 'F-23:fail-closed-classify',
          message:
            `jobs.${guard.job}.env.${guard.envVar} must fail closed via '||' disjunction without '&&' or bypass (require needs.classify.result != 'success' || ... needs.classify.outputs.${guard.output} != 'false'); got ${
              JSON.stringify(expr)
            }`,
        });
      }
    }

    // 5b. Forbidden continue-on-error on authoritative jobs
    for (const jobName of spec.forbidContinueOnErrorJobs ?? []) {
      const jobObj = jobs[jobName];
      if (!isRecord(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:missing-job',
          message: `authoritative job jobs.${jobName} does not exist`,
        });
        continue;
      }
      if (hasBlockingContinueOnError(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:job-continue-on-error',
          message: `jobs.${jobName} must not set continue-on-error (got ${
            JSON.stringify(jobObj['continue-on-error'])
          })`,
        });
      }
    }

    // 5c. Forbidden job `if:` (e.g. post-deploy / post-publish jobs gated strictly by `needs`)
    for (const jobName of spec.forbidJobIf ?? []) {
      const jobObj = jobs[jobName];
      if (!isRecord(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:missing-job',
          message: `jobs.${jobName} does not exist`,
        });
        continue;
      }
      if ('if' in jobObj) {
        findings.push({
          workflow: name,
          rule: 'F-23:forbid-job-if',
          message: `jobs.${jobName} must not declare an if: override (got ${
            JSON.stringify(jobObj.if)
          })`,
        });
      }
    }

    // 5d. Required job `needs`
    for (const [jobName, requiredNeeds] of Object.entries(spec.requiredJobNeeds ?? {})) {
      const jobObj = jobs[jobName];
      if (!isRecord(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:missing-job',
          message: `jobs.${jobName} does not exist`,
        });
        continue;
      }
      const actualNeeds = new Set(asNeedsArray(jobObj.needs));
      for (const needed of requiredNeeds) {
        if (!actualNeeds.has(needed)) {
          findings.push({
            workflow: name,
            rule: 'F-23:job-needs',
            message: `jobs.${jobName}.needs must include ${JSON.stringify(needed)}`,
          });
        }
      }
    }

    // 6. Required job `if` tokens (with bypass rejection)
    for (const [jobName, tokens] of Object.entries(spec.requiredJobIfTokens ?? {})) {
      const jobObj = jobs[jobName];
      const jobIf = isRecord(jobObj) && typeof jobObj.if === 'string' ? jobObj.if : '';
      if (hasConditionBypass(jobIf)) {
        findings.push({
          workflow: name,
          rule: 'F-23:job-if-bypass',
          message: `jobs.${jobName}.if contains a tautology or contradiction bypass: ${
            JSON.stringify(jobIf)
          }`,
        });
        continue;
      }
      for (const token of tokens) {
        if (!jobIf.includes(token)) {
          findings.push({
            workflow: name,
            rule: 'F-23:job-if-contract',
            message: `jobs.${jobName}.if missing required token ${JSON.stringify(token)}`,
          });
        }
      }
    }

    // 6b. Required job matrix axes
    for (const [jobName, axes] of Object.entries(spec.requiredJobMatrix ?? {})) {
      const jobObj = jobs[jobName];
      const strategy = isRecord(jobObj) && isRecord(jobObj.strategy) ? jobObj.strategy : undefined;
      const matrix = strategy && isRecord(strategy.matrix) ? strategy.matrix : undefined;
      for (const [axis, expectedValues] of Object.entries(axes)) {
        const actualValues = matrix ? asStringArray(matrix[axis]) : undefined;
        if (JSON.stringify(actualValues) !== JSON.stringify(expectedValues)) {
          findings.push({
            workflow: name,
            rule: 'F-23:job-matrix',
            message: `jobs.${jobName}.strategy.matrix.${axis} mismatch: expected ${
              JSON.stringify(expectedValues)
            }, got ${JSON.stringify(actualValues)}`,
          });
        }
      }
    }

    // 7. Required job timeouts
    for (const [jobName, timeout] of Object.entries(spec.requiredJobTimeouts ?? {})) {
      const jobObj = jobs[jobName];
      const actual = isRecord(jobObj) ? jobObj['timeout-minutes'] : undefined;
      if (typeof actual !== 'number' || !Number.isSafeInteger(actual) || actual <= 0) {
        findings.push({
          workflow: name,
          rule: 'F-23:job-timeout',
          message: `jobs.${jobName} must set a finite positive timeout-minutes`,
        });
      } else if (timeout.exact !== undefined && actual !== timeout.exact) {
        findings.push({
          workflow: name,
          rule: 'F-23:job-timeout',
          message: `jobs.${jobName} timeout-minutes must be ${timeout.exact}, got ${actual}`,
        });
      } else if (timeout.min !== undefined && actual < timeout.min) {
        findings.push({
          workflow: name,
          rule: 'F-23:job-timeout',
          message: `jobs.${jobName} timeout-minutes must be >= ${timeout.min}, got ${actual}`,
        });
      }
    }

    // 8. Required step ordering inside a job (comment-stripped, exit-bypass-hardened)
    for (const [jobName, expectedTokens] of Object.entries(spec.requiredStepOrdering ?? {})) {
      const jobObj = jobs[jobName];
      if (!isRecord(jobObj) || !Array.isArray(jobObj.steps)) {
        findings.push({
          workflow: name,
          rule: 'F-23:step-ordering',
          message: `jobs.${jobName} missing steps array`,
        });
        continue;
      }
      if (hasBlockingContinueOnError(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:step-ordering',
          message: `jobs.${jobName} must not set continue-on-error`,
        });
      }
      let prevIndex = -1;
      for (const token of expectedTokens) {
        const stepIndex = jobObj.steps.findIndex((step) =>
          isRecord(step) && stepRunMatchesBlocking(step, [token])
        );
        if (stepIndex < 0) {
          findings.push({
            workflow: name,
            rule: 'F-23:step-ordering',
            message: `jobs.${jobName} missing blocking, unbypassed step containing ${
              JSON.stringify(token)
            }`,
          });
        } else if (stepIndex <= prevIndex) {
          findings.push({
            workflow: name,
            rule: 'F-23:step-ordering',
            message: `jobs.${jobName} step ${
              JSON.stringify(token)
            } must execute after previous required step`,
          });
        } else {
          prevIndex = stepIndex;
        }
      }
    }

    // 8b. Structured required job step contracts
    for (const [jobName, stepSpecs] of Object.entries(spec.requiredJobSteps ?? {})) {
      const jobObj = jobs[jobName];
      if (!isRecord(jobObj) || !Array.isArray(jobObj.steps)) {
        findings.push({
          workflow: name,
          rule: 'F-23:required-step',
          message: `jobs.${jobName} missing steps array`,
        });
        continue;
      }
      for (const stepSpec of stepSpecs) {
        const matched = jobObj.steps.some((rawStep) => {
          if (!isRecord(rawStep)) return false;
          if (!stepSpec.allowContinueOnError && hasBlockingContinueOnError(rawStep)) return false;
          if (hasIfBypass(rawStep.if)) return false;
          const stepIf = typeof rawStep.if === 'string' ? rawStep.if.trim() : '';
          if (stepSpec.workingDirectory !== undefined) {
            if (rawStep['working-directory'] !== stepSpec.workingDirectory) return false;
          }
          if (stepSpec.usesPrefix !== undefined) {
            if (typeof rawStep.uses !== 'string' || !rawStep.uses.startsWith(stepSpec.usesPrefix)) {
              return false;
            }
          }
          if (stepSpec.withEquals !== undefined) {
            const withObj = isRecord(rawStep.with) ? rawStep.with : {};
            for (const [k, v] of Object.entries(stepSpec.withEquals)) {
              if (JSON.stringify(withObj[k]) !== JSON.stringify(v)) return false;
            }
          }
          if (stepSpec.requireIfTokens !== undefined) {
            for (const token of stepSpec.requireIfTokens) {
              if (!stepIf.includes(token)) return false;
            }
          }
          if (stepSpec.requireIfRegexes !== undefined) {
            for (const pattern of stepSpec.requireIfRegexes) {
              if (!new RegExp(pattern).test(stepIf)) return false;
            }
          }
          if (stepSpec.runIncludes !== undefined) {
            if (
              !stepRunMatchesBlocking(rawStep, stepSpec.runIncludes, stepSpec.allowShellFallback)
            ) {
              return false;
            }
          }
          return true;
        });
        if (!matched) {
          findings.push({
            workflow: name,
            rule: 'F-23:required-step',
            message: `jobs.${jobName} missing required blocking step contract: ${stepSpec.label}`,
          });
        }
      }
    }

    // 9. Required parsed job-level tokens (comment-immune: checks parsed YAML AST JSON, never raw text)
    for (const [jobName, tokens] of Object.entries(spec.requiredParsedJobTokens ?? {})) {
      const jobObj = jobs[jobName];
      if (!isRecord(jobObj)) {
        findings.push({
          workflow: name,
          rule: 'F-23:missing-job',
          message: `jobs.${jobName} does not exist`,
        });
        continue;
      }
      const parsedJson = JSON.stringify(jobObj);
      for (const token of tokens) {
        if (!parsedJson.includes(token)) {
          findings.push({
            workflow: name,
            rule: 'F-23:job-token',
            message: `jobs.${jobName} parsed YAML missing required contract token ${
              JSON.stringify(token)
            }`,
          });
        }
      }
    }

    // 10. Private-check security audit (e.g. docs-checks.yml)
    if (spec.securityAudit) {
      checkSecurityAudit(
        name,
        parsed,
        onBlock,
        source,
        parsedWorkflows,
        spec.securityAudit,
        findings,
      );
    }
  }

  return findings;
}

/** Audit `.github/workflows/*.yml` in a repository root against the checked-in policy manifest. */
export async function checkCiWorkflows(
  rootDir: string,
  options: { policyPath?: string } = {},
): Promise<CiWorkflowAuditReport> {
  const policyPath = options.policyPath ??
    join(rootDir, '.llm/tools/fitness/ci-workflow-policy.json');
  const policy = JSON.parse(await Deno.readTextFile(policyPath)) as CiWorkflowPolicy;
  if (policy.schemaVersion !== 1 || !isRecord(policy.workflows)) {
    throw new Error(`${policyPath}: invalid ci-workflow-policy schema`);
  }

  const workflowsDir = join(rootDir, '.github/workflows');
  const workflows = new Map<string, string>();
  for await (const entry of Deno.readDir(workflowsDir)) {
    if (entry.isFile && (entry.name.endsWith('.yml') || entry.name.endsWith('.yaml'))) {
      workflows.set(entry.name, await Deno.readTextFile(join(workflowsDir, entry.name)));
    }
  }

  const findings = auditWorkflowCollection(workflows, policy);
  return {
    gate: 'F-23',
    ok: findings.length === 0,
    workflowsChecked: workflows.size,
    findings,
  };
}

if (import.meta.main) {
  const pretty = Deno.args.includes('--pretty');
  const report = await checkCiWorkflows(Deno.cwd());
  if (pretty) {
    console.log(
      `F-23 CI workflow hygiene: ${
        report.ok ? 'PASS' : 'FAIL'
      } (workflows=${report.workflowsChecked}, findings=${report.findings.length})`,
    );
    for (const finding of report.findings) {
      console.log(`  [${finding.rule}] ${finding.workflow}: ${finding.message}`);
    }
  } else {
    console.log(JSON.stringify(report));
  }
  Deno.exit(report.ok ? 0 : 1);
}
