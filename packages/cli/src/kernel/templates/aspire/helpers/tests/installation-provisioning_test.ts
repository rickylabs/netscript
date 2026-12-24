/** Focused execution of the generated credential carrier against the builder port. */
import { accessMeta, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertRejects } from '@std/assert';
import { dirname, join } from '@std/path';
import { os } from '@orpc/server';
import { createService } from '@netscript/service';
import {
  createCompositeAuthenticator,
  createContractOverlayAuthorizer,
  createInternalCredentialAuthenticator,
  deriveInternalCredential,
  loadInstallationSecret,
} from '@netscript/service/auth';
import { createInternalCredentialSdkClientContribution } from '@netscript/sdk/client';
import type { NetScriptConfig } from '@netscript/aspire/types';
import { writeGeneratedHelperFixture } from './generated-helper-fixture.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../application/registries/template-registry.ts';
import {
  EMPTY_CONFIG,
  MINIMAL_BACKGROUND,
  MINIMAL_SERVICE,
  PLUGIN_WITH_REFS,
} from './generators-test-support.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();

class Resource {
  readonly environment: Record<string, string> = {};
  readonly permissions: string[] = [];
  constructor(readonly name: string) {}
  withEnvironment(key: string, value: string): this {
    this.environment[key] = value;
    return this;
  }
  withDenoConfig(): this {
    return this;
  }
  withDenoNodeModulesDir(): this {
    return this;
  }
  withDenoRuntimeArgs(): this {
    return this;
  }
  withHttpEndpoint(): this {
    return this;
  }
  withHttpHealthCheck(): this {
    return this;
  }
  getEndpoint(): Promise<string> {
    return Promise.resolve('http://localhost:1');
  }
}

interface GeneratedAppHost {
  createNetScriptAppHost(builder: object, configPath: string): Promise<void>;
}

