import { assertEquals, assertThrows } from '@std/assert';
import { toFileUrl } from '@std/path';
import {
  DEFAULT_ROUTING_POLICY_PATH,
  loadRoutingPolicy,
  modelRoutingExtension,
  parseManifestToml,
  parseRoutingPolicy,
  RoutingPolicyError,
} from './routing-document.ts';

type Plain = Record<string, unknown>;

/** A mutable copy of the repository policy, the baseline every negative case changes once. */
function policy(): Plain {
  return structuredClone(loadRoutingPolicy().policy) as unknown as Plain;
}

function section(root: Plain, key: string): Plain {
  return root[key] as Plain;
}

function refuses(value: Plain, message: string, manifestVersion = 1): void {
  assertThrows(() => parseRoutingPolicy(value, manifestVersion), RoutingPolicyError, message);
}

Deno.test('the repository manifest and policy load through the manifest path', () => {
  const loaded = loadRoutingPolicy();
  assertEquals(loaded.manifestPath, '.harness/harness.toml');
  assertEquals(loaded.extension, {
    version: 1,
    activation: 'explicit',
    policy: DEFAULT_ROUTING_POLICY_PATH,
  });
  assertEquals(loaded.policyPath, loaded.extension.policy);
  assertEquals(Object.isFrozen(loaded.policy.models), true);
  assertEquals(parseRoutingPolicy(policy(), 1), loaded.policy);
});

Deno.test('(a) a model with both id and latest is refused', () => {
  const value = policy();
  const model = section(section(value, 'models'), 'opus');
  model.id = 'fixture-wire-id';
  refuses(value, 'has both "id" and "latest"');
});

Deno.test('neither id nor latest on a model is refused', () => {
  const value = policy();
  section(value, 'models').neon = { family: 'google' };
  refuses(value, 'needs "id" or "latest"');
});

Deno.test('(b) an unknown model reference is refused', () => {
  const value = policy();
  section(value, 'roles').builder = ['neon', 'unknown-model'];
  refuses(value, 'names unknown model "unknown-model"');
});

Deno.test('(b) an unknown role reference is refused', () => {
  const value = policy();
  section(section(value, 'tasks'), 'complex').finalReview = 'unknown_role';
  refuses(value, 'names unknown role "unknown_role"');
});

Deno.test('(c) a policy version that differs from the manifest is refused', () => {
  const value = policy();
  value.version = 2;
  refuses(value, 'does not match the manifest version');
});

Deno.test('(d) a policy without tasks.default is refused', () => {
  const value = policy();
  delete section(value, 'tasks').default;
  refuses(value, 'tasks.default: is required');
});

Deno.test('(e) an iterate step naming a role other than review.iterativeRole is refused', () => {
  const value = policy();
  section(section(value, 'tasks'), 'standard').iterate = 'complex_reviewer';
  refuses(value, 'must be review.iterativeRole');
});

Deno.test('(f) an unknown override scope is refused', () => {
  const value = policy();
  section(value, 'override').scopes = ['project', 'organization'];
  refuses(value, '"organization" is not a known scope');
});

Deno.test('an unknown top-level key is refused', () => {
  const value = policy();
  value.description = 'not part of the format';
  refuses(value, 'is not a known top-level key');
});

Deno.test('rule shapes the resolver depends on are refused when broken', () => {
  const noReview = policy();
  delete section(section(noReview, 'tasks'), 'default').review;
  refuses(noReview, 'must follow a non-iterative review');

  const iterativeFirst = policy();
  section(section(iterativeFirst, 'tasks'), 'rfc').review = 'iterative_reviewer';
  refuses(iterativeFirst, 'cannot be the iterative role');

  const condition = policy();
  section(condition, 'roles').builder = [{ model: 'neon', when: 'weekends' }, 'opus'];
  refuses(condition, 'is not a known condition');

  const locked = policy();
  section(locked, 'override').locked = ['review.missing'];
  refuses(locked, 'names no policy key');

  const order = policy();
  order.subscriptions = ['openrouter', 'codex'];
  refuses(order, 'must end with openrouter');
});

Deno.test('the manifest parser reads the extension table and refuses what it cannot read', () => {
  const manifest = parseManifestToml(
    '# comment\nversion = 1\n\n[extensions.model-routing]\nversion = 1\n' +
      'activation = "explicit"\n',
  );
  assertEquals(modelRoutingExtension(manifest).policy, DEFAULT_ROUTING_POLICY_PATH);
  assertThrows(() => parseManifestToml('version = [1]\n'), RoutingPolicyError, 'unsupported');
  assertThrows(
    () => parseManifestToml('[extensions.__proto__]\npolluted = true\n'),
    RoutingPolicyError,
    'reserved name',
  );
  assertEquals(({} as Record<string, unknown>).polluted, undefined);
  assertThrows(
    () =>
      modelRoutingExtension(
        parseManifestToml(
          'version = 1\n[extensions.model-routing]\nversion = 1\n' +
            'activation = "explicit"\npolicy = "../outside.json"\n',
        ),
      ),
    RoutingPolicyError,
    'repository-relative',
  );
  assertThrows(
    () => modelRoutingExtension(parseManifestToml('version = 1\n')),
    RoutingPolicyError,
    'extensions.model-routing: is missing',
  );
});

Deno.test('loading follows the manifest policy path and checks its version', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'routing-manifest-' });
  try {
    const root = toFileUrl(`${dir}/`);
    await Deno.mkdir(`${dir}/.harness`);
    await Deno.mkdir(`${dir}/custom`);
    await Deno.writeTextFile(`${dir}/custom/policy.json`, JSON.stringify(policy()));
    await Deno.writeTextFile(
      `${dir}/.harness/harness.toml`,
      'version = 1\n\n[extensions.model-routing]\nversion = 1\nactivation = "explicit"\n' +
        'policy = "custom/policy.json"\n',
    );
    assertEquals(loadRoutingPolicy(root).policyPath, 'custom/policy.json');

    const mismatch = await Deno.makeTempDir({ prefix: 'routing-mismatch-' });
    try {
      const value = policy();
      value.version = 2;
      await Deno.mkdir(`${mismatch}/.harness`);
      await Deno.writeTextFile(`${mismatch}/.harness/routing.json`, JSON.stringify(value));
      await Deno.writeTextFile(
        `${mismatch}/.harness/harness.toml`,
        'version = 1\n[extensions.model-routing]\nversion = 1\nactivation = "explicit"\n',
      );
      assertThrows(
        () => loadRoutingPolicy(toFileUrl(`${mismatch}/`)),
        RoutingPolicyError,
        'does not match the manifest version',
      );
    } finally {
      await Deno.remove(mismatch, { recursive: true });
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
