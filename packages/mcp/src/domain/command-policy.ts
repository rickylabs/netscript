/** Decision tier for a CLI command evaluated by the MCP command policy. */
export type CommandPolicyTier = 'allow' | 'confirm' | 'deny';

/**
 * Strict Cliffy-aligned token grammar for conditional allow rules.
 *
 * Any `--` terminator, unrecognized option, negated boolean flag, or unexpected
 * positional argument fails the matcher so evaluation falls through to a safer
 * tier (for example `confirm` or `default_deny`).
 */
export interface CommandPolicyArgMatcher {
  /** Exact first token required immediately after `prefix` (for example `'status'`). */
  readonly firstToken?: string;
  /** Exact standalone boolean flag required among recognized options (for example `'--verify'`). */
  readonly requireFlag?: string;
  /** Exact allowlisted options that consume the immediately following token as a value. */
  readonly valueOptions: readonly string[];
  /** Exact allowlisted standalone boolean flags. */
  readonly booleanOptions: readonly string[];
}

/** One named command-path prefix rule. */
export interface CommandPolicyRule {
  /** Stable rule name rendered in decisions. */
  readonly name: string;
  /** Command tokens matched from the beginning of a path. */
  readonly prefix: readonly string[];
  /** Optional strict trailing-argument matcher for conditional allow rules. */
  readonly argMatcher?: CommandPolicyArgMatcher;
}

/** Three-tier command policy; `deny` wins unconditionally, ties resolve to `confirm`, unmatched paths deny. */
export interface CommandPolicy {
  /** Explicitly permitted read-only or safe command prefixes. */
  readonly allow: readonly CommandPolicyRule[];
  /** Mutating command prefixes requiring cryptographic human approval. */
  readonly confirm?: readonly CommandPolicyRule[];
  /** Explicitly forbidden destructive or interactive command prefixes. */
  readonly deny: readonly CommandPolicyRule[];
}

/** Auditable result of evaluating one normalized command path. */
export interface CommandPolicyDecision {
  /** Winning policy tier. */
  readonly tier: CommandPolicyTier;
  /** True only when `tier === 'allow'`. */
  readonly allowed: boolean;
  /** True only when `tier === 'confirm'`. */
  readonly requiresConfirmation: boolean;
  /** Stable matching rule name or `'default_deny'`. */
  readonly rule: string;
}

const rule = (
  name: string,
  prefix: readonly string[],
  argMatcher?: CommandPolicyArgMatcher,
): CommandPolicyRule =>
  Object.freeze({
    name,
    prefix: Object.freeze([...prefix]),
    ...(argMatcher
      ? {
        argMatcher: Object.freeze({
          ...(argMatcher.firstToken !== undefined ? { firstToken: argMatcher.firstToken } : {}),
          ...(argMatcher.requireFlag !== undefined ? { requireFlag: argMatcher.requireFlag } : {}),
          valueOptions: Object.freeze([...argMatcher.valueOptions]),
          booleanOptions: Object.freeze([...argMatcher.booleanOptions]),
        }),
      }
      : {}),
  });

/** Canonical three-tier default policy for NetScript CLI execution across MCP and governed dispatch. */
export const DEFAULT_COMMAND_POLICY: CommandPolicy = Object.freeze({
  allow: Object.freeze([
    rule('allow_db_list', ['db', 'list']),
    rule('allow_db_plan', ['db', 'plan']),
    rule('allow_db_check', ['db', 'check']),
    rule('allow_db_status', ['db', 'status']),
    rule('allow_db_doctor', ['db', 'doctor']),
    rule('allow_db_sync_status', ['db', 'sync'], {
      firstToken: 'status',
      valueOptions: ['--db', '--target', '--project-root'],
      booleanOptions: ['--json'],
    }),
    rule('allow_plugin_db_emit_verify', ['plugin', 'db', 'emit'], {
      requireFlag: '--verify',
      valueOptions: ['--plugin', '--dialect', '--emission'],
      booleanOptions: ['--verify', '--json'],
    }),
    rule('allow_generate', ['generate']),
    rule('allow_contract', ['contract']),
    rule('allow_service_list', ['service', 'list']),
    rule('allow_plugin_install', ['plugin', 'install']),
    rule('allow_plugin_list', ['plugin', 'list']),
    rule('allow_plugin_sync', ['plugin', 'sync']),
    rule('allow_plugin_doctor', ['plugin', 'doctor']),
    rule('allow_ui_add', ['ui:add']),
    rule('allow_ui_init', ['ui:init']),
    rule('allow_ui_list', ['ui:list']),
    rule('allow_ui_update', ['ui:update']),
  ]),
  confirm: Object.freeze([
    rule('confirm_db_add', ['db', 'add']),
    rule('confirm_db_remove', ['db', 'remove']),
    rule('confirm_db_generate', ['db', 'generate']),
    rule('confirm_db_migrate', ['db', 'migrate']),
    rule('confirm_db_deploy', ['db', 'deploy']),
    rule('confirm_db_pull', ['db', 'pull']),
    rule('confirm_db_seed', ['db', 'seed']),
    rule('confirm_db_resolve', ['db', 'resolve']),
    rule('confirm_db_dto_emit', ['db', 'dto-emit']),
    rule('confirm_db_adopt', ['db', 'adopt']),
    rule('confirm_db_sync', ['db', 'sync']),
    rule('confirm_plugin_db_emit', ['plugin', 'db', 'emit']),
  ]),
  deny: Object.freeze([
    rule('deny_deploy', ['deploy']),
    rule('deny_init', ['init']),
    rule('deny_marketplace', ['marketplace']),
    rule('deny_db_reset', ['db', 'reset']),
    rule('deny_db_push', ['db', 'push']),
    rule('deny_db_studio', ['db', 'studio']),
    rule('deny_plugin_remove', ['plugin', 'remove']),
    rule('deny_ui_remove', ['ui:remove']),
  ]),
});

