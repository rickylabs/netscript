import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { fromFileUrl } from '@std/path/from-file-url';
import { join } from '@std/path';
import { LocalProjectFiles } from '@netscript/plugin/cli';
import { defineConfig } from '@netscript/config';

import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { MemoryFileSystemAdapter } from '../../../../kernel/adapters/scaffold/memory-fs.ts';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { RemoteError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import { createDoctorPluginCommand } from './doctor-plugin-command.ts';
import { FilesystemDiagnosticEvidence } from '@netscript/mcp';
import type { DiagnosticEvidencePort } from '@netscript/mcp';
import { doctorPlugin } from './doctor-plugin-use-case.ts';
import { compileWorkersRegistry } from '../../../../../../../plugins/workers/src/cli/registry-compiler.ts';
import { generateRuntimeRegistries } from '../../../../../../../plugins/workers/src/cli/runtime-registry-generator.ts';
import { PLUGIN_PACKAGE_VERSION as WORKERS_PACKAGE_VERSION } from '../../../../../../../plugins/workers/src/package-metadata.generated.ts';
import { generateSagaRegistry } from '../../../../../../../plugins/sagas/src/cli/registry-generator.ts';
import { AspireAppHostDoctorInspector } from '../../../../kernel/adapters/aspire/apphost-doctor-inspector.ts';
import { DockerCliTopologyInspector } from '../../../../kernel/adapters/aspire/docker-topology-inspector.ts';
import {
  ASPIRE_CONTAINERS_INSPECT_JSON,
  LOCAL_CONTEXT_JSON,
  OTHER_APPHOST_DB_INSTANCE,
  REMOTE_CONTEXT_JSON,
  THIS_APPHOST_DB_INSTANCE,
} from '../../../../kernel/adapters/aspire/docker-topology-fixtures_test.ts';
import type { ProcessPort, ProcessResult } from '../../../../kernel/ports/process-port.ts';
import { loadRegisteredPluginMetadata } from '../../../../kernel/adapters/config/plugin-registry.ts';
import {
  type FrontendHandshakeProbeResult,
  generateFrontendHandshakes,
  inspectFrontendHandshakes,
} from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { readInstalledInstallerManifests } from '../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';

const NOOP_EVIDENCE: DiagnosticEvidencePort = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.resolve(),
  appendDrift: () => Promise.resolve(),
};

const HEALTHY_MODULE_PROCESS: ProcessPort = {
  exec: () =>
    Promise.resolve({
      code: 0,
      stdout:
        'NETSCRIPT_PLUGIN_MANIFEST_PROBE={"schemaVersion":1,"status":"resolved","resolvedSpecifier":"file:///workspace/plugin.ts","manifest":{"name":"@example/plugin","version":"1.0.0"}}\n',
      stderr: '',
    }),
};

