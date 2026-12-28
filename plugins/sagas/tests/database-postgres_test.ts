import { assertEquals, assertThrows } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { sagasPlugin } from '../mod.ts';
import {
  createDrizzlePostgresSagaTransitionStore,
  NetScriptCommandOutboxSchema,
  nsSagasMigrations,
  nsSagasSchema,
  nsSagasSpace,
  SagaInstanceSchema,
} from '../database/postgres/mod.ts';
import { nsSagasSpaceEmission } from '../database/postgres/emission.ts';
import { verifySagasPlugin } from '../verify-plugin.ts';

Deno.test('ns_sagas generated files match deterministic emitSpace output and encode native constraints', async () => {
  const base = new URL('../database/postgres/', import.meta.url);
  const files = {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
  };
  await verifyEmission(nsSagasSpaceEmission, files);

  assertEquals(nsSagasSpace.id, 'ns_sagas');
  assertEquals(nsSagasSpace.dialect, 'postgres');
  assertEquals(nsSagasMigrations.map(({ id }) => id), [
    '0001_init',
    '0002_outbox_recovery',
    '0003_outbox_recovery_validate',
    '0004_outbox_recovery_indexes',
  ]);
  const sqlText = nsSagasMigrations[0]!.sql;
  assertEquals(sqlText.includes('saga_instances_status_check'), true);
  assertEquals(sqlText.includes('netscript_command_outbox_attempt_count_check'), true);
  assertEquals(sqlText.includes('command_outbox_acceptance'), true);
  assertEquals(sqlText.includes('command_outbox_lease'), true);
  assertEquals(sqlText.includes('command_outbox_due'), true);
  assertEquals(sqlText.includes('USING gin ("tags")'), true);

  assertEquals('sagaRuntimeState' in nsSagasSchema, true);
  assertEquals('netscriptCommandOutbox' in nsSagasSchema, true);

  const instanceDto = SagaInstanceSchema.parse({
    id: 'inst_1',
    sagaName: 'OrderSaga',
    correlationId: 'order-1',
    version: 1,
    status: 'running',
    isCompleted: false,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
  });
  assertEquals(instanceDto.status, 'running');

  const outboxDto = NetScriptCommandOutboxSchema.parse({
    id: 'out_1',
    executionId: 'exec_1',
    commandName: 'orders.charge',
    commandVersion: 1,
    destination: 'payments',
    topic: 'commands',
    payloadJson: '{}',
    dedupeKey: 'dk-1',
    correlationId: 'order-1',
    availableAt: '2026-12-22T00:00:00.000Z',
    attemptCount: 0,
  });
  assertEquals(outboxDto.attemptCount, 0);
});

Deno.test('sagasPlugin manifest exposes ns_sagas DatabaseSpaceContribution with skipLocked and outbox grant', () => {
  const space = sagasPlugin.contributions.databaseSpaces?.find((s) => s.id === 'ns_sagas');
  assertEquals(space, {
    id: 'ns_sagas',
    dialect: 'postgres',
    module: '@netscript/plugin-sagas/database/postgres',
    export: 'nsSagasSpace',
    requires: ['skipLocked'],
    grants: [{ role: 'tenant_runtime', table: 'netscript_command_outbox', privileges: ['INSERT'] }],
    dialectModules: {
      postgres: {
        module: '@netscript/plugin-sagas/database/postgres',
        export: 'nsSagasSpace',
        requires: ['skipLocked'],
      },
      mysql: {
        module: '@netscript/plugin-sagas/database/mysql',
        export: 'nsSagasSpace',
        requires: ['skipLocked'],
      },
      mssql: {
        module: '@netscript/plugin-sagas/database/mssql',
        export: 'nsSagasSpace',
        requires: ['skipLocked'],
      },
      sqlite: {
        module: '@netscript/plugin-sagas/database/sqlite',
        export: 'nsSagasSpace',
        requires: [],
      },
      turso: {
        module: '@netscript/plugin-sagas/database/sqlite',
        export: 'nsSagasTursoSpace',
        requires: [],
      },
    },
  });

  const verification = verifySagasPlugin();
  assertEquals(verification.ok, true);
  assertEquals(verification.findings, []);

  assertThrows(
    () =>
      createDrizzlePostgresSagaTransitionStore(
        {
          spaces: { ns_sagas: { execute: () => Promise.reject(new Error('unused')) } },
          withSpaces: () => Promise.reject(new Error('unused')),
        },
        { transactionTimeoutMs: 0 },
      ),
    TypeError,
    'finite transaction timeout',
  );
});
