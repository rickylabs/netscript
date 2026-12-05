/**
 * Strict loader for the repository's model-routing policy (#2801 section 1).
 *
 * The Harness manifest `.harness/harness.toml` declares the `model-routing` extension; its
 * `policy` key names the policy file (default `.harness/routing.json`). This module reads the
 * manifest, follows that path, and validates the policy strictly. It holds no model data: models
 * live only in the policy file and in live discovery. Harness E11 (rickylabs/harness#270) will own
 * the schema and the validator, with this repository as the reference instance.
 */

/** Harness manifest location, relative to the repository root. */
export const HARNESS_MANIFEST_PATH = '.harness/harness.toml';
/** Policy path used when the manifest's `model-routing` extension names none. */
export const DEFAULT_ROUTING_POLICY_PATH = '.harness/routing.json';
/** Extension versions this loader understands. */
export const SUPPORTED_ROUTING_VERSIONS: readonly number[] = [1];
/** Override scopes a policy may accept. */
export const OVERRIDE_SCOPES: readonly string[] = ['project', 'run'];
/** Role step conditions. `on-pace` skips the step while its subscription is ahead of pace. */
export const STEP_CONDITIONS: readonly string[] = ['on-pace'];
/** First-review rules. */
export const FIRST_REVIEW_RULES: readonly string[] = ['opposite-family'];

const TOP_LEVEL_KEYS = [
  'version',
  'models',
  'roles',
  'tasks',
  'review',
  'subscriptions',
  'openrouter',
  'override',
];
const TASK_KEYS = ['build', 'review', 'iterate', 'finalReview'];

/** The `[extensions.model-routing]` table of the Harness manifest. */
export interface ModelRoutingExtension {
  readonly version: number;
  readonly activation: string;
  readonly policy: string;
}

/** A routed model: a concrete wire id, or a `latest` glob resolved against the live catalogue. */
export interface RoutingModel {
  readonly family: string;
  readonly id?: string;
  /** Wire id glob with exactly one `*`, standing for the version. */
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
}

