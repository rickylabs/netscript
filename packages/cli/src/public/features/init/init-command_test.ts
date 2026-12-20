import { assertEquals, assertRejects } from '@std/assert';
import { DEFAULT_STARTER_REGISTRY } from '../../../kernel/application/registries/starter-registry.ts';
import type { InitPipelineContext } from '../../../kernel/application/scaffold/context.ts';
import { validateOptions } from '../../../kernel/application/scaffold/validate-init.ts';
import { SHOP_STARTER } from '../../../kernel/domain/scaffold/starters.ts';
import type { PromptPort } from '../../../kernel/ports/prompt-port.ts';
import { createInitCommand } from './init-command.ts';
import { resolveInteractiveInitInput } from './init-interactive.ts';

const noopPrompt: PromptPort = {
  input: () => Promise.resolve('unused'),
  confirm: () => Promise.resolve(false),
  select: (_message, options) => Promise.resolve(options[0]),
};

Deno.test('init --from rejects unknown starters before writing', async () => {
  const command = createInitCommand({
    initAgent: () => Promise.reject(new Error('agent init must not run')),
    initContext: {} as never,
    defaultProjectName: () => 'preset-smoke',
    prompt: noopPrompt,
  });

  const names = DEFAULT_STARTER_REGISTRY.entries().map(([id]) => id);
  await assertRejects(
    () => command.parse(['--from', 'api-only']),
    Error,
    `Unknown starter "api-only". Available starters: ${names.join(', ')}.`,
  );
});

Deno.test('init defaults cache on with garnet backend in non-interactive mode', async () => {
  const validated = await validateOptions(fakeInitContext(), {
    name: 'cache-defaults',
    importMode: 'jsr',
    force: true,
    ci: true,
    yes: false,
    dryRun: true,
    noGit: true,
    noAspire: false,
  });

  assertEquals(validated.cache, true);
  assertEquals(validated.cacheBackend, 'garnet');
  assertEquals(validated.modelName, 'User');
});

Deno.test('init derives an omitted app name from the project name', async () => {
  const validated = await validateOptions(fakeInitContext(), {
    name: 'inventory-console',
    importMode: 'jsr',
    force: true,
    ci: true,
    yes: false,
    dryRun: true,
    noGit: true,
    noAspire: false,
  });

  assertEquals(validated.appName, 'inventory-console-web');
});

Deno.test('init keeps an explicit app name authoritative', async () => {
  const validated = await validateOptions(fakeInitContext(), {
    name: 'inventory-console',
    appName: 'backoffice',
    importMode: 'jsr',
    force: true,
    ci: true,
    yes: false,
    dryRun: true,
    noGit: true,
    noAspire: false,
  });

  assertEquals(validated.appName, 'backoffice');
});

Deno.test('init derives Prisma model name from service name', async () => {
  const validated = await validateOptions(fakeInitContext(), {
    name: 'crud-defaults',
    importMode: 'jsr',
    force: true,
    ci: true,
    yes: false,
    dryRun: true,
    noGit: true,
    noAspire: false,
    dbEngine: 'postgres',
    includeExampleService: true,
    serviceName: 'products',
  });

  assertEquals(validated.serviceName, 'products');
  assertEquals(validated.modelName, 'Product');
});

Deno.test('init generates a stable high-range standalone service port', async () => {
  const options = {
    name: 'high-port-defaults',
    importMode: 'jsr' as const,
    force: true,
    ci: true,
    yes: false,
    dryRun: true,
    noGit: true,
    noAspire: false,
    dbEngine: 'postgres' as const,
    includeExampleService: true,
    serviceName: 'users',
  };

  const first = await validateOptions(fakeInitContext(), options);
  const second = await validateOptions(fakeInitContext(), options);

  assertEquals(first.servicePort, second.servicePort);
  assertEquals((first.servicePort ?? 0) >= 49_152, true);
});

Deno.test('init accepts validated Prisma model name override', async () => {
  const validated = await validateOptions(fakeInitContext(), {
    name: 'crud-override',
    importMode: 'jsr',
    force: true,
    ci: true,
    yes: false,
    dryRun: true,
    noGit: true,
    noAspire: false,
    dbEngine: 'postgres',
    includeExampleService: true,
    serviceName: 'products',
    modelName: 'InventoryItem',
  });

  assertEquals(validated.modelName, 'InventoryItem');
});

