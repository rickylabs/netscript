/**
 * Viewer-only typed reader shim for the repository's `harness.config.json`.
 *
 * Validation authority is Harness's `harness-config validate` at the commit pinned in
 * `.github/toolchain.env` (`NETSCRIPT_HARNESS_REF`), run locally via
 * `deno task harness:config:validate` and enforced in CI. This module performs no schema or rule
 * enforcement; it only parses the JSON and exposes the `routing` section needed by
 * `routing-matrix.ts` (`deno task harness:config`) until `rickylabs/harness#849` ships
 * `harness-config resolve --role/--task --json`.
 */

/** The only file this reader loads, relative to the repository root. */
export const HARNESS_CONFIG_PATH = 'harness.config.json';

/** The only `version` this reader understands. */
export const SUPPORTED_HARNESS_CONFIG_VERSION = 1;

const VALIDATE_HINT = 'run `deno task harness:config:validate` to validate the file';

/** A routed model: a concrete wire id, or a `latest` glob resolved against the live catalogue. */
export interface RoutingModel {
  readonly family: string;
  readonly id?: string;
  /** Wire id glob with one `*`, standing for the version. */
  readonly latest?: string;
}

/** One position in a role's ordered chain. */
export type RoleStep = string | { readonly model: string; readonly when: string };

/** Which role builds, reviews first, iterates, and gives the final review for a task. */
export interface RoutingTask {
  readonly build?: string;
  readonly review?: string;
  readonly iterate?: string;
  readonly finalReview?: string;
  /** Issue labels that select this task when no task is chosen explicitly. */
  readonly labels?: readonly string[];
}

/** The `routing` section read by the viewer. */
export interface RoutingPolicy {
  readonly models: Readonly<Record<string, RoutingModel>>;
  readonly roles: Readonly<Record<string, readonly RoleStep[]>>;
  readonly tasks: Readonly<Record<string, RoutingTask>> & { readonly default: RoutingTask };
  readonly review: {
    readonly firstReview: string;
    readonly iterativeRole: string;
    readonly maxIterativeRounds: number;
    readonly escalateAtRounds: number;
    readonly neverBlockSolelyOn: readonly string[];
  };
  readonly subscriptions: readonly string[];
  readonly openrouter: { readonly lastResort: boolean; readonly allowHeavyPriced: boolean };
  readonly override: {
    readonly scopes: readonly string[];
    readonly autoApprove: boolean;
    readonly evidence: string;
    readonly locked: readonly string[];
  };
}

/** Minimal typed view of `harness.config.json` needed by the viewer and repo checks. */
export interface HarnessConfig {
  readonly $schema?: string;
  readonly version: number;
  readonly commands?: Readonly<Record<string, string>>;
  readonly gates?: Readonly<Record<string, readonly string[]>>;
  readonly routing: RoutingPolicy;
}

/** Raised when `harness.config.json` cannot be read or lacks the shape the viewer expects. */
export class HarnessConfigError extends RangeError {
  constructor(problem: string) {
    super(`${HARNESS_CONFIG_PATH}: ${problem} (${VALIDATE_HINT})`);
    this.name = 'HarnessConfigError';
  }
}

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRoutingPolicy(value: unknown): RoutingPolicy {
  if (!isPlain(value)) throw new HarnessConfigError('missing or invalid `routing` object');
  if (
    !isPlain(value.models) ||
    !isPlain(value.roles) ||
    !isPlain(value.tasks) ||
    !isPlain(value.review) ||
    !Array.isArray(value.subscriptions) ||
    !isPlain(value.openrouter) ||
    !isPlain(value.override)
  ) {
    throw new HarnessConfigError('incomplete `routing` section');
  }
  if (!isPlain(value.tasks.default)) {
    throw new HarnessConfigError('missing `routing.tasks.default`');
  }
  return {
    models: value.models as Readonly<Record<string, RoutingModel>>,
    roles: value.roles as Readonly<Record<string, readonly RoleStep[]>>,
    tasks: value.tasks as Readonly<Record<string, RoutingTask>> & {
      readonly default: RoutingTask;
    },
    review: value.review as RoutingPolicy['review'],
    subscriptions: value.subscriptions as readonly string[],
    openrouter: value.openrouter as RoutingPolicy['openrouter'],
    override: value.override as RoutingPolicy['override'],
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** The repository root, located from this module. */
export const REPOSITORY_ROOT: URL = new URL('../../../', import.meta.url);

const loaded = new Map<string, HarnessConfig>();

/**
 * Reads `harness.config.json` from `root` (the repository root by default) and returns the typed
 * view needed by `routing-matrix.ts`. Does not enforce schema rules; use
 * `deno task harness:config:validate` for authoritative validation.
 */
export function loadHarnessConfig(root: URL = REPOSITORY_ROOT): HarnessConfig {
  const cached = loaded.get(root.href);
  if (cached) return cached;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Deno.readTextFileSync(new URL(HARNESS_CONFIG_PATH, root)));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new HarnessConfigError('is not valid JSON');
    }
    if (error instanceof Deno.errors.NotFound) {
      throw new HarnessConfigError('is missing at the repository root');
    }
    throw error;
  }

  if (!isPlain(parsed)) {
    throw new HarnessConfigError('root value must be a JSON object');
  }
  if (parsed.version !== SUPPORTED_HARNESS_CONFIG_VERSION) {
    throw new HarnessConfigError(
      `version ${JSON.stringify(parsed.version)} is not readable by this viewer ` +
        `(expected ${SUPPORTED_HARNESS_CONFIG_VERSION})`,
    );
  }

  const config: HarnessConfig = deepFreeze({
    ...(typeof parsed.$schema === 'string' ? { $schema: parsed.$schema } : {}),
    version: SUPPORTED_HARNESS_CONFIG_VERSION,
    ...(isPlain(parsed.commands)
      ? { commands: parsed.commands as Readonly<Record<string, string>> }
      : {}),
    ...(isPlain(parsed.gates)
      ? { gates: parsed.gates as Readonly<Record<string, readonly string[]>> }
      : {}),
    routing: asRoutingPolicy(parsed.routing),
  });

  loaded.set(root.href, config);
  return config;
}
