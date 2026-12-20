/**
 * Build and start the container image the deploy guide documents.
 *
 * The Dockerfile comes from the guide itself, so a reader gets exactly what this ran. The
 * service is a small NetScript app locked the way the guide asks. The CLI comes from JSR
 * because that is what the Dockerfile installs.
 *
 * Usage: deno run -A .llm/tools/docs/check-deploy-container.ts --cli-version <published version>
 */
import { DOCS_ROOT_HELP, type DocsRoot, takeDocsRoot } from './docs-root.ts';
import { dirname, fromFileUrl, join } from '@std/path';
import { extractFencedBlocks } from './snippet-extractor.ts';

export const DEPLOY_GUIDE = 'orchestration-runtime/how-to/deploy.md';

/** The page with the Dockerfile in each folder. */
const DEPLOY_GUIDES: Readonly<Record<DocsRoot, string>> = {
  'docs/site': DEPLOY_GUIDE,
  'docs/content': 'guides/ops/deploy-with-containers.md',
};

/** Return the one fenced Dockerfile in the guide. */
export function documentedDockerfile(markdown: string): string {
  const blocks = extractFencedBlocks(markdown, DEPLOY_GUIDE).filter((
    { body },
  ) => /^FROM .+ AS build$/m.test(body));
  if (blocks.length !== 1) {
    throw new Error(
      `${DEPLOY_GUIDE} must contain exactly one Dockerfile, found ${blocks.length}`,
    );
  }
  return blocks[0].body;
}

const SERVICE = `import { createService } from '@netscript/service';

const port = Number(Deno.env.get('PORT'));
await createService({}, { name: 'container-check' }).withHealth().serve({ hostname: '0.0.0.0', port });
`;

async function run(
  command: string,
  args: string[],
  cwd?: string,
): Promise<string> {
  const { code, stdout, stderr } = await new Deno.Command(command, {
    args,
    cwd,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).trim();
  if (code !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited ${code}\n${decode(stdout)}\n${decode(stderr)}`,
    );
  }
  return decode(stdout);
}

/** Published ports are reachable on the host that runs the Docker daemon. */
function dockerHost(): string {
  const remote = Deno.env.get('DOCKER_HOST');
  return remote?.startsWith('tcp://') ? new URL(remote).hostname : '127.0.0.1';
}

async function waitForHealth(
  url: string,
  container: string,
): Promise<Response> {
  const deadline = Date.now() + 30_000;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return response;
      last = `HTTP ${response.status} ${await response.text()}`;
    } catch (error) {
      last = error;
    }
    const state = await run('docker', ['inspect', '--format', '{{.State.Status}}', container]);
    if (state === 'exited') {
      last = 'the container exited at startup';
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `${url} never became healthy: ${last}\n${await containerLogs(container)}`,
  );
}

async function containerLogs(container: string): Promise<string> {
  const { stdout, stderr } = await new Deno.Command('docker', {
    args: ['logs', container],
  })
    .output();
  return new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
}

async function checkDeployContainer(cliVersion: string, docsRoot: DocsRoot): Promise<void> {
  const root = dirname(dirname(dirname(dirname(fromFileUrl(import.meta.url)))));
  const context = await Deno.makeTempDir({ prefix: 'deploy-container-' });
  const name = `netscript-deploy-guide-${crypto.randomUUID().slice(0, 8)}`;
  try {
    const guide = await Deno.readTextFile(
      join(root, docsRoot, DEPLOY_GUIDES[docsRoot]),
    );
    await Deno.writeTextFile(
      join(context, 'Dockerfile'),
      documentedDockerfile(guide),
    );
    await Deno.mkdir(join(context, 'src'));
    await Deno.writeTextFile(join(context, 'src/main.ts'), SERVICE);
    await Deno.writeTextFile(
      join(context, 'deno.json'),
      JSON.stringify({
        imports: {
          '@netscript/service': `jsr:@netscript/service@${cliVersion}`,
        },
      }),
    );
    await run(
      Deno.execPath(),
      ['install', '--entrypoint', 'src/main.ts'],
      context,
    );

    await run('docker', [
      'build',
      '--build-arg',
      `NETSCRIPT_CLI_VERSION=${cliVersion}`,
      '--tag',
      name,
      context,
    ]);
    await run('docker', [
      'run',
      '--detach',
      '--name',
      name,
      '--publish',
      '8080',
      name,
    ]);
    const port = (await run('docker', ['port', name, '8080'])).split('\n')[0]
      .split(':').at(-1);
    const response = await waitForHealth(
      `http://${dockerHost()}:${port}/health`,
      name,
    );
    console.log(`GET /health: ${response.status} ${await response.text()}`);

    const user = await run('docker', [
      'inspect',
      '--format',
      '{{.Config.User}}',
      name,
    ]);
    if (user !== '65532:65532') {
      throw new Error(`The image runs as ${user || 'root'}`);
    }
    await run('docker', ['stop', '--time', '20', name]);
    const exit = await run('docker', [
      'inspect',
      '--format',
      '{{.State.ExitCode}}',
      name,
    ]);
    if (exit !== '0') {
      throw new Error(
        `The service exited ${exit} on SIGTERM\n${await containerLogs(name)}`,
      );
    }
    const size = Number(
      await run('docker', ['image', 'inspect', '--format', '{{.Size}}', name]),
    );
    console.log(
      `Image: ${Math.round(size / 1024 / 1024)} MiB, user ${user}, clean stop`,
    );
  } finally {
    // Report the first failure even if Docker is missing, and always remove the folder.
    await run('docker', ['rm', '--force', name]).catch(() => {});
    await run('docker', ['rmi', '--force', name]).catch(() => {});
    await Deno.remove(context, { recursive: true });
  }
}

if (import.meta.main) {
  const { docsRoot, rest: [flag, version] } = takeDocsRoot(Deno.args);
  if (flag !== '--cli-version' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
    throw new Error(`Pass --cli-version <published @netscript/cli version>\n${DOCS_ROOT_HELP}`);
  }
  await checkDeployContainer(version, docsRoot);
}
