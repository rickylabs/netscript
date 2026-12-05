/**
 * Strict loader for the repository's `harness.config.json` (#2801 section 1, rickylabs/harness#846
 * Amendment 2).
 *
 * One strict-JSON file at the repository root holds the project's verification commands, its
 * gates, and the model-routing policy under `routing`. This module reads that file and validates
 * all of it: unknown keys are refused everywhere. It holds no model data: models live only in the
 * file and in live discovery. rickylabs/harness#846 will own the JSON Schema and the validator,
 * with this repository's file as the reference instance.
 */

/** The only file this loader reads, relative to the repository root. */
export const HARNESS_CONFIG_PATH = 'harness.config.json';
/** The schema version of `harness.config.json`; its only version field. */
export const HARNESS_CONFIG_VERSION = 1;
/** Override scopes a policy may accept. */
export const OVERRIDE_SCOPES: readonly string[] = ['project', 'run'];
/** Role step conditions. `on-pace` skips the step while its subscription is ahead of pace. */
export const STEP_CONDITIONS: readonly string[] = ['on-pace'];
/** First-review rules. */
export const FIRST_REVIEW_RULES: readonly string[] = ['opposite-family'];

const TOP_LEVEL_KEYS = [
  '$schema',
  'version',
  'project',
  'commands',
  'gates',
  'routing',
  'extensions',
];
const ROUTING_KEYS = [
  'models',
  'roles',
  'tasks',
  'review',
  'subscriptions',
  'openrouter',
  'override',
];
const ROLE_KEYS = ['build', 'review', 'iterate', 'finalReview'] as const;
const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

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
  /** Issue labels that select this task when no task is chosen explicitly. */
  readonly labels?: readonly string[];
}

/** The validated `routing` section. */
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

/** One tool's settings under `extensions`. Harness checks only that it carries a `version`. */
export interface HarnessExtension {
  readonly version: number;
  readonly [key: string]: unknown;
}

/** The validated `harness.config.json`. */
export interface HarnessConfig {
  readonly $schema?: string;
  readonly version: number;
  readonly project?: { readonly name?: string; readonly description?: string };
  /** Verification commands by name. */
  readonly commands?: Readonly<Record<string, string>>;
  /** Gates by name; each lists command names that must pass. */
  readonly gates?: Readonly<Record<string, readonly string[]>>;
  readonly routing: RoutingPolicy;
  readonly extensions?: Readonly<Record<string, HarnessExtension>>;
}

/** A refused `harness.config.json`. The message names the file and the offending path. */
export class HarnessConfigError extends RangeError {
  constructor(source: string, path: string, problem: string) {
    super(`${source} ${path}: ${problem}`);
    this.name = 'HarnessConfigError';
  }
}

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string that would tie the file to one machine: an absolute or home path, or a URL. */
function isMachineLocal(value: string): boolean {
  return /^[/~]/.test(value) || /^[A-Za-z]:[\\/]/.test(value) || value.includes('://');
}

/** Builds a record from entries; `Object.fromEntries` defines own data properties only. */
function record<T>(input: Plain, build: (name: string, value: unknown) => T): Record<string, T> {
  return Object.fromEntries(
    Object.entries(input).map(([name, value]) => [name, build(name, value)]),
  );
}

/**
 * Validates a parsed `harness.config.json` and returns it frozen. Every refusal names the
 * offending path; routing paths are prefixed with `routing.`.
 */