Deno.test('plugin doctor writes a successful evidence receipt after an actual run', async () => {
  const root = await Deno.makeTempDir();
  try {
    const command = createDoctorPluginCommand({
      resolveProjectRoot: () => Promise.resolve(root),
      doctor: () => Promise.resolve([]),
      print: () => {},
    });
    await command.parse(['--resource', 'api']);
    const receipt = await new FilesystemDiagnosticEvidence(root).read('api');
    assertEquals(receipt?.command, 'netscript plugin doctor');
    assertEquals(receipt?.exitStatus, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('plugin doctor reports configured-module workdirs across first-party topology shapes', async () => {
  const projectRoot = await Deno.makeTempDir();
  const pluginNames = ['ai', 'auth', 'streams', 'workers'];
  try {
    await prepareConsumerFixture(projectRoot);
    for (const pluginName of pluginNames) {
      const pluginRoot = join(projectRoot, pluginName);
      await Deno.mkdir(pluginRoot, { recursive: true });
      await Deno.writeTextFile(join(pluginRoot, 'mod.ts'), 'export {};\n');
      await Deno.copyFile(
        fromFileUrl(
          new URL(
            `../../../../../../../plugins/${pluginName}/scaffold.plugin.json`,
            import.meta.url,
          ),
        ),
        join(pluginRoot, 'scaffold.plugin.json'),
      );
    }
    const config = defineConfig({
      name: 'fixture-app',
      databases: { config: [] },
      plugins: pluginNames.map((pluginName) => `./${pluginName}/mod.ts`),
    });
    const registered = await loadRegisteredPluginMetadata(projectRoot, config);
    const pluginsWithoutDoctor = Object.fromEntries(
      Object.entries(registered).map(([key, plugin]) => {
        const { doctor: _doctor, ...pluginWithoutDoctor } = plugin;
        return [key, pluginWithoutDoctor];
      }),
    );

    const reports = await doctorPlugin({ projectRoot }, {
      fs: new DenoFileSystem(),
      process: HEALTHY_MODULE_PROCESS,
      loadConfig: () => Promise.resolve(config),
      loadRegisteredPlugins: () => Promise.resolve(pluginsWithoutDoctor),
    });

    assertEquals(reports.map((report) => report.pluginName).sort(), [...pluginNames]);
    for (const report of reports) {
      assertEquals(report.status, 'healthy');
      assertEquals(
        report.checks.find((check) => check.id === 'workdir')?.message,
        report.pluginName,
      );
    }
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
});

Deno.test('plugin doctor exits non-zero when generated registries are absent', async () => {
  const projectRoot = '/workspace';
  const fs = new MemoryFileSystemAdapter();
  await fs.createDir(`${projectRoot}/plugins/workers`);
  await fs.writeFile(`${projectRoot}/plugins/workers/mod.ts`, 'export {};\n');
  const workersRoot = fromFileUrl(
    new URL('../../../../../../../plugins/workers/', import.meta.url),
  );
  const output: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve(projectRoot),
    print: (line) => output.push(line),
    diagnosticEvidence: () => NOOP_EVIDENCE,
    doctor: (input) =>
      doctorPlugin(input, {
        fs,
        process: HEALTHY_MODULE_PROCESS,
        loadConfig: () => Promise.resolve({ plugins: ['./plugins/workers/mod.ts'] } as never),
        loadRegisteredPlugins: () =>
          Promise.resolve({
            workers: {
              name: '@netscript/plugin-workers',
              source: localPluginSource(
                './plugins/workers/mod.ts',
                'plugins/workers',
                workersRoot,
              ),
              doctor: './src/adapter/plugin.ts',
            },
          }),
      }),
  });

  const error = await assertRejects(
    () => command.parse(['--project-root', projectRoot]),
    RemoteError,
  );
  assertEquals(error.exitCode, 1);
  assertStringIncludes(output.join('\n'), 'generated job registry exists');
  assertStringIncludes(
    output.join('\n'),
    `deno run -A jsr:@netscript/plugin-workers@${WORKERS_PACKAGE_VERSION}/cli compile-registry`,
  );
  assertStringIncludes(
    output.at(-1) ?? '',
    'Plugin doctor failed: @netscript/plugin-workers',
  );
});

Deno.test('plugin doctor accepts real compile-registry workers output and exits zero', async () => {
  const generatedRoot = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(generatedRoot, 'workers/jobs'), { recursive: true });
    await Deno.writeTextFile(
      join(generatedRoot, 'workers/jobs/welcome.ts'),
      'export default () => {};\n',
    );
    await compileWorkersRegistry(new LocalProjectFiles(generatedRoot));
    await assertWorkersCommandPasses(
      await Deno.readTextFile(
        join(
          generatedRoot,
          '.netscript/generated/plugin-workers/job-registry.ts',
        ),
      ),
    );
  } finally {
    await Deno.remove(generatedRoot, { recursive: true });
  }
});

Deno.test('plugin doctor accepts real generate plugins workers output and exits zero', async () => {
  const generatedRoot = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(generatedRoot, 'workers/jobs'), { recursive: true });
    await Deno.writeTextFile(
      join(generatedRoot, 'workers/jobs/example-job.ts'),
      'export default { id: "example-job" };\n',
    );
    await generateRuntimeRegistries({
      projectRoot: generatedRoot,
      manifestPath: fromFileUrl(
        new URL(
          '../../../../../../../plugins/workers/scaffold.runtime.json',
          import.meta.url,
        ),
      ),
    });
    await assertWorkersCommandPasses(
      await Deno.readTextFile(
        join(
          generatedRoot,
          '.netscript/generated/plugin-workers/job-registry.ts',
        ),
      ),
    );
  } finally {
    await Deno.remove(generatedRoot, { recursive: true });
  }
});