/** The validated routing policy. */
export interface RoutingPolicy {
  readonly version: number;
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

/** A policy loaded through the manifest, with the paths it came from. */
export interface LoadedRoutingPolicy {
  readonly manifestPath: string;
  readonly policyPath: string;
  readonly extension: ModelRoutingExtension;
  readonly policy: RoutingPolicy;
}

/** A refused manifest or policy. The message names the file and the offending path. */
export class RoutingPolicyError extends RangeError {
  constructor(source: string, path: string, problem: string) {
    super(`${source} ${path}: ${problem}`);
    this.name = 'RoutingPolicyError';
  }
}

type Plain = Record<string, unknown>;

const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses the TOML subset a Harness manifest needs: comments, `[dotted.table]` headers, and
 * `key = value` lines whose value is a basic string, an integer or a boolean. Anything else is
 * refused rather than guessed, so the repository needs no TOML dependency.
 */
export function parseManifestToml(text: string, source: string = HARNESS_MANIFEST_PATH): Plain {
  const root: Plain = {};
  let table = root;
  const seen = new Set<string>();
  const key = String.raw`[A-Za-z0-9_-]+`;
  text.split(/\r?\n/).forEach((raw, index) => {
    const at = `line ${index + 1}`;
    const line = raw.replace(/^\s+|\s+$/g, '');
    if (line === '' || line.startsWith('#')) return;
    const header = new RegExp(`^\\[(${key}(?:\\.${key})*)\\]$`).exec(line);
    const names = header ? header[1].split('.') : [/^([A-Za-z0-9_-]+)/.exec(line)?.[1] ?? ''];
    if (names.some((name) => RESERVED_NAMES.includes(name))) {
      throw new RoutingPolicyError(source, at, 'uses a reserved name');
    }
    if (header) {
      if (seen.has(`[${header[1]}]`)) throw new RoutingPolicyError(source, at, 'duplicate table');
      seen.add(`[${header[1]}]`);
      table = root;
      for (const part of header[1].split('.')) {
        if (table[part] === undefined) table[part] = {};
        if (!isPlain(table[part])) {
          throw new RoutingPolicyError(source, at, 'table redefines a key');
        }
        table = table[part] as Plain;
      }
      return;
    }
    const pair = new RegExp(`^(${key})\\s*=\\s*(.+?)\\s*(?:#.*)?$`).exec(line);
    if (!pair) throw new RoutingPolicyError(source, at, 'unsupported TOML syntax');
    if (Object.hasOwn(table, pair[1])) throw new RoutingPolicyError(source, at, 'duplicate key');
    const value = pair[2];
    if (/^"(?:[^"\\]|\\["\\])*"$/.test(value)) table[pair[1]] = JSON.parse(value);
    else if (/^[+-]?\d+$/.test(value)) table[pair[1]] = Number(value);
    else if (value === 'true' || value === 'false') table[pair[1]] = value === 'true';
    else throw new RoutingPolicyError(source, at, 'unsupported TOML value');
  });
  return root;
}

/** Reads `[extensions.model-routing]` from a parsed manifest. */
export function modelRoutingExtension(
  manifest: Plain,
  source: string = HARNESS_MANIFEST_PATH,
): ModelRoutingExtension {
  if (
    typeof manifest.version !== 'number' || !SUPPORTED_ROUTING_VERSIONS.includes(manifest.version)
  ) {
    throw new RoutingPolicyError(source, 'version', 'is not a supported manifest version');
  }
  const extensions = manifest.extensions;
  const table = isPlain(extensions) ? extensions['model-routing'] : undefined;
  if (!isPlain(table)) {
    throw new RoutingPolicyError(source, 'extensions.model-routing', 'is missing');
  }
  for (const name of Object.keys(table)) {
    if (!['version', 'activation', 'policy'].includes(name)) {
      throw new RoutingPolicyError(
        source,
        `extensions.model-routing.${name}`,
        'is not a known key',
      );
    }
  }
  const version = table.version;
  if (typeof version !== 'number' || !SUPPORTED_ROUTING_VERSIONS.includes(version)) {
    throw new RoutingPolicyError(source, 'extensions.model-routing.version', 'is not supported');
  }
  if (typeof table.activation !== 'string' || table.activation === '') {
    throw new RoutingPolicyError(source, 'extensions.model-routing.activation', 'must be a string');
  }
  const policy = table.policy ?? DEFAULT_ROUTING_POLICY_PATH;
  if (
    typeof policy !== 'string' || policy === '' || policy.startsWith('/') ||
    policy.split(/[\\/]/).includes('..')
  ) {
    throw new RoutingPolicyError(
      source,
      'extensions.model-routing.policy',
      'must be a repository-relative path',
    );
  }
  return { version, activation: table.activation, policy };
}

/**
 * Validates a parsed policy against the manifest's extension version and returns it frozen.
 * Every refusal names the offending path.
 */
export function parseRoutingPolicy(
  value: unknown,
  manifestVersion: number,
  source: string = DEFAULT_ROUTING_POLICY_PATH,
): RoutingPolicy {
  const refuse = (path: string, problem: string): never => {
    throw new RoutingPolicyError(source, path, problem);
  };
  const object = (input: unknown, path: string, allowed: readonly string[]): Plain => {
    if (!isPlain(input)) refuse(path, 'must be an object');
    for (const name of Object.keys(input as Plain)) {
      if (!allowed.includes(name)) refuse(`${path}.${name}`, 'is not a known key');
    }
    return input as Plain;
  };
  const text = (input: unknown, path: string): string =>
    typeof input === 'string' && input.trim() !== '' ? input : refuse(path, 'must be a string');
  const flag = (input: unknown, path: string): boolean =>
    typeof input === 'boolean' ? input : refuse(path, 'must be a boolean');
  const count = (input: unknown, path: string): number =>
    Number.isSafeInteger(input) && (input as number) > 0
      ? input as number
      : refuse(path, 'must be a positive integer');
  const list = (input: unknown, path: string): string[] => {
    if (!Array.isArray(input)) refuse(path, 'must be an array');
    const items = (input as unknown[]).map((item, index) => text(item, `${path}[${index}]`));
    items.forEach((item, index) => {
      if (items.indexOf(item) !== index) refuse(`${path}[${index}]`, `repeats "${item}"`);
    });
    return items;
  };

  if (!isPlain(value)) refuse('$', 'must be an object');
  const root = value as Plain;
  for (const name of Object.keys(root)) {
    if (!TOP_LEVEL_KEYS.includes(name)) refuse(name, 'is not a known top-level key');
  }
  for (const name of TOP_LEVEL_KEYS) if (!Object.hasOwn(root, name)) refuse(name, 'is missing');
  if (root.version !== manifestVersion) refuse('version', 'does not match the manifest version');

  const models = root.models;
  if (!isPlain(models) || Object.keys(models).length === 0) refuse('models', 'must not be empty');
  for (const [name, entry] of Object.entries(models as Plain)) {
    const model = object(entry, `models.${name}`, ['family', 'id', 'latest']);
    text(model.family, `models.${name}.family`);
    if (model.id !== undefined && model.latest !== undefined) {
      refuse(`models.${name}`, 'has both "id" and "latest"');
    }
    if (model.id === undefined && model.latest === undefined) {
      refuse(`models.${name}`, 'needs "id" or "latest"');
    }
    if (model.id !== undefined) text(model.id, `models.${name}.id`);
    if (model.latest !== undefined) {
      globPattern(text(model.latest, `models.${name}.latest`), source, `models.${name}.latest`);
    }
  }
  const modelNames = Object.keys(models as Plain);
  const modelRef = (input: unknown, path: string): string => {
    const name = text(input, path);
    if (!modelNames.includes(name)) refuse(path, `names unknown model "${name}"`);
    return name;
  };

  const roles = root.roles;
  if (!isPlain(roles) || Object.keys(roles).length === 0) refuse('roles', 'must not be empty');
  for (const [name, chain] of Object.entries(roles as Plain)) {
    const path = `roles.${name}`;
    if (!Array.isArray(chain) || chain.length === 0) refuse(path, 'must be a non-empty array');
    const steps = (chain as unknown[]).map((step, index) => {
      const at = `${path}[${index}]`;
      if (typeof step === 'string') return modelRef(step, at);
      const conditional = object(step, at, ['model', 'when']);
      if (!STEP_CONDITIONS.includes(text(conditional.when, `${at}.when`))) {
        refuse(`${at}.when`, 'is not a known condition');
      }
      return modelRef(conditional.model, `${at}.model`);
    });
    steps.forEach((step, index) => {
      if (steps.indexOf(step) !== index) refuse(`${path}[${index}]`, `repeats "${step}"`);
    });
  }
  const roleNames = Object.keys(roles as Plain);
  const roleRef = (input: unknown, path: string): string => {
    const name = text(input, path);
    if (!roleNames.includes(name)) refuse(path, `names unknown role "${name}"`);
    return name;
  };

  const review = object(root.review, 'review', [
    'firstReview',
    'iterativeRole',
    'maxIterativeRounds',
    'escalateAtRounds',
    'neverBlockSolelyOn',
  ]);
  if (!FIRST_REVIEW_RULES.includes(text(review.firstReview, 'review.firstReview'))) {
    refuse('review.firstReview', 'is not a known rule');
  }
  const iterativeRole = roleRef(review.iterativeRole, 'review.iterativeRole');
  const maxRounds = count(review.maxIterativeRounds, 'review.maxIterativeRounds');
  if (count(review.escalateAtRounds, 'review.escalateAtRounds') <= maxRounds) {
    refuse('review.escalateAtRounds', 'must exceed review.maxIterativeRounds');
  }
  list(review.neverBlockSolelyOn, 'review.neverBlockSolelyOn').forEach((name, index) =>
    modelRef(name, `review.neverBlockSolelyOn[${index}]`)
  );

  const tasks = root.tasks;
  if (!isPlain(tasks)) refuse('tasks', 'must be an object');
  if (!Object.hasOwn(tasks as Plain, 'default')) refuse('tasks.default', 'is required');
  for (const [name, entry] of Object.entries(tasks as Plain)) {
    const path = `tasks.${name}`;
    const task = object(entry, path, TASK_KEYS);
    if (Object.keys(task).length === 0) refuse(path, 'must name at least one role');
    for (const key of TASK_KEYS) if (task[key] !== undefined) roleRef(task[key], `${path}.${key}`);
    if (task.iterate !== undefined && task.iterate !== iterativeRole) {
      refuse(`${path}.iterate`, 'must be review.iterativeRole');
    }
    if (task.iterate !== undefined && task.review === undefined) {
      refuse(`${path}.iterate`, 'must follow a non-iterative review');
    }
    for (const key of ['review', 'finalReview']) {
      if (task[key] === iterativeRole) refuse(`${path}.${key}`, 'cannot be the iterative role');
    }
  }

  const subscriptions = list(root.subscriptions, 'subscriptions');
  if (subscriptions.length === 0) refuse('subscriptions', 'must not be empty');
  const openrouter = object(root.openrouter, 'openrouter', ['lastResort', 'allowHeavyPriced']);
  const lastResort = flag(openrouter.lastResort, 'openrouter.lastResort');
  flag(openrouter.allowHeavyPriced, 'openrouter.allowHeavyPriced');
  if (lastResort && subscriptions.includes('openrouter') && subscriptions.at(-1) !== 'openrouter') {
    refuse('subscriptions', 'must end with openrouter while openrouter.lastResort is true');
  }

  const override = object(root.override, 'override', [
    'scopes',
    'autoApprove',
    'evidence',
    'locked',
  ]);
  list(override.scopes, 'override.scopes').forEach((scope, index) => {
    if (!OVERRIDE_SCOPES.includes(scope)) {
      refuse(`override.scopes[${index}]`, `"${scope}" is not a known scope`);
    }
  });
  flag(override.autoApprove, 'override.autoApprove');
  text(override.evidence, 'override.evidence');
  list(override.locked, 'override.locked').forEach((path, index) => {
    if (!hasPath(root, path)) refuse(`override.locked[${index}]`, `"${path}" names no policy key`);
  });

  return deepFreeze(structuredClone(root)) as unknown as RoutingPolicy;
}

function hasPath(root: Plain, path: string): boolean {
  let node: unknown = root;
  for (const part of path.split('.')) {
    if (!isPlain(node) || !Object.hasOwn(node, part)) return false;
    node = node[part];
  }
  return true;
}

/** Compiles a `latest` glob. Exactly one `*` is allowed; it captures the version. */
export function globPattern(glob: string, source: string = '', path: string = 'latest'): RegExp {
  const parts = glob.split('*');
  if (parts.length !== 2) throw new RoutingPolicyError(source, path, 'needs exactly one "*"');
  const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escape(parts[0])}(.+)${escape(parts[1])}$`);
}

function versionOf(capture: string): number[] | undefined {
  return /^\d+(?:[.-]\d+)*$/.test(capture) ? capture.split(/[.-]/).map(Number) : undefined;
}

function compareVersions(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return left.length - right.length;
}

/**
 * Resolves a policy model to a wire id. A concrete model returns its `id`. A `latest` glob returns
 * the newest catalogue id it matches, or `undefined` when none does. The glob is anchored, so a
 * provider-prefixed id never matches. Call it at dispatch time with the live catalogue.
 */
export function resolveModelId(
  policy: RoutingPolicy,
  model: string,
  catalogue: readonly string[],
): string | undefined {
  const entry = policy.models[model];
  if (!entry) throw new RangeError(`unknown routing model "${model}"`);
  if (entry.id !== undefined) return entry.id;
  const pattern = globPattern(entry.latest!);
  let best: { id: string; version: number[] } | undefined;
  for (const id of catalogue) {
    const capture = pattern.exec(id)?.[1];
    const version = capture === undefined ? undefined : versionOf(capture);
    if (version && (!best || compareVersions(version, best.version) > 0)) best = { id, version };
  }
  return best?.id;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** The repository root, located from this module. */
export const REPOSITORY_ROOT: URL = new URL('../../../../', import.meta.url);

const loaded = new Map<string, LoadedRoutingPolicy>();

/**
 * Loads the policy the manifest names, from `root` (the repository root by default). Reads are
 * synchronous and cached per root, so callers need `--allow-read` on the two files.
 */
export function loadRoutingPolicy(root: URL = REPOSITORY_ROOT): LoadedRoutingPolicy {
  const cached = loaded.get(root.href);
  if (cached) return cached;
  const manifestUrl = new URL(HARNESS_MANIFEST_PATH, root);
  const extension = modelRoutingExtension(parseManifestToml(Deno.readTextFileSync(manifestUrl)));
  const policyUrl = new URL(extension.policy, root);
  let parsed: unknown;
  try {
    parsed = JSON.parse(Deno.readTextFileSync(policyUrl));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new RoutingPolicyError(extension.policy, '$', 'is not valid JSON');
    }
    throw error;
  }
  const result: LoadedRoutingPolicy = Object.freeze({
    manifestPath: HARNESS_MANIFEST_PATH,
    policyPath: extension.policy,
    extension,
    policy: parseRoutingPolicy(parsed, extension.version, extension.policy),
  });
  loaded.set(root.href, result);
  return result;
}