export function parseHarnessConfig(
  value: unknown,
  source: string = HARNESS_CONFIG_PATH,
): HarnessConfig {
  const refuse = (path: string, problem: string): never => {
    throw new HarnessConfigError(source, path, problem);
  };
  const object = (input: unknown, path: string, allowed?: readonly string[]): Plain => {
    if (!isPlain(input)) return refuse(path, 'must be an object');
    for (const name of Object.keys(input)) {
      if (allowed !== undefined && !allowed.includes(name)) {
        refuse(`${path}.${name}`, 'is not a known key');
      }
    }
    return input;
  };
  const text = (input: unknown, path: string): string =>
    typeof input === 'string' && input.trim() !== '' ? input : refuse(path, 'must be a string');
  const flag = (input: unknown, path: string): boolean =>
    typeof input === 'boolean' ? input : refuse(path, 'must be a boolean');
  const count = (input: unknown, path: string): number =>
    typeof input === 'number' && Number.isSafeInteger(input) && input > 0
      ? input
      : refuse(path, 'must be a positive integer');
  const list = (input: unknown, path: string): string[] => {
    if (!Array.isArray(input)) return refuse(path, 'must be an array');
    const items = input.map((item, index) => text(item, `${path}[${index}]`));
    items.forEach((item, index) => {
      if (items.indexOf(item) !== index) refuse(`${path}[${index}]`, `repeats "${item}"`);
    });
    return items;
  };
  const optionalText = (input: unknown, path: string): string | undefined =>
    input === undefined ? undefined : text(input, path);

  // Whole-file walk: reserved names anywhere, and rule 12 on every string value but `$schema`.
  const walk = (input: unknown, path: string): void => {
    if (typeof input === 'string') {
      if (path !== '$schema' && isMachineLocal(input)) {
        refuse(path, 'must not be an absolute path, a home path or a URL');
      }
    } else if (Array.isArray(input)) {
      input.forEach((item, index) => walk(item, `${path}[${index}]`));
    } else if (isPlain(input)) {
      for (const [name, item] of Object.entries(input)) {
        if (RESERVED_NAMES.includes(name)) refuse(path ? `${path}.${name}` : name, 'is reserved');
        walk(item, path ? `${path}.${name}` : name);
      }
    }
  };

  const root = object(value, '$');
  for (const name of Object.keys(root)) {
    if (!TOP_LEVEL_KEYS.includes(name)) refuse(name, 'is not a known top-level key');
  }
  walk(root, '');
  if (root.version !== HARNESS_CONFIG_VERSION) refuse('version', 'must be 1');
  const schema = optionalText(root.$schema, '$schema');

  const projectInput = root.project === undefined
    ? undefined
    : object(root.project, 'project', ['name', 'description']);
  const project = projectInput && {
    ...(projectInput.name === undefined ? {} : { name: text(projectInput.name, 'project.name') }),
    ...(projectInput.description === undefined
      ? {}
      : { description: text(projectInput.description, 'project.description') }),
  };

  const commands = root.commands === undefined
    ? undefined
    : record(object(root.commands, 'commands'), (name, item) => text(item, `commands.${name}`));
  const commandNames = Object.keys(commands ?? {});
  const gates = root.gates === undefined
    ? undefined
    : record(object(root.gates, 'gates'), (name, item) => {
      const names = list(item, `gates.${name}`);
      if (names.length === 0) refuse(`gates.${name}`, 'must name at least one command');
      names.forEach((command, index) => {
        if (!commandNames.includes(command)) {
          refuse(`gates.${name}[${index}]`, `names unknown command "${command}"`);
        }
      });
      return names;
    });

  const extensions = root.extensions === undefined
    ? undefined
    : record(object(root.extensions, 'extensions'), (name, item): HarnessExtension => {
      const path = `extensions.${name}`;
      const extension = object(item, path);
      if (!Object.hasOwn(extension, 'version')) refuse(`${path}.version`, 'is missing');
      // The owning tool validates the rest; it is copied so freezing never touches the input.
      return {
        ...structuredClone(extension),
        version: count(extension.version, `${path}.version`),
      };
    });

  if (!Object.hasOwn(root, 'routing')) refuse('routing', 'is missing');
  const routing = parseRouting(object(root.routing, 'routing', ROUTING_KEYS), {
    source,
    refuse,
    object,
    text,
    flag,
    count,
    list,
  });

  return deepFreeze({
    ...(schema === undefined ? {} : { $schema: schema }),
    version: HARNESS_CONFIG_VERSION,
    ...(project === undefined ? {} : { project }),
    ...(commands === undefined ? {} : { commands }),
    ...(gates === undefined ? {} : { gates }),
    routing,
    ...(extensions === undefined ? {} : { extensions }),
  });
}

interface Checks {
  readonly source: string;
  readonly refuse: (path: string, problem: string) => never;
  readonly object: (input: unknown, path: string, allowed?: readonly string[]) => Plain;
  readonly text: (input: unknown, path: string) => string;
  readonly flag: (input: unknown, path: string) => boolean;
  readonly count: (input: unknown, path: string) => number;
  readonly list: (input: unknown, path: string) => string[];
}