Deno.test('plugin doctor accepts the real shared sagas generator output and exits zero', async () => {
  const generatedRoot = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(generatedRoot, 'sagas'), { recursive: true });
    await Deno.writeTextFile(
      join(generatedRoot, 'sagas/checkout-saga.ts'),
      "export default defineSaga('checkout');\n",
    );
    await generateSagaRegistry(new LocalProjectFiles(generatedRoot));
    await assertSagaCommandPasses(
      await Deno.readTextFile(
        join(
          generatedRoot,
          '.netscript/generated/plugin-sagas/sagas.registry.ts',
        ),
      ),
    );
  } finally {
    await Deno.remove(generatedRoot, { recursive: true });
  }
});

Deno.test('plugin doctor reports visible validation issues by field', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () =>
      Promise.reject({
        issues: [{
          path: ['services', 'api', 'port'],
          message: 'Expected number',
        }],
      }),
  });
  assertEquals(reports[0].checks[0].title, 'Config field services.api.port');
  assertStringIncludes(reports[0].checks[0].message ?? '', 'Expected number');
});

Deno.test('plugin doctor distinguishes an absent AppHost from unhealthy resources', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: { inspect: () => Promise.resolve({ status: 'not-running' }) },
  });
  assertEquals(reports[0].status, 'warning');
  assertEquals(reports[0].checks[0].id, 'apphost:not-running');
  assertStringIncludes(reports[0].checks[0].message ?? '', 'No AppHost is running');
});

Deno.test('plugin doctor warns and exits zero when Aspire inspection is unavailable', async () => {
  const output: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve('/workspace'),
    print: (line) => output.push(line),
    doctor: (input) =>
      doctorPlugin(input, {
        fs: new MemoryFileSystemAdapter(),
        process: HEALTHY_MODULE_PROCESS,
        loadConfig: () => Promise.resolve(configWithResources()),
        inspectAppHost: new AspireAppHostDoctorInspector(new MissingAspireProcess()),
      }),
  });

  await command.parse(['--project-root', '/workspace']);
  assertStringIncludes(output.join('\n'), 'warning');
  assertStringIncludes(output.join('\n'), 'AppHost inspection was skipped');
  assertStringIncludes(output.join('\n'), 'aspire command not found');
});

Deno.test('plugin doctor reports normally when diagnostic evidence cannot be written', async () => {
  const output: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve('/read-only'),
    print: (line) => output.push(line),
    doctor: () =>
      Promise.resolve([{
        pluginName: 'aspire',
        status: 'warning',
        checks: [{
          id: 'apphost:inspection',
          title: 'AppHost inspection',
          status: 'warning',
          message: 'inspection unavailable',
        }],
      }]),
    diagnosticEvidence: () => ({
      read: () => Promise.resolve(undefined),
      write: () => Promise.reject(new Deno.errors.PermissionDenied('read-only checkout')),
      appendDrift: () => Promise.resolve(),
    }),
  });

  await command.parse(['--resource', 'api']);
  assertStringIncludes(output.join('\n'), 'aspire\twarning\tAppHost inspection');
  assertStringIncludes(output.join('\n'), 'diagnostic evidence was not recorded');
  assertStringIncludes(output.join('\n'), 'agent drift record will refuse');
  assertStringIncludes(output.join('\n'), 'read-only checkout');
});

