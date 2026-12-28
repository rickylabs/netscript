import { assertEquals, assertRejects } from 'jsr:@std/assert@^1';

import type { DeployTargetPort } from '../../../../kernel/domain/deploy/deploy-target-port.ts';
import type { DenoDeployTargetDefaults } from '../../../../kernel/domain/deploy/deno-deploy-target.ts';
import { createDenoDeployCommand } from './deno-deploy-command.ts';

Deno.test('deno-deploy command advertises only supported operations and rejects down without shelling', async () => {
  const created: DenoDeployTargetDefaults[] = [];
  const command = createDenoDeployCommand({
    loadConfig: () => Promise.reject(new Error('no config')),
    resolveProjectRoot: (dir?: string) => Promise.resolve(dir ?? '/proj'),
    createTarget: (defaults) => {
      created.push(defaults);
      return {
        key: 'deno-deploy',
        label: 'Deno Deploy',
        operations: ['plan', 'up', 'status', 'logs'],
        status: () => Promise.resolve({ target: 'deno-deploy', operation: 'status', message: '' }),
        logs: () => Promise.resolve({ target: 'deno-deploy', operation: 'logs', message: '' }),
      } satisfies DeployTargetPort;
    },
  }).reset().throwErrors();

  const subcommands = command.getCommands().map((sub: { getName(): string }) => sub.getName())
    .sort();
  assertEquals(subcommands, ['logs', 'plan', 'status', 'up']);

  await assertRejects(() => command.parse(['down']), Error, 'Unknown command "down"');
  assertEquals(created.length, 0);
});

Deno.test('deno-deploy command forwards --once on logs and resolves status flags', async () => {
  const created: DenoDeployTargetDefaults[] = [];
  const invoked: string[] = [];
  const command = createDenoDeployCommand({
    loadConfig: () => Promise.reject(new Error('no config')),
    resolveProjectRoot: (dir?: string) => Promise.resolve(dir ?? '/proj'),
    createTarget: (defaults) => {
      created.push(defaults);
      return {
        key: 'deno-deploy',
        label: 'Deno Deploy',
        operations: ['plan', 'up', 'status', 'logs'],
        status: () => {
          invoked.push('status');
          return Promise.resolve({ target: 'deno-deploy', operation: 'status', message: '' });
        },
        logs: () => {
          invoked.push('logs');
          return Promise.resolve({ target: 'deno-deploy', operation: 'logs', message: '' });
        },
      } satisfies DeployTargetPort;
    },
  }).reset().throwErrors();

  await command.parse(['status', '--org', 'acme', '--app', 'orders']);
  await command.parse(['logs', '--org', 'acme', '--app', 'orders']);
  await command.parse(['logs', '--org', 'acme', '--app', 'orders', '--once']);

  assertEquals(invoked, ['status', 'logs', 'logs']);
  assertEquals(created[0], {
    org: 'acme',
    app: 'orders',
    prod: false,
    entrypoint: undefined,
    envFile: undefined,
  });
  assertEquals(created[1]?.once, undefined);
  assertEquals(created[2]?.once, true);
});
