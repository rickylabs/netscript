import { assert, assertEquals } from 'jsr:@std/assert@^1';
import { inspectPlugin } from '@netscript/plugin';
import { sagasPlugin } from '../../mod.ts';
import { verifySagasPlugin } from '../../verify-plugin.ts';
import denoJson from '../../deno.json' with { type: 'json' };

Deno.test('sagasPlugin manifest exposes dependencies, service, schema, contract, config, and Aspire axes', () => {
  assertEquals(sagasPlugin.name, '@netscript/plugin-sagas');
  assertEquals(sagasPlugin.version, denoJson.version);
  assertEquals(sagasPlugin['type'], 'background-processor');

  assert(sagasPlugin.dependencies?.workers);
  assert(sagasPlugin.dependencies?.streams);
  assert(sagasPlugin.contributions.services?.some((service) => service.name === 'sagas-api'));
  assert(
    sagasPlugin.contributions.databaseSchemas?.some((schema) =>
      schema.path === './database/sagas.prisma' && schema.engine === 'postgres'
    ),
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

Deno.test('sagas declares the shipped outbox constraint migration', async () => {
  const contribution = sagasPlugin.contributions.migrations?.find((entry) =>
    entry.name === 'command-outbox'
  );
  assertEquals(contribution?.path, './database/command-outbox.migration.sql');
  const sql = await Deno.readTextFile(
    new URL('../../database/command-outbox.migration.sql', import.meta.url),
  );
  for (
    const constraint of ['command_outbox_lease', 'command_outbox_acceptance', 'attempt_count >= 0']
  ) assert(sql.includes(constraint));
});

Deno.test('sagas declares the canonical instance-status backfill migration', async () => {
  const contribution = sagasPlugin.contributions.migrations?.find((entry) =>
    entry.name === 'instance-status'
  );
  assertEquals(contribution?.path, './database/instance-status.migration.sql');
  const sql = await Deno.readTextFile(
    new URL('../../database/instance-status.migration.sql', import.meta.url),
  );
  assert(sql.includes('UPDATE saga_instances'));
  assert(sql.includes('saga_instances_status_check'));
});

Deno.test('sagas declares the additive command-outbox-partial-index migration without mutating command-outbox', async () => {
  const contribution = sagasPlugin.contributions.migrations?.find((entry) =>
    entry.name === 'command-outbox-partial-index'
  );
  assertEquals(contribution?.path, './database/command-outbox-partial-index.migration.sql');
  const outboxSql = await Deno.readTextFile(
    new URL('../../database/command-outbox.migration.sql', import.meta.url),
  );
  assert(!outboxSql.includes('command_outbox_due'));
  const partialIndexSql = await Deno.readTextFile(
    new URL('../../database/command-outbox-partial-index.migration.sql', import.meta.url),
  );
  assert(
    partialIndexSql.includes(
      'CREATE INDEX command_outbox_due ON netscript_command_outbox (available_at, id) WHERE published_at IS NULL AND terminal_at IS NULL;',
    ),
  );
});