Deno.test('plugin doctor reports configured resources missing from the running AppHost by name', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: {
      inspect: () =>
        Promise.resolve({
          status: 'running',
          resources: [{ name: 'api', state: 'Running', healthStatus: 'Healthy' }],
        }),
    },
  });
  const appHost = reports[0];
  assertEquals(appHost.status, 'error');
  assertEquals(appHost.checks.find((check) => check.id === 'apphost:missing:web')?.status, 'error');
  assertStringIncludes(
    appHost.checks.find((check) => check.id === 'apphost:missing:main-db')?.message ?? '',
    'main-db',
  );
});

Deno.test('plugin doctor reports a running but unhealthy AppHost resource', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: {
      inspect: () =>
        Promise.resolve({
          status: 'running',
          resources: [
            { name: 'api', state: 'Running', healthStatus: 'Unhealthy' },
            { name: 'web', state: 'Running', healthStatus: 'Healthy' },
            { name: 'main-db', state: 'Running', healthStatus: 'Healthy' },
          ],
        }),
    },
  });
  const check = reports[0].checks.find((candidate) => candidate.id === 'apphost:resource:api');
  assertEquals(check?.status, 'error');
  assertStringIncludes(check?.message ?? '', 'Unhealthy');
});

Deno.test('plugin doctor does not certify healthy without readiness evidence', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: {
      inspect: () =>
        Promise.resolve({
          status: 'running',
          resources: [
            { name: 'api', state: 'Running', healthStatus: 'Healthy', healthReports: [] },
            { name: 'web', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
            { name: 'main-db', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
          ],
        }),
    },
  });
  const check = reports[0].checks.find((candidate) => candidate.id === 'apphost:resource:api');
  assertEquals(check?.status, 'warning');
  assertStringIncludes(check?.message ?? '', 'no readiness evidence');
});

Deno.test('plugin doctor maps realistic database config names without inventing section resources', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: {
      inspect: () =>
        Promise.resolve({
          status: 'running',
          resources: [
            { name: 'api', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
            { name: 'web', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
            { name: 'main-db', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
          ],
        }),
    },
  });

  assertEquals(reports[0].status, 'healthy');
  assertEquals(reports[0].checks.some((check) => check.title.includes('active')), false);
  assertEquals(reports[0].checks.some((check) => check.title.includes('config')), false);
  assertEquals(reports[0].checks.map((check) => check.id), [
    'apphost:resource:api',
    'apphost:resource:main-db',
    'apphost:resource:web',
  ]);
});

Deno.test("plugin doctor reports a remote daemon's loopback-published containers as a mismatch", async () => {
  const output: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve('/workspace'),
    print: (line) => output.push(line),
    diagnosticEvidence: () => NOOP_EVIDENCE,
    doctor: (input) =>
      doctorPlugin(input, {
        fs: new MemoryFileSystemAdapter(),
        process: HEALTHY_MODULE_PROCESS,
        loadConfig: () => Promise.resolve(configWithResources()),
        inspectAppHost: runningAppHost(),
        inspectDockerTopology: recordedDockerTopology(REMOTE_CONTEXT_JSON),
      }),
  });

  await assertRejects(
    () => command.parse(['--project-root', '/workspace']),
    Error,
    'Plugin doctor failed: docker',
  );
  const rendered = output.join('\n');
  assertStringIncludes(rendered, 'docker\terror\tDocker daemon endpoint\tDocker daemon is remote');
  assertStringIncludes(
    rendered,
    "main-db-xkcdabcd 5432/tcp -> 127.0.0.1:55001 (daemon host's loopback)",
  );
  assertEquals(rendered.includes(OTHER_APPHOST_DB_INSTANCE), false);
});

