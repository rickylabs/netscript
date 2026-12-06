import { assert, assertEquals, assertThrows } from '@std/assert';
import { toFileUrl } from '@std/path';
import {
  HARNESS_CONFIG_PATH,
  HarnessConfigError,
  loadHarnessConfig,
  parseHarnessConfig,
  resolveModelId,
} from './harness-config.ts';

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A mutable copy of the repository file, the baseline every negative case changes once. */
function config(): Plain {
  const copy: unknown = JSON.parse(JSON.stringify(loadHarnessConfig()));
  if (!isPlain(copy)) throw new TypeError('harness.config.json is not an object');
  return copy;
}

function section(root: Plain, key: string): Plain {
  const value = root[key];
  if (!isPlain(value)) throw new TypeError(`${key} is not an object`);
  return value;
}

function routing(root: Plain): Plain {
  return section(root, 'routing');
}

function refuses(value: unknown, message: string): void {
  assertThrows(() => parseHarnessConfig(value), HarnessConfigError, message);
}

Deno.test('the repository harness.config.json loads from the root and round-trips', () => {
  const loaded = loadHarnessConfig();
  assertEquals(HARNESS_CONFIG_PATH, 'harness.config.json');
  assertEquals(loaded.version, 1);
  assertEquals(Object.isFrozen(loaded.routing.models), true);
  assertEquals(Object.isFrozen(loaded.routing.tasks.standard.labels), true);
  assertEquals(parseHarnessConfig(config()), loaded);
});

Deno.test('the repository commands and labels name real tasks and labels', async () => {
  const { commands = {}, gates = {}, routing: policy } = loadHarnessConfig();
  const tasks = JSON.parse(await Deno.readTextFile('deno.json')).tasks;
  for (const [name, command] of Object.entries(commands)) {
    const task = /^deno task (\S+)$/.exec(command)?.[1];
    assert(task !== undefined && Object.hasOwn(tasks, task), `commands.${name}: ${command}`);
  }
  assertEquals(gates.beforeReview, ['check', 'lint', 'fmt']);
  const labels = await Deno.readTextFile('.github/labels.yml');
  for (const [name, task] of Object.entries(policy.tasks)) {
    for (const label of task.labels ?? []) {
      assert(labels.includes(`- name: "${label}"`), `routing.tasks.${name}.labels: ${label}`);
    }
  }
});

Deno.test('(a) a model with both id and latest is refused', () => {
  const value = config();
  section(section(routing(value), 'models'), 'opus').id = 'fixture-wire-id';
  refuses(value, 'has both "id" and "latest"');
});

Deno.test('neither id nor latest on a model is refused', () => {
  const value = config();
  section(routing(value), 'models').neon = { family: 'google' };
  refuses(value, 'needs "id" or "latest"');
});

Deno.test('(b) an unknown model reference is refused', () => {
  const value = config();
  section(routing(value), 'roles').builder = ['neon', 'unknown-model'];
  refuses(value, 'names unknown model "unknown-model"');
});

Deno.test('(b) an unknown role reference is refused', () => {
  const value = config();
  section(section(routing(value), 'tasks'), 'complex').finalReview = 'unknown_role';
  refuses(value, 'names unknown role "unknown_role"');
});

Deno.test('(c) a version other than 1 is refused (rule 9)', () => {
  const value = config();
  value.version = 2;
  refuses(value, 'version: must be 1');
  const nested = config();
  routing(nested).version = 1;
  refuses(nested, 'routing.version: is not a known key');
});

Deno.test('(d) a routing section without tasks.default is refused', () => {
  const value = config();
  delete section(routing(value), 'tasks').default;
  refuses(value, 'routing.tasks.default: is required');
});

Deno.test('(e) an iterate step naming a role other than review.iterativeRole is refused', () => {
  const value = config();
  section(section(routing(value), 'tasks'), 'standard').iterate = 'complex_reviewer';
  refuses(value, 'must be review.iterativeRole');
});

Deno.test('(f) an unknown override scope is refused', () => {
  const value = config();
  section(routing(value), 'override').scopes = ['project', 'organization'];
  refuses(value, '"organization" is not a known scope');
});

Deno.test('an unknown top-level key is refused', () => {
  const value = config();
  value.description = 'not part of the format';
  refuses(value, 'description: is not a known top-level key');
});

Deno.test('a missing routing section is refused', () => {
  const value = config();
  delete value.routing;
  refuses(value, 'routing: is missing');
});

Deno.test('rule shapes the resolver depends on are refused when broken', () => {
  const noReview = config();
  delete section(section(routing(noReview), 'tasks'), 'default').review;
  refuses(noReview, 'must follow a non-iterative review');

  const iterativeFirst = config();
  section(section(routing(iterativeFirst), 'tasks'), 'rfc').review = 'iterative_reviewer';
  refuses(iterativeFirst, 'cannot be the iterative role');

  const condition = config();
  section(routing(condition), 'roles').builder = [{ model: 'neon', when: 'weekends' }, 'opus'];
  refuses(condition, 'is not a known condition');

  const locked = config();
  section(routing(locked), 'override').locked = ['review.missing'];
  refuses(locked, 'names no routing key');

  const order = config();
  routing(order).subscriptions = ['openrouter', 'codex'];
  refuses(order, 'must end with openrouter');
});

Deno.test('override.locked paths are relative to routing', () => {
  const value = config();
  section(routing(value), 'override').locked = ['routing.review.firstReview'];
  refuses(value, '"routing.review.firstReview" names no routing key');
});

