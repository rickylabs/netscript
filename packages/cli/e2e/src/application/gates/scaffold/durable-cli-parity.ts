import type { PluginCli, PluginCliArgs, PluginCliResult } from '@netscript/plugin/cli';
import { resolveResourceUrlsFromAppHost } from './generated-app-endpoint.ts';

const appHost = Deno.args[0];
if (!appHost) throw new Error('apphost argument is required');

const workersUrls = await resolveResourceUrlsFromAppHost(appHost, 'workers-api');
const sagasUrls = await resolveResourceUrlsFromAppHost(appHost, 'sagas-api');
// CLI verbs must exercise the same scoped discovery as a managed backend.
Deno.env.set(
  'NETSCRIPT_INSTALLATION_SECRET_FILE',
  Deno.cwd() + '/.data/aspire-secrets/installation.secret',
);
Deno.env.set('NETSCRIPT_PLUGIN_API_AUTH', 'workers-api,sagas-api');
for (const [name, urls] of [['workers-api', workersUrls], ['sagas-api', sagasUrls]] as const) {
  const url = new URL(firstResourceUrl(urls, name));
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Expected local API.');
  Deno.env.delete('services__' + name + '__https__0');
  Deno.env.delete('services__' + name + '__http__0');
  Deno.env.set('services__' + name + '__' + url.protocol.slice(0, -1) + '__0', url.origin);
}

const workersSpecifier = '@netscript/plugin-workers/cli';
const sagasSpecifier = '@netscript/plugin-sagas/cli';
const { workersCli } = await import(workersSpecifier) as Readonly<{ workersCli: PluginCli }>;
const { sagasCli } = await import(sagasSpecifier) as Readonly<{ sagasCli: PluginCli }>;

const correlationId = `cli-e2e-${crypto.randomUUID()}`;

const trigger = await run(workersCli, {
  command: 'trigger',
  values: ['health-check'],
  flags: { payload: JSON.stringify({ source: 'durable-cli-parity' }) },
});
assertSuccess(trigger, 'workers trigger');

await poll('workers executions', async () => {
  const result = await run(workersCli, {
    command: 'executions',
    flags: { limit: 20, json: true },
  });
  assertSuccess(result, 'workers executions');
  const executions = recordArray(result.data, 'executions');
  return executions.some((execution) =>
    execution.jobId === 'health-check' && execution.status === 'completed'
  );
});

const publish = await run(sagasCli, {
  command: 'publish',
  values: ['user.registered'],
  flags: {
    payload: JSON.stringify({ correlationId, subject: 'cli-e2e' }),
    'correlation-key': correlationId,
    'idempotency-key': `${correlationId}:started`,
  },
});
assertSuccess(publish, 'sagas publish');

await poll('saga instance', async () => {
  const result = await run(sagasCli, {
    command: 'list',
    flags: { instances: true, json: true },
  });
  assertSuccess(result, 'sagas list --instances');
  const instances = recordArray(result.data, 'instances');
  return instances.some((instance) => instance.correlationKey === correlationId);
});

console.info(`durable CLI parity passed for correlation ${correlationId}`);

function firstResourceUrl(urls: readonly string[], resourceName: string): string {
  const url = urls[0];
  if (!url) throw new Error(`Aspire resource ${resourceName} declared no URL.`);
  return url;
}

async function run(cli: PluginCli, args: PluginCliArgs): Promise<PluginCliResult> {
  const command = cli.commands().find((candidate) => candidate.name === args.command);
  if (!command) throw new Error(`CLI command ${args.command} is not registered.`);
  return await command.run(args);
}

function assertSuccess(result: PluginCliResult, label: string): void {
  if (result.code !== 0) throw new Error(`${label} failed: ${result.message ?? 'unknown error'}`);
}

function recordArray(value: unknown, key: string): readonly Record<string, unknown>[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Expected ${key} response object.`);
  }
  const records = (value as Record<string, unknown>)[key];
  if (!Array.isArray(records) || !records.every(isRecord)) {
    throw new Error(`Expected ${key} response array.`);
  }
  return records;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function poll(label: string, check: () => Promise<boolean>): Promise<void> {
  // This bounds application-domain worker/saga query convergence after their HTTP endpoints exist.
  for (let attempt = 1; attempt <= 30; attempt++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`${label} did not reach the expected state after 30 attempts.`);
}