Deno.test('plugin doctor passes Docker topology only for a provably local daemon', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: runningAppHost(),
    inspectDockerTopology: recordedDockerTopology(LOCAL_CONTEXT_JSON),
  });
  const docker = reports.find((report) => report.pluginName === 'docker');
  assertEquals(docker?.status, 'healthy');
  assertEquals(docker?.checks.map((check) => [check.id, check.status]), [
    ['docker:endpoint', 'healthy'],
    ['docker:published-bindings', 'healthy'],
  ]);
});

Deno.test('plugin doctor reports undeterminable Docker topology as inconclusive, not healthy', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: { inspect: () => Promise.resolve({ status: 'not-running' }) },
    inspectDockerTopology: new DockerCliTopologyInspector(new MissingAspireProcess(), {
      readEnv: () => undefined,
    }),
  });
  const docker = reports.find((report) => report.pluginName === 'docker');
  assertEquals(docker?.status, 'warning');
  for (const check of docker?.checks ?? []) {
    assertEquals(check.status, 'warning');
    assertStringIncludes(check.message ?? '', 'Inconclusive:');
  }
});

Deno.test("plugin doctor never certifies Docker topology from another AppHost's same-named container", async () => {
  const foreignOnly = JSON.stringify(
    JSON.parse(ASPIRE_CONTAINERS_INSPECT_JSON).filter(
      (row: { Name: string }) => row.Name === `/${OTHER_APPHOST_DB_INSTANCE}`,
    ),
  );
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: runningAppHost(),
    inspectDockerTopology: recordedDockerTopology(LOCAL_CONTEXT_JSON, foreignOnly),
  });
  const bindings = reports.find((report) => report.pluginName === 'docker')?.checks.find((check) =>
    check.id === 'docker:published-bindings'
  );
  assertEquals(bindings?.status, 'warning');
  assertStringIncludes(bindings?.message ?? '', 'Inconclusive:');
  assertStringIncludes(bindings?.message ?? '', THIS_APPHOST_DB_INSTANCE);
});

Deno.test('plugin doctor treats a published port without a bind address as inconclusive', async () => {
  const missingHostIp = JSON.stringify([{
    Name: `/${THIS_APPHOST_DB_INSTANCE}`,
    NetworkSettings: { Ports: { '5432/tcp': [{ HostPort: '55001' }] } },
  }]);
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: runningAppHost(),
    inspectDockerTopology: recordedDockerTopology(LOCAL_CONTEXT_JSON, missingHostIp),
  });
  const docker = reports.find((report) => report.pluginName === 'docker');
  assertEquals(docker?.status, 'warning');
  assertStringIncludes(
    docker?.checks.find((check) => check.id === 'docker:published-bindings')?.message ?? '',
    'without a host address and port',
  );
});

Deno.test('plugin doctor follows DOCKER_CONTEXT over a local DOCKER_HOST', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve(configWithResources()),
    inspectAppHost: runningAppHost(),
    inspectDockerTopology: recordedDockerTopology(
      REMOTE_CONTEXT_JSON,
      ASPIRE_CONTAINERS_INSPECT_JSON,
      {
        DOCKER_CONTEXT: 'remote-daemon',
        DOCKER_HOST: 'unix:///var/run/docker.sock',
      },
    ),
  });
  const docker = reports.find((report) => report.pluginName === 'docker');
  assertEquals(docker?.checks.map((check) => [check.id, check.status]), [
    ['docker:endpoint', 'error'],
    ['docker:published-bindings', 'error'],
  ]);
  assertStringIncludes(docker?.checks[0].message ?? '', 'from DOCKER_CONTEXT');
});