async function generatedCarrier(
  use: (resources: Resource[], file: string) => Promise<void>,
  guard = false,
): Promise<void> {
  const root = await Deno.makeTempDir();
  const previous = Deno.env.get('NETSCRIPT_INSTALLATION_SECRET_FILE');
  const secretFile = join(root, '.data', 'aspire-secrets', 'installation.secret');
  Deno.env.delete('NETSCRIPT_INSTALLATION_SECRET_FILE');
  try {
    const config: NetScriptConfig = {
      ...EMPTY_CONFIG,
      Services: { orders: { ...MINIMAL_SERVICE, HealthCheckPath: false } },
      Plugins: {
        ...(guard
          ? {
            auth: { ...PLUGIN_WITH_REFS, ServiceReferences: [], PluginReferences: [] },
            streams: {
              ...PLUGIN_WITH_REFS,
              ServiceReferences: [],
              PluginReferences: [],
              ApiPublicReason: 'Public test feed',
            },
          }
          : {}),
        'workers-api': {
          ...PLUGIN_WITH_REFS,
          ServiceReferences: [],
          PluginReferences: [],
        },
      },
      BackgroundProcessors: Object.fromEntries(
        ['workers', 'sagas', 'triggers'].map((name) => [name, {
          ...MINIMAL_BACKGROUND,
          Entrypoint: `${name}/runtime.ts`,
          Telemetry: false,
        }]),
      ),
      Defaults: {
        Deno: {
          Permissions: ['--allow-read=./config', '--allow-env=PORT'],
          WatchMode: false,
        },
      },
    };
    await writeGeneratedHelperFixture(root, config);
    await Deno.mkdir(join(root, '.aspire/modules'), { recursive: true });
    await Deno.writeTextFile(
      join(root, '.aspire/modules/aspire.mts'),
      "export const DenoNodeModulesDirMode = { None: 'None' }; export class ReferenceExpression {}\n",
    );
    // Keep registration helpers real; isolate unrelated dashboard/infrastructure ports.
    await Deno.writeTextFile(
      join(root, '.helpers/_aspire-compat.mts'),
      `
import { resolve } from 'node:path';
export async function applyDenoPermissions(resource, perms) { resource.permissions.push(...perms); }
export function resolveWorkspacePath(root, path) { return resolve(root, path); }
export function resolvePermissions(entry, defaults) { return entry ?? defaults; }
export function buildDatabaseUriEnvKey() { return null; }
export function buildDatabaseProviderEnvVars() { return {}; }
export function buildSqliteDatabaseUrl() { throw new Error('unexpected database'); }
export function buildViteEnvVarName() { throw new Error("unexpected app"); }
export function withCacheReference() { throw new Error("unexpected cache"); }
export function extractPluginReferences(entry) { return entry.PluginReferences ?? []; }
export function extractServiceReferences(entry) { return entry.ServiceReferences ?? []; }
`,
    );
    await Deno.writeTextFile(
      join(root, '.helpers/configure-dashboard.mts'),
      'export function configureDashboard() {}',
    );
    await Deno.writeTextFile(
      join(root, '.helpers/register-infrastructure.mts'),
      'export async function registerInfrastructure() { return {}; }',
    );
    await Deno.writeTextFile(
      join(root, '.helpers/db-cli-mode.mts'),
      'export async function tryHandleDbCliMode() { return false; }',
    );
    const configPath = join(root, 'config.json');
    await Deno.writeTextFile(configPath, JSON.stringify({ NetScript: config }));
    const module: GeneratedAppHost = await import(
      new URL(`file://${join(root, '.helpers/index.mts')}`).href
    );
    const resources: Resource[] = [];
    const parameters: Array<{ name: string; value: string; secret: boolean }> = [];
    const builder = {
      appHostDirectory: () => Promise.resolve(join(root, 'aspire')),
      executionContext: () => ({ isRunMode: () => Promise.resolve(false) }),
      addParameter: (
        name: string,
        options: { value: string; secret: boolean },
      ) => {
        parameters.push({ name, ...options });
        return Promise.resolve({});
      },
      addDenoApp: (
        name: string,
        _workdir: string,
        _scriptPath: string,
      ) => {
        const resource = new Resource(name);
        resources.push(resource);
        return resource;
      },
    };
    await module.createNetScriptAppHost(builder, configPath);
    assertEquals(
      resources.map((resource) => resource.environment.NETSCRIPT_INSTALLATION_SECRET_FILE),
      Array(guard ? 7 : 5).fill(secretFile),
      'generated backend resources must receive the provisioned installation credential file reference',
    );
    assertEquals(parameters.length, 1);
    assertEquals(parameters[0], {
      name: 'netscript-installation-secret',
      value: await Deno.readTextFile(secretFile),
      secret: true,
    });
    assertEquals(resources.map((resource) => resource.name).sort(), [
      ...(guard ? ['auth'] : []),
      'orders',
      'sagas',
      ...(guard ? ['streams'] : []),
      'triggers',
      'workers',
      'workers-api',
    ]);
    for (const resource of resources) {
      assertEquals(
        resource.environment.NETSCRIPT_INSTALLATION_SECRET_FILE,
        secretFile,
      );
      assert(
        resource.permissions.some((value) =>
          value.startsWith(`--allow-read=./config,${secretFile}`)
        ),
      );
      if (resource.name === 'workers-api' || resource.name === 'streams') {
        assert(
          resource.permissions.some((value) =>
            value.includes('appsettings.json') && value.includes('service.ts')
          ),
        );
        assert(resource.permissions.some((value) => value.includes('services__auth__http__0')));
      }
      assert(
        resource.permissions.some((value) =>
          value.startsWith(
            '--allow-env=PORT,NETSCRIPT_INSTALLATION_SECRET_FILE,NETSCRIPT_PLUGIN_API_AUTH',
          )
        ),
      );
      assert(!JSON.stringify(resource).includes(parameters[0].value));
    }
    // Model the backend's delivered environment only after the AppHost provisions it.
    Deno.env.set('NETSCRIPT_INSTALLATION_SECRET_FILE', secretFile);
    await use(resources, secretFile);
  } finally {
    if (previous === undefined) {
      Deno.env.delete('NETSCRIPT_INSTALLATION_SECRET_FILE');
    } else Deno.env.set('NETSCRIPT_INSTALLATION_SECRET_FILE', previous);
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test('generated installation carrier gives services and all background processors only the file reference', () =>
  generatedCarrier(async (_resources, file) => {
    const secret = await loadInstallationSecret({ path: file });
    assertEquals(secret.kind, 'netscript.installation-secret');
  }));

Deno.test('provisioned internal calls reject anonymous, wrong, user-session and rotated credentials on both projections', () =>
  generatedCarrier(async (resources, file) => {
    const secret = await loadInstallationSecret({
      path: resources[0].environment.NETSCRIPT_INSTALLATION_SECRET_FILE,
    });
    const procedure = os;
    const router = {
      internal: {
        sync: procedure.meta(routeMeta({ method: 'POST', path: '/internal/sync' })).meta(
          accessMeta({ audience: 'internal' }),
        ).handler(() => ({ synced: true })),
      },
      public: {
        ping: procedure.meta(routeMeta({ method: 'POST', path: '/ping' })).handler(
          () => ({ pong: true }),
        ),
      },
    };
    const makeApp = (
      material: Awaited<ReturnType<typeof loadInstallationSecret>>,
    ) =>
      createService(router, { name: 'orders' })
        .withRPC({ rpcPath: '/api/rpc' })
        .withAuthn({
          allowAnonymous: ['/api', '/health'],
          authenticator: createCompositeAuthenticator([
            createInternalCredentialAuthenticator({
              secret: material,
              service: 'orders',
            }),
            {
              authenticate: (request) =>
                Promise.resolve(
                  request.header('authorization') === 'Bearer user-session'
                    ? {
                      ok: true as const,
                      principal: {
                        subject: 'user:owner',
                        scheme: 'bearer',
                        claims: {},
                        roles: ['service'],
                        scopes: ['*'],
                      },
                    }
                    : {
                      ok: false as const,
                      reason: 'invalid-credential' as const,
                    },
                ),
            },
          ]),
        })
        .withAuthz({ authorizer: createContractOverlayAuthorizer(router) })
        .build();
    const app = makeApp(secret);
    const contribution = createInternalCredentialSdkClientContribution({
      service: 'orders',
    });
    const prepared = await contribution.prepare({
      context: {},
      procedure: {
        path: ['internal', 'sync'],
        meta: { access: { audience: 'internal' } },
      },
      transport: {
        kind: 'http',
        origin: new URL('http://localhost:1'),
        rpcPath: '/api/rpc',
        secure: false,
      },
      input: {},
    });
    const authorization = prepared.headers?.authorization;
    assert(authorization);
    for (const path of ['/api/rpc/internal/sync', '/api/internal/sync']) {
      const invoke = (token?: string, service = app) =>
        service.fetch(
          new Request(`http://localhost${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(path.includes('/rpc/') ? { 'X-NetScript-RPC-Protocol': 'orpc-v2' } : {}),
              ...(token ? { authorization: token } : {}),
            },
            body: path.includes('/rpc/') ? '{"json":{}}' : '{}',
          }),
        );
      for (const token of [undefined, 'Bearer wrong', 'Bearer user-session']) {
        assert([401, 403].includes((await invoke(token)).status));
      }
      assertEquals((await invoke(authorization)).status, 200);
      assertEquals(
        (await invoke(
          `Bearer ${await deriveInternalCredential(secret, 'other-service')}`,
        )).status,
        401,
      );
      await Deno.writeTextFile(
        file,
        'rotated-installation-material-'.repeat(3),
      );
      const rotated = makeApp(await loadInstallationSecret({ path: file }));
      assertEquals((await invoke(authorization, rotated)).status, 401);
      assertEquals(
        (await invoke(
          `Bearer ${await deriveInternalCredential(
            await loadInstallationSecret({ path: file }),
            'orders',
          )}`,
          rotated,
        )).status,
        200,
      );
    }
    for (const path of ['/api/rpc/public/ping', '/api/ping']) {
      assertEquals(
        (await app.fetch(
          new Request(`http://localhost${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(path.includes('/rpc/') ? { 'X-NetScript-RPC-Protocol': 'orpc-v2' } : {}),
            },
            body: path.includes('/rpc/') ? '{"json":{}}' : '{}',
          }),
        )).status,
        200,
      );
    }
    await Deno.remove(file);
    await assertRejects(() => loadInstallationSecret({ path: file }));
  }));

