/**
 * Read-only viewer for the repository's model-routing policy. It reads `.harness/harness.toml`,
 * follows `[extensions.model-routing].policy`, and prints the roles, tasks and review rules. The
 * same Markdown is the generated summary in `.llm/harness/workflow/lane-policy.md`, which a parity
 * test checks.
 */

import {
  loadRoutingPolicy,
  type RoleStep,
  type RoutingPolicy,
} from '../../config/routing-document.ts';
import { normalizeTaskArguments } from '../../lib/task-arguments.ts';

const USAGE = 'Usage: deno task agentic:matrix [--role <role> | --task <task>] [--json]';

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function modelName(policy: RoutingPolicy, key: string, condition?: string): string {
  const model = policy.models[key];
  const id = model.id === undefined ? `latest \`${model.latest}\`` : `\`${model.id}\``;
  return `${capitalize(key)} (${id}${condition === 'on-pace' ? ', only while on pace' : ''})`;
}

function stepName(policy: RoutingPolicy, step: RoleStep): string {
  return typeof step === 'string'
    ? modelName(policy, step)
    : modelName(policy, step.model, step.when);
}

function roleLine(policy: RoutingPolicy, role: string): string {
  const chain = policy.roles[role].map((step) => stepName(policy, step)).join(', then ');
  return `- \`${role}\`: ${chain}.`;
}

const TASK_LABELS: Readonly<Record<string, string>> = {
  build: 'build',
  review: 'first review',
  iterate: 'iterate',
  finalReview: 'final review',
};

function taskLine(policy: RoutingPolicy, name: string): string {
  const task = policy.tasks[name] as Readonly<Record<string, string | undefined>>;
  const parts = Object.entries(TASK_LABELS).filter(([key]) => task[key] !== undefined)
    .map(([key, label]) => `${label} \`${task[key]}\``);
  return `- \`${name}\`: ${parts.join('; ')}.`;
}

/** Renders the policy as Markdown: roles, tasks, review rules, subscriptions and overrides. */
export function renderRoutingSummary(policy: RoutingPolicy): string {
  const { review, override, openrouter } = policy;
  const noBlock = review.neverBlockSolelyOn.map(capitalize).join(', ');
  return [
    '**Roles** (ordered chains; unavailable models are skipped)',
    '',
    ...Object.keys(policy.roles).map((role) => roleLine(policy, role)),
    '',
    '**Tasks** (`default` applies unless a task is named)',
    '',
    ...Object.keys(policy.tasks).map((name) => taskLine(policy, name)),
    '',
    '**Review**',
    '',
    `- First review: ${review.firstReview}. It comes from a different family than the builder ` +
    'that actually ran; when the role has no such model, the dispatch is refused, never ' +
    'downgraded.',
    `- Iteration: only \`${review.iterativeRole}\` iterates, always after a non-iterative ` +
    `review, for at most ${review.maxIterativeRounds} rounds.`,
    `- Escalation: at ${review.escalateAtRounds} total review rounds, notify the owner and ` +
    'propose a wrap-up.',
    `- Never block a PR solely on ${noBlock}.`,
    '',
    '**Subscriptions** (in this order; serving provider, quota and pace are discovered live)',
    '',
    `${policy.subscriptions.map((name) => `\`${name}\``).join(' → ')}. OpenRouter is ` +
    `${openrouter.lastResort ? 'the last resort' : 'not a last resort'} and ` +
    `${openrouter.allowHeavyPriced ? 'may' : 'never'} serve${
      openrouter.allowHeavyPriced ? '' : 's'
    } heavy-priced models.`,
    '',
    '**Overrides**',
    '',
    `- Scopes: ${override.scopes.map((scope) => `\`${scope}\``).join(', ') || 'none'}; ` +
    `${override.autoApprove ? 'auto-approved' : 'each waits for owner approval'}; evidence ` +
    `goes in the \`${override.evidence}\`.`,
    `- Locked, never overridden: ${override.locked.map((path) => `\`${path}\``).join(', ')}.`,
  ].join('\n');
}

function main(): number {
  let args: string[];
  try {
    args = normalizeTaskArguments(Deno.args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 3;
  }
  let role: string | undefined;
  let task: string | undefined;
  let json = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    const value = args[index + 1];
    if (arg === '--json') json = true;
    else if (arg === '--role' && value !== undefined && task === undefined) role = args[++index];
    else if (arg === '--task' && value !== undefined && role === undefined) task = args[++index];
    else {
      console.error(USAGE);
      return 3;
    }
  }
  let policy: RoutingPolicy;
  try {
    policy = loadRoutingPolicy().policy;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 5;
  }
  if (role !== undefined && !Object.hasOwn(policy.roles, role)) {
    console.error(`Unknown role "${role}". Roles: ${Object.keys(policy.roles).join(', ')}.`);
    return 3;
  }
  if (task !== undefined && !Object.hasOwn(policy.tasks, task)) {
    console.error(`Unknown task "${task}". Tasks: ${Object.keys(policy.tasks).join(', ')}.`);
    return 3;
  }
  if (json) {
    const selected = role !== undefined
      ? { role, chain: policy.roles[role] }
      : task !== undefined
      ? { task, roles: policy.tasks[task] }
      : policy;
    console.log(JSON.stringify(selected, null, 2));
  } else if (role !== undefined) console.log(roleLine(policy, role));
  else if (task !== undefined) console.log(taskLine(policy, task));
  else console.log(renderRoutingSummary(policy));
  return 0;
}

if (import.meta.main) Deno.exitCode = main();