Deno.test('plugin manifest import failures degrade to an error report', async () => {
  const reports = await doctorPlugin({ projectRoot: '/workspace' }, {
    fs: new MemoryFileSystemAdapter(),
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () => Promise.resolve({ plugins: ['./plugins/broken/mod.ts'] } as never),
    loadRegisteredPlugins: () => Promise.reject(new Error('plugin import exploded')),
  });
  assertEquals(reports[0].status, 'error');
  assertStringIncludes(
    reports[0].checks[0].message ?? '',
    'plugin import exploded',
  );
});

Deno.test('one unloadable plugin doctor does not suppress a healthy plugin report', async () => {
  await withPreparedProject(async (projectRoot) => {
    const fs = new MemoryFileSystemAdapter();
    await fs.createDir(join(projectRoot, 'plugins/broken'));
    await fs.createDir(join(projectRoot, 'plugins/healthy'));
    const reports = await doctorPlugin({ projectRoot }, {
      fs,
      process: HEALTHY_MODULE_PROCESS,
      loadConfig: () => Promise.resolve({ plugins: ['broken', 'healthy'] } as never),
      loadRegisteredPlugins: () =>
        Promise.resolve({
          broken: {
            name: 'broken',
            source: localPluginSource(
              './plugins/broken/mod.ts',
              'plugins/broken',
              join(projectRoot, 'plugins/broken'),
            ),
            permissions: ['--allow-read'],
            doctor: './missing-doctor.ts',
          },
          healthy: {
            name: 'healthy',
            source: localPluginSource(
              './plugins/healthy/mod.ts',
              'plugins/healthy',
              join(projectRoot, 'plugins/healthy'),
            ),
            permissions: ['--allow-read'],
          },
        }),
    });

    assertEquals(reports.length, 2);
    assertEquals(
      reports.find((report) => report.pluginName === 'broken')?.status,
      'error',
    );
    assertEquals(
      reports.find((report) => report.pluginName === 'healthy')?.status,
      'healthy',
    );
  });
});

async function assertWorkersCommandPasses(
  registrySource: string,
): Promise<void> {
  await withPreparedProject(async (projectRoot) => {
    const fs = new MemoryFileSystemAdapter();
    await fs.createDir(`${projectRoot}/plugins/workers`);
    await fs.writeFile(`${projectRoot}/plugins/workers/mod.ts`, 'export {};\n');
    await fs.writeFile(
      `${projectRoot}/.netscript/generated/plugin-workers/job-registry.ts`,
      registrySource,
    );
    const workersRoot = fromFileUrl(
      new URL('../../../../../../../plugins/workers/', import.meta.url),
    );
    const command = createDoctorPluginCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      print: () => {},
      diagnosticEvidence: () => NOOP_EVIDENCE,
      doctor: (input) =>
        doctorPlugin(input, {
          fs,
          process: HEALTHY_MODULE_PROCESS,
          loadConfig: () => Promise.resolve({ plugins: ['./plugins/workers/mod.ts'] } as never),
          loadRegisteredPlugins: () =>
            Promise.resolve({
              workers: {
                name: '@netscript/plugin-workers',
                source: localPluginSource(
                  './plugins/workers/mod.ts',
                  'plugins/workers',
                  workersRoot,
                ),
                doctor: './src/adapter/plugin.ts',
              },
            }),
        }),
    });
    await command.parse(['--project-root', projectRoot]);
  });
}

function configWithResources() {
  return {
    plugins: [],
    services: { api: { port: 8000 } },
    apps: { web: { port: 3000 } },
    databases: {
      active: 'postgres',
      config: [{ name: 'main-db', provider: 'postgres', schema: 'database/postgres/prisma' }],
    },
  } as never;
}

