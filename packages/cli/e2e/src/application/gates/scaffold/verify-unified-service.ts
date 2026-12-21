import { copy } from '@std/fs';
import { join } from '@std/path';
import { installGeneratedProbe } from './install-generated-probe.ts';
import { requireResourceProcesses, scanResourceProcesses } from './service-env/process-evidence.ts';

/** How long a built app may take to answer. A start without a provider waits 4 seconds for MySQL. */
const READY_TIMEOUT_MS = 60_000;
/** How long a built app may take to stop before it is killed. */
const STOP_TIMEOUT_MS = 15_000;
const HOST = '127.0.0.1';

/**
 * Build the web app with one service inside, then read the database through it.
 *
 * The app runs twice with its own `start` task: in the project, and as a copy of `.output` outside
 * the project. It gets the environment of the running service, because it takes over its work.
 */
export async function verifyUnifiedService(
  projectRoot: string,
  appName: string,
  service: string,
): Promise<void> {
  const serviceRoot = join(projectRoot, 'services', service);
  const [running] = requireResourceProcesses(
    await scanResourceProcesses(serviceRoot, service),
    service,
    serviceRoot,
  );
  const environment = Object.fromEntries(running.environment);
  if (!environment.DATABASE_URL) throw new Error(`The ${service} service has no DATABASE_URL`);

  const app = join(projectRoot, 'apps', appName);
  // Other gates add packages to the project. The build needs a complete lock.
  await installGeneratedProbe(projectRoot, 'workspace');
  await runTask(app, 'build', { NETSCRIPT_UNIFIED_SERVICES: service });

  await readThroughApp(app, service, environment);
  const copied = await Deno.makeTempDir({ prefix: 'netscript-unified-' });
  try {
    await copy(join(app, '.output'), copied, { overwrite: true });
    await readThroughApp(copied, service, environment);
  } finally {
    await Deno.remove(copied, { recursive: true });
  }
}

async function runTask(cwd: string, task: string, env: Record<string, string>): Promise<void> {
  const { success, code } = await new Deno.Command(Deno.execPath(), {
    args: ['task', task],
    cwd,
    env,
    stdout: 'inherit',
    stderr: 'inherit',
  }).output();
  if (!success) throw new Error(`deno task ${task} failed in ${cwd}: ${code}`);
}

async function readThroughApp(
  cwd: string,
  service: string,
  environment: Record<string, string>,
): Promise<void> {
  const port = freePort();
  const child = new Deno.Command(Deno.execPath(), {
    args: ['task', 'start'],
    cwd,
    clearEnv: true,
    env: { ...environment, HOST, PORT: String(port) },
    stdout: 'inherit',
    stderr: 'inherit',
  }).spawn();
  let exited = false;
  const status = child.status.finally(() => exited = true);
  try {
    const url = `http://${HOST}:${port}/api/rpc/v1/${service}/list`;
    const response = await waitForAnswer(url, () => exited);
    const text = await response.text();
    if (response.status !== 200 || !hasRows(text)) {
      throw new Error(
        `${cwd}: the app did not read ${service}: ${response.status} ${text.slice(0, 2_000)}`,
      );
    }
    console.info(`${cwd}: ${service} rows read through the built app`);
  } finally {
    // `deno task` passes the signal to the server.
    stop(child, 'SIGTERM');
    const timer = setTimeout(() => stop(child, 'SIGKILL'), STOP_TIMEOUT_MS);
    await status;
    clearTimeout(timer);
  }
}

/** Send a signal. A process that has already ended is fine. */
function stop(child: Deno.ChildProcess, signal: Deno.Signal): void {
  try {
    child.kill(signal);
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof Deno.errors.NotFound)) throw error;
  }
}

function hasRows(text: string): boolean {
  try {
    return JSON.parse(text).json?.data?.length > 0;
  } catch {
    return false;
  }
}

async function waitForAnswer(url: string, exited: () => boolean): Promise<Response> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (!exited() && Date.now() < deadline) {
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-NetScript-RPC-Protocol': 'orpc-v2' },
        body: JSON.stringify({ json: { limit: 1, offset: 0 } }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(`The built app ${exited() ? 'exited' : 'did not answer'}: ${url}`);
}

function freePort(): number {
  using listener = Deno.listen({ hostname: HOST, port: 0 });
  return listener.addr.port;
}

if (import.meta.main) {
  const [projectRoot, appName, service = 'users'] = Deno.args;
  if (!projectRoot || !appName) throw new Error('project root and app name are required');
  await verifyUnifiedService(projectRoot, appName, service);
}
