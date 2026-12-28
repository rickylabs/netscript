import { assert, assertEquals } from '@std/assert';
import { createExecuteCommandFlow } from '../src/application/flows/execute-command-flow.ts';
import { createListCommandsFlow } from '../src/application/flows/list-commands-flow.ts';
import type { CommandExecutorPort } from '../src/domain/command-executor-port.ts';
import { decideCommand, DEFAULT_COMMAND_POLICY } from '../src/domain/command-policy.ts';

Deno.test('default command policy enforces allow, confirm, and deny tiers with default deny', () => {
  const cases: Array<[string[], 'allow' | 'confirm' | 'deny', boolean, boolean, string]> = [
    [['db', 'list'], 'allow', true, false, 'allow_db_list'],
    [['db', 'plan'], 'allow', true, false, 'allow_db_plan'],
    [['db', 'check'], 'allow', true, false, 'allow_db_check'],
    [['db', 'status'], 'allow', true, false, 'allow_db_status'],
    [['db', 'doctor'], 'allow', true, false, 'allow_db_doctor'],
    [['db', 'sync', 'status'], 'allow', true, false, 'allow_db_sync_status'],
    [['plugin', 'db', 'emit', '--verify'], 'allow', true, false, 'allow_plugin_db_emit_verify'],
    [['db', 'migrate'], 'confirm', false, true, 'confirm_db_migrate'],
    [['db', 'deploy'], 'confirm', false, true, 'confirm_db_deploy'],
    [['db', 'generate'], 'confirm', false, true, 'confirm_db_generate'],
    [['db', 'pull'], 'confirm', false, true, 'confirm_db_pull'],
    [['db', 'seed'], 'confirm', false, true, 'confirm_db_seed'],
    [['db', 'init'], 'deny', false, false, 'default_deny'],
    [['db', 'introspect'], 'deny', false, false, 'default_deny'],
    [['db', 'reset'], 'deny', false, false, 'deny_db_reset'],
    [['db', 'push'], 'deny', false, false, 'deny_db_push'],
    [['db', 'studio'], 'deny', false, false, 'deny_db_studio'],
    [['plugin', 'install'], 'allow', true, false, 'allow_plugin_install'],
    [['plugin', 'doctor'], 'allow', true, false, 'allow_plugin_doctor'],
    [['service', 'status'], 'deny', false, false, 'default_deny'],
    [['plugin', 'add'], 'deny', false, false, 'default_deny'],
    [['ui'], 'deny', false, false, 'default_deny'],
    [['ui:list'], 'allow', true, false, 'allow_ui_list'],
    [['ui:update'], 'allow', true, false, 'allow_ui_update'],
    [['ui:remove'], 'deny', false, false, 'deny_ui_remove'],
    [['deploy'], 'deny', false, false, 'deny_deploy'],
    [['unknown'], 'deny', false, false, 'default_deny'],
  ];
  for (const [path, tier, allowed, requiresConfirmation, rule] of cases) {
    assertEquals(decideCommand(DEFAULT_COMMAND_POLICY, path), {
      tier,
      allowed,
      requiresConfirmation,
      rule,
    });
  }
  assertEquals(
    decideCommand({
      allow: [{ name: 'broad', prefix: ['db'] }],
      deny: [{ name: 'specific', prefix: ['db', 'reset'] }],
    }, ['db', 'reset']),
    { tier: 'deny', allowed: false, requiresConfirmation: false, rule: 'specific' },
  );
});

Deno.test('execute command allows plugin install supplied through command args', async () => {
  const calls: Array<{ readonly path: readonly string[]; readonly args: readonly string[] }> = [];
  const executor: CommandExecutorPort = {
    identity: { mode: 'host', version: '9.9.9', command: ['netscript'] },
    execute: (input) => {
      calls.push(input);
      return Promise.resolve({
        executor: executor.identity,
        status: 'pass',
        exitCode: 0,
        durationMs: 1,
        outputTail: '',
        truncated: false,
        timedOut: false,
      });
    },
  };

  const result = await createExecuteCommandFlow(executor)({
    command: 'plugin',
    args: ['install', 'workers'],
  });

  assert(result.ok);
  assertEquals(calls, [{ path: ['plugin'], args: ['install', 'workers'] }]);
});

Deno.test('list commands filters and limits dynamic catalog results', async () => {
  const flow = createListCommandsFlow({
    listCommands: () =>
      Promise.resolve([
        { path: 'db migrate', description: 'Apply migrations', usage: '[--project-root PATH]' },
        { path: 'plugin list', description: 'List plugins', usage: '' },
        { path: 'db status', description: 'Show database status', usage: '' },
      ]),
  }, { mode: 'host', version: '9.9.9', command: ['netscript'] });
  const result = await flow({ filter: 'db', limit: 1 });
  assert(result.ok);
  assertEquals(result.value, {
    count: 1,
    commands: [{
      path: 'db migrate',
      description: 'Apply migrations',
      usage: '[--project-root PATH]',
    }],
    executor: { mode: 'host', version: '9.9.9', command: ['netscript'] },
  });
});

Deno.test('execute command rejects denied paths before calling executor', async () => {
  let called = false;
  const executor: CommandExecutorPort = {
    identity: { mode: 'host', version: '9.9.9', command: ['netscript'] },
    execute: () => {
      called = true;
      return Promise.resolve({
        executor: executor.identity,
        status: 'pass',
        exitCode: 0,
        durationMs: 1,
        outputTail: '',
        truncated: false,
        timedOut: false,
      });
    },
  };
  const result = await createExecuteCommandFlow(executor)({ command: 'db reset', args: [] });
  assert(!result.ok);
  assertEquals(result.error.code, 'command_denied');
  assertEquals(result.error.status, 'deny_db_reset');
  assertEquals(called, false);
});