function runningAppHost() {
  return {
    inspect: () =>
      Promise.resolve({
        status: 'running' as const,
        resources: [
          { name: 'api', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
          { name: 'web', state: 'Running', healthStatus: 'Healthy', healthReports: [{}] },
          {
            name: 'main-db',
            instanceName: THIS_APPHOST_DB_INSTANCE,
            resourceType: 'Container',
            state: 'Running',
            healthStatus: 'Healthy',
            healthReports: [{}],
          },
        ],
      }),
  };
}

/** Docker CLI replay: context inspect, ps (Aspire label), inspect — from recorded output. */
function recordedDockerTopology(
  contextJson: string,
  inspectJson = ASPIRE_CONTAINERS_INSPECT_JSON,
  environment: Readonly<Record<string, string>> = {},
): DockerCliTopologyInspector {
  const replies: Readonly<Record<string, string>> = {
    context: contextJson,
    ps: '3f1c0e9a\n9b2d7c41\n',
    inspect: inspectJson,
  };
  const process: ProcessPort = {
    exec: (_command, args) => {
      const subcommand = args[0] === '--context' ? args[2] : args[0];
      return Promise.resolve({ code: 0, stdout: replies[subcommand] ?? '', stderr: '' });
    },
  };
  return new DockerCliTopologyInspector(process, { readEnv: (name) => environment[name] });
}

class MissingAspireProcess implements ProcessPort {
  exec(): Promise<ProcessResult> {
    return Promise.reject(new Deno.errors.NotFound('aspire command not found'));
  }
}

async function assertSagaCommandPasses(registrySource: string): Promise<void> {
  await withPreparedProject(async (projectRoot) => {
    const fs = new MemoryFileSystemAdapter();
    await fs.createDir(`${projectRoot}/plugins/sagas`);
    await fs.writeFile(`${projectRoot}/plugins/sagas/mod.ts`, 'export {};\n');
    await fs.writeFile(
      `${projectRoot}/.netscript/generated/plugin-sagas/sagas.registry.ts`,
      registrySource,
    );
    const sagasRoot = fromFileUrl(
      new URL('../../../../../../../plugins/sagas/', import.meta.url),
    );
    const command = createDoctorPluginCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      print: () => {},
      diagnosticEvidence: () => NOOP_EVIDENCE,
      doctor: (input) =>
        doctorPlugin(input, {
          fs,
          process: HEALTHY_MODULE_PROCESS,
          loadConfig: () => Promise.resolve({ plugins: ['./plugins/sagas/mod.ts'] } as never),
          loadRegisteredPlugins: () =>
            Promise.resolve({
              sagas: {
                name: '@netscript/plugin-sagas',
                source: localPluginSource(
                  './plugins/sagas/mod.ts',
                  'plugins/sagas',
                  sagasRoot,
                ),
                doctor: './src/adapter/plugin.ts',
              },
            }),
        }),
    });
    await command.parse(['--project-root', projectRoot]);
  });
}

function localPluginSource(configuredSpecifier: string, workdir: string, rootDir: string) {
  return {
    kind: 'local-workdir' as const,
    configuredSpecifier,
    resolvedSpecifier: new URL(`file://${rootDir}/mod.ts`).href,
    workdir,
    rootDir,
  };
}

async function withPreparedProject(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-doctor-command-' });
  try {
    await prepareConsumerFixture(root);
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function prepareConsumerFixture(root: string): Promise<void> {
  await Deno.writeTextFile(join(root, 'deno.json'), '{"compilerOptions":{"strict":true}}\n');
  const server = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen() {} },
    () => new Response('export {};\n', { headers: { 'content-type': 'application/javascript' } }),
  );
  try {
    const result = await new DenoProcess().exec(Deno.execPath(), [
      'cache',
      '--config',
      join(root, 'deno.json'),
      '--lock',
      join(root, 'deno.lock'),
      `http://127.0.0.1:${server.addr.port}/fixture-lock.js`,
    ], { cwd: root, timeoutMs: 3_000, maxOutputBytes: 65_536 });
    assertEquals(result.code, 0, result.stderr);
    await Deno.stat(join(root, 'deno.lock'));
  } finally {
    await server.shutdown();
  }
}