function parseRouting(root: Plain, checks: Checks): RoutingPolicy {
  const { object, text, flag, count, list } = checks;
  const refuse = (path: string, problem: string): never =>
    checks.refuse(`routing.${path}`, problem);
  const at = (path: string) => `routing.${path}`;
  for (const name of ROUTING_KEYS) if (!Object.hasOwn(root, name)) refuse(name, 'is missing');

  const modelsInput = object(root.models, at('models'));
  if (Object.keys(modelsInput).length === 0) refuse('models', 'must not be empty');
  const models = record(modelsInput, (name, entry): RoutingModel => {
    const model = object(entry, at(`models.${name}`), ['family', 'id', 'latest']);
    const family = text(model.family, at(`models.${name}.family`));
    if (model.id !== undefined && model.latest !== undefined) {
      refuse(`models.${name}`, 'has both "id" and "latest"');
    }
    if (model.id === undefined && model.latest === undefined) {
      refuse(`models.${name}`, 'needs "id" or "latest"');
    }
    if (model.id !== undefined) return { family, id: text(model.id, at(`models.${name}.id`)) };
    const latest = text(model.latest, at(`models.${name}.latest`));
    globPattern(latest, checks.source, at(`models.${name}.latest`));
    return { family, latest };
  });
  const modelRef = (input: unknown, path: string): string => {
    const name = text(input, at(path));
    if (!Object.hasOwn(models, name)) refuse(path, `names unknown model "${name}"`);
    return name;
  };

  const rolesInput = object(root.roles, at('roles'));
  if (Object.keys(rolesInput).length === 0) refuse('roles', 'must not be empty');
  const roles = record(rolesInput, (name, chain): RoleStep[] => {
    const path = `roles.${name}`;
    if (!Array.isArray(chain) || chain.length === 0) refuse(path, 'must be a non-empty array');
    const steps = (Array.isArray(chain) ? chain : []).map((step, index): RoleStep => {
      const stepPath = `${path}[${index}]`;
      if (typeof step === 'string') return modelRef(step, stepPath);
      const conditional = object(step, at(stepPath), ['model', 'when']);
      const when = text(conditional.when, at(`${stepPath}.when`));
      if (!STEP_CONDITIONS.includes(when)) refuse(`${stepPath}.when`, 'is not a known condition');
      return { model: modelRef(conditional.model, `${stepPath}.model`), when };
    });
    const names = steps.map((step) => typeof step === 'string' ? step : step.model);
    names.forEach((step, index) => {
      if (names.indexOf(step) !== index) refuse(`${path}[${index}]`, `repeats "${step}"`);
    });
    return steps;
  });
  const roleRef = (input: unknown, path: string): string => {
    const name = text(input, at(path));
    if (!Object.hasOwn(roles, name)) refuse(path, `names unknown role "${name}"`);
    return name;
  };

  const reviewInput = object(root.review, at('review'), [
    'firstReview',
    'iterativeRole',
    'maxIterativeRounds',
    'escalateAtRounds',
    'neverBlockSolelyOn',
  ]);
  const firstReview = text(reviewInput.firstReview, at('review.firstReview'));
  if (!FIRST_REVIEW_RULES.includes(firstReview)) {
    refuse('review.firstReview', 'is not a known rule');
  }
  const iterativeRole = roleRef(reviewInput.iterativeRole, 'review.iterativeRole');
  const maxIterativeRounds = count(reviewInput.maxIterativeRounds, at('review.maxIterativeRounds'));
  const escalateAtRounds = count(reviewInput.escalateAtRounds, at('review.escalateAtRounds'));
  if (escalateAtRounds <= maxIterativeRounds) {
    refuse('review.escalateAtRounds', 'must exceed review.maxIterativeRounds');
  }
  const neverBlockSolelyOn = list(reviewInput.neverBlockSolelyOn, at('review.neverBlockSolelyOn'))
    .map((name, index) => modelRef(name, `review.neverBlockSolelyOn[${index}]`));

  const tasksInput = object(root.tasks, at('tasks'));
  if (!Object.hasOwn(tasksInput, 'default')) refuse('tasks.default', 'is required');
  const labelOwners = new Map<string, string>();
  const tasks = record(tasksInput, (name, entry): RoutingTask => {
    const path = `tasks.${name}`;
    const task = object(entry, at(path), [...ROLE_KEYS, 'labels']);
    const named: { -readonly [Key in typeof ROLE_KEYS[number]]?: string } = {};
    for (const key of ROLE_KEYS) {
      if (task[key] !== undefined) named[key] = roleRef(task[key], `${path}.${key}`);
    }
    if (Object.keys(named).length === 0) refuse(path, 'must name at least one role');
    if (named.iterate !== undefined && named.iterate !== iterativeRole) {
      refuse(`${path}.iterate`, 'must be review.iterativeRole');
    }
    if (named.iterate !== undefined && named.review === undefined) {
      refuse(`${path}.iterate`, 'must follow a non-iterative review');
    }
    for (const key of ['review', 'finalReview'] as const) {
      if (named[key] === iterativeRole) refuse(`${path}.${key}`, 'cannot be the iterative role');
    }
    const labels = task.labels === undefined ? undefined : list(task.labels, at(`${path}.labels`));
    if (labels !== undefined && labels.length === 0) refuse(`${path}.labels`, 'must not be empty');
    labels?.forEach((label, index) => {
      const owner = labelOwners.get(label);
      if (owner !== undefined) {
        refuse(`${path}.labels[${index}]`, `"${label}" already selects task "${owner}"`);
      }
      labelOwners.set(label, name);
    });
    return { ...named, ...(labels === undefined ? {} : { labels }) };
  });

  const subscriptions = list(root.subscriptions, at('subscriptions'));
  if (subscriptions.length === 0) refuse('subscriptions', 'must not be empty');
  const openrouterInput = object(root.openrouter, at('openrouter'), [
    'lastResort',
    'allowHeavyPriced',
  ]);
  const openrouter = {
    lastResort: flag(openrouterInput.lastResort, at('openrouter.lastResort')),
    allowHeavyPriced: flag(openrouterInput.allowHeavyPriced, at('openrouter.allowHeavyPriced')),
  };
  if (
    openrouter.lastResort && subscriptions.includes('openrouter') &&
    subscriptions.at(-1) !== 'openrouter'
  ) {
    refuse('subscriptions', 'must end with openrouter while openrouter.lastResort is true');
  }

  const overrideInput = object(root.override, at('override'), [
    'scopes',
    'autoApprove',
    'evidence',
    'locked',
  ]);
  const scopes = list(overrideInput.scopes, at('override.scopes'));
  scopes.forEach((scope, index) => {
    if (!OVERRIDE_SCOPES.includes(scope)) {
      refuse(`override.scopes[${index}]`, `"${scope}" is not a known scope`);
    }
  });
  const locked = list(overrideInput.locked, at('override.locked'));
  locked.forEach((path, index) => {
    if (!hasPath(root, path)) refuse(`override.locked[${index}]`, `"${path}" names no routing key`);
  });

  return {
    models,
    roles,
    tasks: { ...tasks, default: tasks.default },
    review: {
      firstReview,
      iterativeRole,
      maxIterativeRounds,
      escalateAtRounds,
      neverBlockSolelyOn,
    },
    subscriptions,
    openrouter,
    override: {
      scopes,
      autoApprove: flag(overrideInput.autoApprove, at('override.autoApprove')),
      evidence: text(overrideInput.evidence, at('override.evidence')),
      locked,
    },
  };
}