Deno.test('(rule 10) a label that selects two tasks is refused', () => {
  const value = config();
  section(section(routing(value), 'tasks'), 'complex').labels = ['type:docs'];
  refuses(value, '"type:docs" already selects task "standard"');
});

Deno.test('(rule 11) a gate naming an unknown command is refused', () => {
  const value = config();
  section(value, 'gates').beforeReview = ['check', 'deploy'];
  refuses(value, 'gates.beforeReview[1]: names unknown command "deploy"');
  const noCommands = config();
  delete noCommands.commands;
  refuses(noCommands, 'gates.beforeReview[0]: names unknown command "check"');
});

Deno.test('(rule 12) machine-local string values are refused, except $schema', () => {
  const cases: readonly [string, (value: Plain) => void][] = [
    ['commands.check', (value) => section(value, 'commands').check = '/usr/bin/deno task check'],
    ['project.description', (value) => section(value, 'project').description = '~/notes'],
    ['commands.test', (value) => section(value, 'commands').test = 'C:\\deno\\deno.exe test'],
    ['commands.lint', (value) => section(value, 'commands').lint = 'C:/deno/deno.exe lint'],
    [
      'routing.models.astra.id',
      (value) => section(section(routing(value), 'models'), 'astra').id = 'https://example.test/m',
    ],
    ['extensions.cockpit.endpoint', (value) => {
      value.extensions = { cockpit: { version: 1, endpoint: 'wss://example.test' } };
    }],
  ];
  for (const [path, change] of cases) {
    const value = config();
    change(value);
    refuses(value, `${path}: must not be an absolute path, a home path or a URL`);
  }
  const schema = config();
  schema.$schema = 'https://example.test/harness.config.v1.json';
  assertEquals(parseHarnessConfig(schema).$schema, schema.$schema);
});

Deno.test('(rule 13) an extension must be an object with its own version', () => {
  const missing = config();
  missing.extensions = { cockpit: { mode: 'read' } };
  refuses(missing, 'extensions.cockpit.version: is missing');
  const notObject = config();
  notObject.extensions = { cockpit: 1 };
  refuses(notObject, 'extensions.cockpit: must be an object');
  const valid = config();
  valid.extensions = { cockpit: { version: 1, mode: 'read' } };
  assertEquals(parseHarnessConfig(valid).extensions, { cockpit: { version: 1, mode: 'read' } });
});

Deno.test('reserved names are refused anywhere and never pollute prototypes', () => {
  const text = JSON.stringify(config());
  const splice = (at: string, entry: string): unknown =>
    JSON.parse(text.replace(at, `${at}${entry},`));
  refuses(
    splice('"commands":{', '"constructor":"deno task check"'),
    'commands.constructor: is reserved',
  );
  refuses(
    splice('"models":{', '"__proto__":{"family":"google","id":"fixture-wire-id"}'),
    'routing.models.__proto__: is reserved',
  );
  assertEquals(Object.hasOwn(Object.prototype, 'family'), false);
});

Deno.test('(rule 9) only the root harness.config.json is read', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'harness-config-' });
  try {
    const root = toFileUrl(`${dir}/`);
    await Deno.mkdir(`${dir}/.harness`);
    await Deno.writeTextFile(`${dir}/.harness/routing.json`, JSON.stringify(config().routing));
    await Deno.writeTextFile(`${dir}/.harness/harness.toml`, 'version = 1\n');
    assertThrows(() => loadHarnessConfig(root), HarnessConfigError, 'is missing at the');
    await Deno.writeTextFile(`${dir}/harness.config.json`, JSON.stringify(config()));
    assertEquals(loadHarnessConfig(root).routing, loadHarnessConfig().routing);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('a latest glob prefers version segments over trailing snapshot dates', () => {
  const policy = loadHarnessConfig().routing;
  assertEquals(
    resolveModelId(policy, 'opus', [
      'claude-opus-4-20250514',
      'claude-opus-4-1-20250805',
      'claude-opus-4-5-20251101',
      'claude-opus-4-6',
    ]),
    'claude-opus-4-6',
  );
  assertEquals(
    resolveModelId(policy, 'sonnet', [
      'claude-sonnet-4-20250514',
      'claude-sonnet-4-5-20250929',
      'claude-sonnet-4-6',
    ]),
    'claude-sonnet-4-6',
  );
  assertEquals(
    resolveModelId(policy, 'opus', ['claude-opus-5-20260901', 'claude-opus-5-5']),
    'claude-opus-5-5',
  );
  assertEquals(resolveModelId(policy, 'sol', ['gpt-6-20260901-sol', 'gpt-6.2-sol']), 'gpt-6.2-sol');
  // Equal segments: an undated alias beats a snapshot, and a newer snapshot beats an older one.
  assertEquals(
    resolveModelId(policy, 'opus', ['claude-opus-4-5-20251101', 'claude-opus-4-5']),
    'claude-opus-4-5',
  );
  assertEquals(
    resolveModelId(policy, 'opus', ['claude-opus-4-5-20251201', 'claude-opus-4-5-20251101']),
    'claude-opus-4-5-20251201',
  );
});

Deno.test('model lookups use own keys, so inherited names are unknown', () => {
  const policy = loadHarnessConfig().routing;
  assertThrows(() => resolveModelId(policy, 'toString', []), RangeError, 'unknown routing model');
});