Deno.test('init rejects invalid Prisma model name override', async () => {
  await assertRejects(
    () =>
      validateOptions(fakeInitContext(), {
        name: 'crud-invalid',
        importMode: 'jsr',
        force: true,
        ci: true,
        yes: false,
        dryRun: true,
        noGit: true,
        noAspire: false,
        dbEngine: 'postgres',
        includeExampleService: true,
        serviceName: 'products',
        modelName: 'inventory-item',
      }),
    Error,
    'Invalid model name',
  );
});

Deno.test('interactive init prompts for all missing scaffold choices', async () => {
  const calls: string[] = [];
  const prompt: PromptPort = {
    input(message, options) {
      calls.push(`input:${message}:${options?.defaultValue ?? ''}`);
      if (message === 'Project name') return Promise.resolve('interactive-app');
      if (message === 'Example service name') return Promise.resolve('billing');
      if (message === 'Frontend application name') return Promise.resolve('console');
      return Promise.resolve(options?.defaultValue ?? '');
    },
    confirm(message, options) {
      calls.push(`confirm:${message}:${String(options?.defaultValue)}`);
      return Promise.resolve(true);
    },
    select(message, options, config) {
      calls.push(`select:${message}:${config?.defaultValue ?? ''}`);
      if (message === 'Database engine') {
        return Promise.resolve('postgres' as typeof options[number]);
      }
      if (message === 'Cache backend') return Promise.resolve('garnet' as typeof options[number]);
      return Promise.resolve(options[0]);
    },
  };

  const resolved = await resolveInteractiveInitInput(
    prompt,
    {},
    undefined,
    () => 'cwd-name',
    true,
  );

  assertEquals(resolved.name, 'interactive-app');
  assertEquals(resolved.options.appName, 'console');
  assertEquals(resolved.options.db, 'postgres');
  assertEquals(resolved.options.service, true);
  assertEquals(resolved.options.serviceName, 'billing');
  assertEquals(resolved.options.cache, true);
  assertEquals(resolved.options.cacheBackend, 'garnet');
  assertEquals(calls, [
    'input:Project name:cwd-name',
    'select:Database engine:none',
    'confirm:Scaffold an example oRPC service?:false',
    'input:Example service name:users',
    'input:Frontend application name:interactive-app-web',
    'confirm:Scaffold a shared cache?:true',
    'select:Cache backend:garnet',
  ]);
});

Deno.test('interactive init asks only for the choices that a starter leaves open', async () => {
  const calls: string[] = [];
  const prompt: PromptPort = {
    input(message, options) {
      calls.push(`input:${message}`);
      return Promise.resolve(options?.defaultValue ?? '');
    },
    confirm: () => Promise.reject(new Error('a starter skips the service and cache questions')),
    select(message, options, config) {
      calls.push(`select:${message}:${options.join('|')}`);
      return Promise.resolve(config?.defaultValue ?? options[0]);
    },
  };

  const { name, options } = await resolveInteractiveInitInput(
    prompt,
    { from: 'shop' },
    'my-shop',
    () => 'cwd-name',
    true,
    SHOP_STARTER,
  );

  assertEquals([name, options.db, options.appName], ['my-shop', 'sqlite', 'my-shop-web']);
  assertEquals(calls, [
    'select:Database engine:sqlite|postgres',
    'input:Frontend application name',
  ]);
});

Deno.test('#968 non-terminal init uses defaults without invoking a prompt', async () => {
  const prompt: PromptPort = {
    input: () => Promise.reject(new Error('input prompt must not run')),
    confirm: () => Promise.reject(new Error('confirm prompt must not run')),
    select: () => Promise.reject(new Error('select prompt must not run')),
  };

  const resolved = await resolveInteractiveInitInput(
    prompt,
    {},
    undefined,
    () => 'ci-app',
    false,
  );

  assertEquals(resolved.name, 'ci-app');
  assertEquals(resolved.options, {});
});

Deno.test('#967 init uses a cwd whose basename already matches the project name', async () => {
  const validated = await validateOptions(fakeInitContext('/workspace/my-app'), {
    name: 'my-app',
    importMode: 'jsr',
    force: false,
    ci: true,
    yes: false,
    dryRun: false,
    noGit: true,
    noAspire: false,
  });

  assertEquals(validated.targetPath, '/workspace/my-app');
});

function fakeInitContext(cwd = '/workspace'): InitPipelineContext {
  return {
    fs: {
      exists: () => Promise.resolve(false),
      readDir: () => Promise.resolve([]),
    },
    cwd: () => cwd,
    resolveModeFields: () => ({}),
  } as unknown as InitPipelineContext;
}
