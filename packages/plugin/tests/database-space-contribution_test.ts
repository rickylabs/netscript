import { assertEquals } from '@std/assert';
import {
  type DatabaseSpaceContribution,
  definePlugin,
  evaluateDatabaseSpaceCondition,
  resolveDatabaseSpaceDialectBinding,
  verifyPlugin,
} from '../mod.ts';
import { validatePluginComposition } from '../src/config/mod.ts';

Deno.test('DatabaseSpaceContribution dialectModules resolves all five dialects while preserving id uniqueness', () => {
  const multiDialect: DatabaseSpaceContribution = {
    id: 'ns_sagas',
    dialect: 'postgres',
    module: '@netscript/plugin-sagas/database/postgres',
    export: 'nsSagasSpace',
    requires: ['skipLocked'],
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
  };

  assertEquals(
    resolveDatabaseSpaceDialectBinding(multiDialect, 'postgres')?.export,
    'nsSagasSpace',
  );
  assertEquals(
    resolveDatabaseSpaceDialectBinding(multiDialect, 'mysql')?.module,
    '@netscript/plugin-sagas/database/mysql',
  );
  assertEquals(
    resolveDatabaseSpaceDialectBinding(multiDialect, 'mssql')?.module,
    '@netscript/plugin-sagas/database/mssql',
  );
  assertEquals(resolveDatabaseSpaceDialectBinding(multiDialect, 'sqlite')?.requires, []);
  assertEquals(
    resolveDatabaseSpaceDialectBinding(multiDialect, 'turso')?.export,
    'nsSagasTursoSpace',
  );

  const manifest = definePlugin('@example/sagas', '1.0.0')
    .withDatabaseSpaces([multiDialect])
    .build();
  const ok = verifyPlugin(manifest, {
    name: '@example/sagas',
    databaseSpaces: [{
      id: 'ns_sagas',
      dialect: 'postgres',
      dialects: ['postgres', 'mysql', 'mssql', 'sqlite', 'turso'],
      message: 'missing all five dialects',
    }],
  });
  assertEquals(ok.ok, true);

  const missing = verifyPlugin(manifest, {
    name: '@example/sagas',
    databaseSpaces: [{
      id: 'ns_sagas',
      dialects: ['postgres', 'pglite'],
      message: 'missing pglite dialect',
    }],
  });
  assertEquals(missing.ok, false);
  assertEquals(missing.findings, ['missing pglite dialect']);
});

Deno.test('PluginBuilder.withDatabaseSpaces validates, merges, and verifies database space contributions', () => {
  const authSpace: DatabaseSpaceContribution = {
    id: 'ns_auth',
    dialect: 'postgres',
    module: '@netscript/plugin-auth/database/postgres',
    export: 'nsAuthSpace',
    when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' },
  };
  const sagasSpace: DatabaseSpaceContribution = {
    id: 'ns_sagas',
    dialect: 'postgres',
    module: '@netscript/plugin-sagas/database/postgres',
    export: 'nsSagasSpace',
    requires: ['skipLocked'],
    grants: [{ role: 'tenant_runtime', table: 'netscript_command_outbox', privileges: ['INSERT'] }],
  };

  const authManifest = definePlugin('@example/auth', '1.0.0')
    .withDatabaseSpaces([authSpace])
    .build();
  const sagasManifest = definePlugin('@example/sagas', '1.0.0')
    .withDatabaseSpaces([sagasSpace])
    .build();

  const composed = validatePluginComposition([authManifest, sagasManifest]);
  assertEquals(composed.ok, true);
  if (!composed.ok) return;
  assertEquals(composed.composition.contributions.databaseSpaces, [authSpace, sagasSpace]);

  const verification = verifyPlugin(sagasManifest, {
    name: '@example/sagas',
    version: '1.0.0',
    databaseSpaces: [{
      id: 'ns_sagas',
      dialect: 'postgres',
      module: '@netscript/plugin-sagas/database/postgres',
      export: 'nsSagasSpace',
      message: 'missing ns_sagas space',
    }],
  });
  assertEquals(verification.ok, true);
  assertEquals(verification.findings, []);

  const failed = verifyPlugin(authManifest, {
    name: '@example/auth',
    databaseSpaces: [{
      id: 'ns_missing',
      message: 'missing ns_missing space',
    }],
  });
  assertEquals(failed.ok, false);
  assertEquals(failed.findings, ['missing ns_missing space']);
});

Deno.test('validatePluginComposition rejects colliding root databaseSpace ids across plugins', () => {
  const first = definePlugin('@example/one', '1.0.0')
    .withDatabaseSpaces([{
      id: 'ns_shared',
      dialect: 'postgres',
      module: '@example/one/database/postgres',
      export: 'space',
    }])
    .build();
  const second = definePlugin('@example/two', '1.0.0')
    .withDatabaseSpaces([{
      id: 'ns_shared',
      dialect: 'postgres',
      module: '@example/two/database/postgres',
      export: 'space',
    }])
    .build();

  const result = validatePluginComposition([first, second]);
  assertEquals(result.ok, false);
  if (result.ok) return;
  assertEquals(result.diagnostics.some((d) => d.axis === 'databaseSpaces'), true);
});

Deno.test('evaluateDatabaseSpaceCondition handles omitted, string, and boolean guards', () => {
  assertEquals(evaluateDatabaseSpaceCondition({}, {}), true);
  assertEquals(
    evaluateDatabaseSpaceCondition(
      { when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' } },
      { NETSCRIPT_AUTH_BACKEND: 'kv-oauth' },
    ),
    false,
  );
  assertEquals(
    evaluateDatabaseSpaceCondition(
      { when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' } },
      { NETSCRIPT_AUTH_BACKEND: 'better-auth' },
    ),
    true,
  );
  assertEquals(
    evaluateDatabaseSpaceCondition(
      { when: { configKey: 'ENABLE_SQL', equals: true } },
      { ENABLE_SQL: 'true' },
    ),
    true,
  );
  assertEquals(
    evaluateDatabaseSpaceCondition(
      { when: { configKey: 'ENABLE_SQL', equals: true } },
      { ENABLE_SQL: false },
    ),
    false,
  );
});
