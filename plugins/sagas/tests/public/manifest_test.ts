import { assert, assertEquals } from 'jsr:@std/assert@^1';
import { inspectPlugin } from '@netscript/plugin';
import { sagasPlugin } from '../../mod.ts';
import { verifySagasPlugin } from '../../verify-plugin.ts';
import denoJson from '../../deno.json' with { type: 'json' };

Deno.test('sagasPlugin manifest exposes dependencies, service, Drizzle spaces, contract, config, and Aspire axes', () => {
  assertEquals(sagasPlugin.name, '@netscript/plugin-sagas');
  assertEquals(sagasPlugin.version, denoJson.version);
  assertEquals(sagasPlugin['type'], 'background-processor');

  assert(sagasPlugin.dependencies?.workers);
  assert(sagasPlugin.dependencies?.streams);
  assert(sagasPlugin.contributions.services?.some((service) => service.name === 'sagas-api'));
  const space = sagasPlugin.contributions.databaseSpaces?.find((entry) => entry.id === 'ns_sagas');
  assert(space !== undefined);
  assertEquals(
    Object.keys(space.dialectModules ?? {}).sort(),
    ['mssql', 'mysql', 'postgres', 'sqlite', 'turso'],
  );
  assert(
    sagasPlugin.contributions.contractVersions?.some((contract) =>
      contract.version === 'v1' && contract.loader === './contracts/v1/mod.ts'
    ),
  );
  assert(
    sagasPlugin.contributions.runtimeConfigTopics?.some((topic) => topic.name === 'sagas'),
  );
  assertEquals(sagasPlugin.contributions.aspire, './src/aspire/mod.ts');

  const inspection = inspectPlugin(sagasPlugin);
  assertEquals(inspection.target, '@netscript/plugin-sagas');
  assertEquals(inspection.details.version, denoJson.version);
  assertEquals(
    inspection.details.contributionGroups,
    Object.keys(sagasPlugin.contributions).length,
  );

  const verification = verifySagasPlugin();
  assertEquals(verification.ok, true);
  assertEquals(verification.findings, []);
});

Deno.test('sagas Drizzle PostgreSQL schema ships outbox CHECK constraints, partial index, and lifecycle CHECK', async () => {
  const schemaSource = await Deno.readTextFile(
    new URL('../../database/postgres/schema.ts', import.meta.url),
  );
  for (
    const token of [
      'command_outbox_lease',
      'command_outbox_acceptance',
      'command_outbox_attempt_count',
      'command_outbox_due',
      'saga_instances_status_check',
    ]
  ) {
    assert(schemaSource.includes(token), `Expected postgres schema to contain ${token}`);
  }
});