Deno.test('documented internal recipe executes in the generated carrier project and catches a missing overlay', () =>
  generatedCarrier(async (_resources, file) => {
    const repoRoot = new URL('../../../../../../../../', import.meta.url);
    const recipe = await Deno.readTextFile(
      new URL('docs/site/services-sdk/how-to/call-internal-procedures.md', repoRoot),
    );
    const snippets = [...recipe.matchAll(/```ts\n([\s\S]*?)\n```/g)].map((match) => match[1]);
    assertEquals(snippets.length, 3, 'the executable recipe must contain all three modules');
    const root = join(dirname(file), 'recipe');
    await Deno.mkdir(root);
    for (
      const [index, name] of ['internal-contract', 'internal-service', 'internal-client'].entries()
    ) {
      await Deno.writeTextFile(join(root, `${name}.ts`), snippets[index]);
    }
    await Deno.copyFile(
      new URL('./fixtures/internal-recipe/proof.ts.template', import.meta.url),
      join(root, 'proof.ts'),
    );
    const config: { imports: Record<string, string>; catalog: Record<string, string> } = JSON.parse(
      await Deno.readTextFile(new URL('deno.json', repoRoot)),
    );
    const orpcServerRange = config.catalog['@orpc/server'];
    assert(typeof orpcServerRange === 'string', 'root deno.json catalog must pin @orpc/server');
    await Deno.writeTextFile(
      join(root, 'imports.json'),
      JSON.stringify({
        imports: { ...config.imports, '@orpc/server': `npm:@orpc/server@${orpcServerRange}` },
      }),
    );
    const run = () =>
      new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--no-lock',
          '--allow-all',
          '--unstable-kv',
          '--config',
          new URL('deno.json', repoRoot).pathname,
          '--import-map',
          join(root, 'imports.json'),
          join(root, 'proof.ts'),
        ],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
    const positive = await run();
    // Do not print child output: a failing assertion could include credential material.
    assertEquals(positive.code, 0, 'documented recipe execution must succeed');
    assert(new TextDecoder().decode(positive.stdout).includes('rotation PASS'));
    const unguarded = snippets[1].replace('.withAuthz(auth.authz)', '');
    assert(unguarded !== snippets[1], 'negative control must remove the contract overlay');
    await Deno.writeTextFile(join(root, 'internal-service.ts'), unguarded);
    const negative = await run();
    assert(negative.code !== 0, 'the proof must reject the historical unguarded OpenAPI lane');
    assert(
      new TextDecoder().decode(negative.stderr).includes('anonymous'),
      'negative control must fail on anonymous access, not an unrelated startup error',
    );
  }));

Deno.test('AppHost wires the verifier and advertises only guarded plugin APIs to backend clients', () =>
  generatedCarrier((resources) => {
    for (const resource of resources) {
      assertEquals(resource.environment.NETSCRIPT_PLUGIN_API_AUTH, 'workers-api');
      assertEquals(
        resource.environment.services__auth__http__0,
        resource.name === 'workers-api' ? 'http://localhost:1' : undefined,
      );
    }
    return Promise.resolve();
  }, true));