async function frontendHandshakeDoctor(
  moduleHandshakes: FrontendHandshakeProbeResult,
): Promise<{ readonly output: string[]; readonly run: () => Promise<void> }> {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace/frontend-app';
  await fs.writeFile(
    join(root, 'plugins', 'crons', 'scaffold.plugin.json'),
    JSON.stringify({
      schemaVersion: 1,
      name: '@acme/plugin-crons',
      frontend: { export: './frontend', framework: 'fresh' },
      netscriptInstall: { managedFilesBefore: {} },
    }),
  );
  let probeResult: FrontendHandshakeProbeResult = {
    status: 'derived',
    handshakes: [{ family: 'app', major: 1 }],
  };
  const handshakeDependencies = {
    fs,
    readInstalledManifests: (projectRoot: string) =>
      readInstalledInstallerManifests(projectRoot, fs),
    probe: () => Promise.resolve(probeResult),
  };
  await generateFrontendHandshakes({ projectRoot: root, dryRun: false }, handshakeDependencies);
  probeResult = moduleHandshakes;
  const output: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve(root),
    doctor: (input) =>
      doctorPlugin(input, {
        fs,
        process: HEALTHY_MODULE_PROCESS,
        loadConfig: () =>
          Promise.resolve(defineConfig({
            name: 'frontend-handshake-fixture',
            databases: { config: [] },
            plugins: [],
          })),
        inspectFrontendHandshakes: (projectRoot) =>
          inspectFrontendHandshakes(projectRoot, handshakeDependencies),
      }),
    diagnosticEvidence: () => NOOP_EVIDENCE,
    print: (line) => output.push(line),
  });
  return {
    output,
    run: async () => {
      await command.parse(['--project-root', root]);
    },
  };
}

Deno.test('plugin doctor prints frontend handshake drift when the module and the cache disagree', async () => {
  const doctor = await frontendHandshakeDoctor({
    status: 'derived',
    handshakes: [{ family: 'app', major: 2 }],
  });
  await assertRejects(doctor.run, RemoteError);
  const text = doctor.output.join('\n');
  assertStringIncludes(text, 'frontend\terror\tFrontend handshake matches generated cache');
  assertStringIncludes(
    text,
    '@acme/plugin-crons: handshake drift: module declares app@2 (export ./frontend); ' +
      'generated cache records app@1 (export ./frontend). Run: netscript generate plugins',
  );
});

Deno.test('plugin doctor reports a matching frontend handshake as healthy', async () => {
  const doctor = await frontendHandshakeDoctor({
    status: 'derived',
    handshakes: [{ family: 'app', major: 1 }],
  });
  await doctor.run();
  assertStringIncludes(
    doctor.output.join('\n'),
    'frontend\thealthy\tFrontend handshake matches generated cache\t' +
      '@acme/plugin-crons: module and generated cache agree on app@1.',
  );
});

Deno.test('plugin doctor adds no frontend report when no plugin declares a frontend pointer', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace/plain-app';
  await fs.writeFile(
    join(root, 'plugins', 'plain', 'scaffold.plugin.json'),
    JSON.stringify({ schemaVersion: 1, name: '@acme/plugin-plain' }),
  );
  let probed = false;
  const reports = await doctorPlugin({ projectRoot: root }, {
    fs,
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () =>
      Promise.resolve(defineConfig({ name: 'plain', databases: { config: [] }, plugins: [] })),
    inspectFrontendHandshakes: (projectRoot) =>
      inspectFrontendHandshakes(projectRoot, {
        fs,
        readInstalledManifests: (path) => readInstalledInstallerManifests(path, fs),
        probe: () => {
          probed = true;
          return Promise.resolve({ status: 'failed', message: 'must not probe' });
        },
      }),
  });
  assertEquals(reports.some((report) => report.pluginName === 'frontend'), false);
  assertEquals(probed, false);
});