function matchesPrefix(path: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= path.length && prefix.every((token, index) => path[index] === token);
}

function matchesArgMatcher(
  trailing: readonly string[],
  matcher: CommandPolicyArgMatcher,
): boolean {
  for (const token of trailing) {
    if (token === '--') return false;
  }

  let index = 0;
  if (matcher.firstToken !== undefined) {
    if (trailing[0] !== matcher.firstToken) return false;
    index = 1;
  }

  let hasRequiredFlag = matcher.requireFlag === undefined;
  while (index < trailing.length) {
    const token = trailing[index];
    if (token === undefined) return false;

    if (matcher.valueOptions.includes(token)) {
      if (index + 1 >= trailing.length) return false;
      index += 2;
      continue;
    }

    const eqIndex = token.indexOf('=');
    if (eqIndex > 0) {
      const optionName = token.slice(0, eqIndex);
      const optionValue = token.slice(eqIndex + 1);
      if (!matcher.valueOptions.includes(optionName) || optionValue.length === 0) {
        return false;
      }
      index += 1;
      continue;
    }

    if (matcher.booleanOptions.includes(token)) {
      if (token === matcher.requireFlag) {
        hasRequiredFlag = true;
      }
      index += 1;
      continue;
    }

    return false;
  }

  return hasRequiredFlag;
}

function matchesRule(path: readonly string[], candidate: CommandPolicyRule): boolean {
  if (!matchesPrefix(path, candidate.prefix)) return false;
  if (candidate.argMatcher === undefined) return true;
  return matchesArgMatcher(path.slice(candidate.prefix.length), candidate.argMatcher);
}

function compareSpecificity(a: CommandPolicyRule, b: CommandPolicyRule): number {
  if (a.prefix.length !== b.prefix.length) return a.prefix.length - b.prefix.length;
  return (a.argMatcher ? 1 : 0) - (b.argMatcher ? 1 : 0);
}

function pickMostSpecific(rules: readonly CommandPolicyRule[]): CommandPolicyRule | undefined {
  let best: CommandPolicyRule | undefined;
  for (const candidate of rules) {
    if (!best || compareSpecificity(candidate, best) > 0) {
      best = candidate;
    }
  }
  return best;
}

/** Decide the policy tier (`allow`, `confirm`, or `deny`) for a normalized command path and arguments. */
export function decideCommand(
  policy: CommandPolicy,
  path: readonly string[],
): CommandPolicyDecision {
  const denyMatches = policy.deny.filter((candidate) => matchesRule(path, candidate));
  const bestDeny = pickMostSpecific(denyMatches);
  if (bestDeny) {
    return {
      tier: 'deny',
      allowed: false,
      requiresConfirmation: false,
      rule: bestDeny.name,
    };
  }

  const confirmMatches = (policy.confirm ?? []).filter((candidate) => matchesRule(path, candidate));
  const allowMatches = policy.allow.filter((candidate) => matchesRule(path, candidate));
  const bestConfirm = pickMostSpecific(confirmMatches);
  const bestAllow = pickMostSpecific(allowMatches);

  if (bestConfirm && bestAllow) {
    const cmp = compareSpecificity(bestAllow, bestConfirm);
    if (cmp > 0) {
      return {
        tier: 'allow',
        allowed: true,
        requiresConfirmation: false,
        rule: bestAllow.name,
      };
    }
    return {
      tier: 'confirm',
      allowed: false,
      requiresConfirmation: true,
      rule: bestConfirm.name,
    };
  }

  if (bestConfirm) {
    return {
      tier: 'confirm',
      allowed: false,
      requiresConfirmation: true,
      rule: bestConfirm.name,
    };
  }

  if (bestAllow) {
    return {
      tier: 'allow',
      allowed: true,
      requiresConfirmation: false,
      rule: bestAllow.name,
    };
  }

  return {
    tier: 'deny',
    allowed: false,
    requiresConfirmation: false,
    rule: 'default_deny',
  };
}