/** Whether a dotted path, relative to `routing`, names an existing key. */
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
  if (parts.length !== 2) throw new HarnessConfigError(source, path, 'needs exactly one "*"');
  const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escape(parts[0])}(.+)${escape(parts[1])}$`);
}

/** A catalogue version: numeric segments, plus the snapshot date when the id ends with one. */
interface ModelVersion {
  readonly segments: readonly number[];
  /** `YYYYMMDD` of a dated snapshot; absent for an undated alias. */
  readonly date?: number;
}

const SNAPSHOT_DATE = /^(?:19|20)\d{6}$/;

function versionOf(capture: string): ModelVersion | undefined {
  if (!/^\d+(?:[.-]\d+)*$/.test(capture)) return undefined;
  const parts = capture.split(/[.-]/);
  const last = parts[parts.length - 1];
  // A trailing date after at least one version segment marks a snapshot, not a newer version.
  if (parts.length > 1 && SNAPSHOT_DATE.test(last)) {
    return { segments: parts.slice(0, -1).map(Number), date: Number(last) };
  }
  return { segments: parts.map(Number) };
}

/**
 * Orders versions: segments first; on equal segments an undated alias beats any dated snapshot,
 * and a newer snapshot beats an older one.
 */
function compareVersions(left: ModelVersion, right: ModelVersion): number {
  const length = Math.max(left.segments.length, right.segments.length);
  for (let index = 0; index < length; index++) {
    const delta = (left.segments[index] ?? 0) - (right.segments[index] ?? 0);
    if (delta !== 0) return delta;
  }
  if (left.segments.length !== right.segments.length) {
    return left.segments.length - right.segments.length;
  }
  if (left.date === right.date) return 0;
  if (left.date === undefined) return 1;
  if (right.date === undefined) return -1;
  return left.date - right.date;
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
  if (!Object.hasOwn(policy.models, model)) {
    throw new RangeError(`unknown routing model "${model}"`);
  }
  const entry = policy.models[model];
  if (entry.id !== undefined) return entry.id;
  const pattern = globPattern(entry.latest ?? '');
  let best: { id: string; version: ModelVersion } | undefined;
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

const loaded = new Map<string, HarnessConfig>();

/**
 * Loads `harness.config.json` from `root` (the repository root by default). No other file is read.
 * Reads are synchronous and cached per root, so callers need `--allow-read` on that one file.
 */
export function loadHarnessConfig(root: URL = REPOSITORY_ROOT): HarnessConfig {
  const cached = loaded.get(root.href);
  if (cached) return cached;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Deno.readTextFileSync(new URL(HARNESS_CONFIG_PATH, root)));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new HarnessConfigError(HARNESS_CONFIG_PATH, '$', 'is not valid JSON');
    }
    if (error instanceof Deno.errors.NotFound) {
      throw new HarnessConfigError(HARNESS_CONFIG_PATH, '$', 'is missing at the repository root');
    }
    throw error;
  }
  const config = parseHarnessConfig(parsed);
  loaded.set(root.href, config);
  return config;
}
