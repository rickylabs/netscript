import { assert, assertEquals, assertThrows } from '@std/assert';
import { toFileUrl } from '@std/path';
import { HARNESS_CONFIG_PATH, HarnessConfigError, loadHarnessConfig } from './harness-config.ts';

Deno.test('the repository harness.config.json loads from the root for the viewer', () => {
  const loaded = loadHarnessConfig();
  assertEquals(HARNESS_CONFIG_PATH, 'harness.config.json');
  assertEquals(loaded.version, 1);
  assertEquals(Object.isFrozen(loaded.routing.models), true);
  assertEquals(Object.isFrozen(loaded.routing.tasks.standard.labels), true);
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

Deno.test('reader errors direct the user to deno task harness:config:validate', async () => {
  const missingDir = await Deno.makeTempDir({ prefix: 'harness-config-missing-' });
  const badJsonDir = await Deno.makeTempDir({ prefix: 'harness-config-bad-json-' });
  const noRoutingDir = await Deno.makeTempDir({ prefix: 'harness-config-no-routing-' });
  const versionDir = await Deno.makeTempDir({ prefix: 'harness-config-version-' });
  const noDefaultDir = await Deno.makeTempDir({ prefix: 'harness-config-no-default-' });
  try {
    assertThrows(
      () => loadHarnessConfig(toFileUrl(`${missingDir}/`)),
      HarnessConfigError,
      'deno task harness:config:validate',
    );
    await Deno.writeTextFile(`${badJsonDir}/harness.config.json`, '{not json');
    assertThrows(
      () => loadHarnessConfig(toFileUrl(`${badJsonDir}/`)),
      HarnessConfigError,
      'deno task harness:config:validate',
    );
    await Deno.writeTextFile(`${noRoutingDir}/harness.config.json`, '{"version":1}');
    assertThrows(
      () => loadHarnessConfig(toFileUrl(`${noRoutingDir}/`)),
      HarnessConfigError,
      'deno task harness:config:validate',
    );
    const repository = JSON.parse(await Deno.readTextFile(HARNESS_CONFIG_PATH));
    await Deno.writeTextFile(
      `${versionDir}/harness.config.json`,
      JSON.stringify({ ...repository, version: 2 }),
    );
    assertThrows(
      () => loadHarnessConfig(toFileUrl(`${versionDir}/`)),
      HarnessConfigError,
      'version 2 is not readable',
    );
    const { default: _default, ...otherTasks } = repository.routing.tasks;
    await Deno.writeTextFile(
      `${noDefaultDir}/harness.config.json`,
      JSON.stringify({ ...repository, routing: { ...repository.routing, tasks: otherTasks } }),
    );
    assertThrows(
      () => loadHarnessConfig(toFileUrl(`${noDefaultDir}/`)),
      HarnessConfigError,
      'routing.tasks.default',
    );
  } finally {
    await Deno.remove(missingDir, { recursive: true });
    await Deno.remove(badJsonDir, { recursive: true });
    await Deno.remove(noRoutingDir, { recursive: true });
    await Deno.remove(versionDir, { recursive: true });
    await Deno.remove(noDefaultDir, { recursive: true });
  }
});
