/** Test boundary for executed app registration; no Aspire process is started. */
import { checkGeneratedFiles } from '../../../../../../../../.llm/tools/testing/check-generated-files.ts';
import { assert, assertEquals } from '@std/assert';
import { toFileUrl } from '@std/path';
import type { NetScriptConfig } from '@netscript/aspire/types';
import { generateRegisterApps } from '../register/generate-register-apps.ts';
import { SCAFFOLD_WORKSPACE_CATALOG } from '../../../../constants/scaffold/scaffold-app-catalog.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../application/registries/template-registry.ts';
import { TEMPLATE_KEYS } from '../../../../assets/manifest.ts';

DEFAULT_TEMPLATE_REGISTRY.register(
  TEMPLATE_KEYS.generatedAspireHelpersGenerateRegisterApps1,
  {
    path: TEMPLATE_KEYS.generatedAspireHelpersGenerateRegisterApps1,
    content: await Deno.readTextFile(
      new URL(
        '../../../../assets/generated/aspire/helpers/generate-register-apps-1.ts.template',
        import.meta.url,
      ),
    ),
  },
);
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

// Relevant restored 17.0.2 SDK contract: aspire.mts re-exports ReferenceExpression
// and EndpointProperty (including BrowserOrigins). As in the SDK, `create` itself accepts a nested
// expression; the AppHost refuses it later, see RecordingResource.withEnvironment().
const SDK_DOUBLE = `
export const EndpointProperty = { BrowserOrigins: 'BrowserOrigins' } as const;
export interface EndpointReferenceExpression {
  readonly resourceName: string;
  readonly property: string;
}
export interface EndpointReference {
  readonly resourceName: string;
  property(property: string): EndpointReferenceExpression;
}
export class ReferenceExpression {
  private constructor(readonly strings: readonly string[], readonly values: readonly unknown[]) {}
  static create(strings: TemplateStringsArray, ...values: unknown[]): ReferenceExpression {
    if (values.some((value) => value === null || value === undefined)) {
      throw new Error('Cannot use null or undefined in reference expression');
    }
    return new ReferenceExpression([...strings], values);
  }
}
export interface Resource {
  withDenoTask(taskName: string): Resource;
  withDenoScriptArgs(args: readonly string[]): Resource;
  withEnvironment(key: string, value: unknown): Resource;
  withHttpEndpoint(options: unknown): Resource;
  withHttpHealthCheck(options: unknown): Resource;
  withBrowserLogs(): Resource;
  waitForCompletion(resource: Resource): Resource;
  getEndpoint(name: string): Promise<EndpointReference>;
}
export interface DistributedApplicationBuilder {
  addDenoApp(name: string, workdir: string, scriptPath: string): Resource;
}
`;

// Use the canonical @netscript/aspire config/resource types directly.
const aspireTypesUrl = new URL('../../../../../../../../packages/aspire/types.ts', import.meta.url)
  .href;

const COMPAT_DOUBLE = `
export type { NetScriptConfig } from '${aspireTypesUrl}';
export function buildViteEnvVarName(name: string) { return { full: name, shorthand: name }; }
export function resolveWorkspacePath(root: string, path: string) { return root + '/' + path; }
export function withCacheReference(_resource: unknown, _cache: unknown) {}
`;

function isExpression(value: unknown): value is { readonly values: readonly unknown[] } {
  return value !== null && typeof value === 'object' && 'strings' in value &&
    'values' in value && Array.isArray(value.values);
}

export class RecordingResource {
  readonly environment: { key: string; value: unknown }[] = [];
  constructor(readonly name: string) {}
  withDenoTask(): this {
    return this;
  }
  withDenoScriptArgs(): this {
    return this;
  }
  /** Refuses a nested expression with the error of a real AppHost. */
  withEnvironment(key: string, value: unknown): this {
    if (isExpression(value) && value.values.some(isExpression)) {
      throw new TypeError(
        "Capability 'Aspire.Hosting/withEnvironment' requires handle of type 'String | ReferenceExpression', got 'object'",
      );
    }
    this.environment.push({ key, value });
    return this;
  }
  withHttpEndpoint(): this {
    return this;
  }
  withHttpHealthCheck(): this {
    return this;
  }
  withBrowserLogs(): this {
    return this;
  }
  waitForCompletion(): this {
    return this;
  }
  getEndpoint(): Promise<{
    resourceName: string;
    property: (property: string) => { resourceName: string; property: string };
  }> {
    const endpoint = { resourceName: this.name } as {
      resourceName: string;
      property: (property: string) => { resourceName: string; property: string };
    };
    Object.defineProperty(endpoint, 'property', {
      value: (property: string) => ({ resourceName: this.name, property }),
      enumerable: false,
    });
    return Promise.resolve(endpoint);
  }
}

interface GeneratedModule {
  registerApps(
    builder: { addDenoApp(name: string, workdir: string, scriptPath: string): RecordingResource },
    config: NetScriptConfig,
    infrastructure: object,
    services: Map<string, RecordingResource>,
    plugins: Map<string, RecordingResource>,
    root: string,
    background?: Map<string, RecordingResource>,
  ): Promise<Map<string, unknown>>;
}

function isGeneratedModule(value: unknown): value is GeneratedModule {
  return value !== null && typeof value === 'object' &&
    'registerApps' in value && typeof value.registerApps === 'function';
}

/** Emitted sources that passed the type check in this run; equal output needs no second check. */
const typeChecked = new Set<string>();

/** Executes emitted code with recording resources and checks its SDK-facing types. */
export async function registerWorkspace(
  config: NetScriptConfig,
  generatedConfig: NetScriptConfig = config,
) {
  const root = await Deno.makeTempDir({ prefix: 'netscript-cors-' });
  const services = new Map(
    Object.keys(config.Services).map((
      name,
    ) => [name, new RecordingResource(name)]),
  );
  const plugins = new Map(
    Object.keys(config.Plugins).map((
      name,
    ) => [name, new RecordingResource(name)]),
  );
  const apps = new Map<string, RecordingResource>();
  const background = new Map(
    Object.keys(config.BackgroundProcessors).map((name) => [name, new RecordingResource(name)]),
  );
  // Existing declarations are overridden by the workspace origin policy.
  for (const target of [...services.values(), ...plugins.values()]) {
    target.withEnvironment('NETSCRIPT_CORS_ORIGINS', 'https://stale.example');
  }
  try {
    await Deno.mkdir(`${root}/.helpers`);
    await Deno.mkdir(`${root}/.aspire/modules`, { recursive: true });
    await Deno.writeTextFile(`${root}/.aspire/modules/aspire.mts`, SDK_DOUBLE);
    await Deno.writeTextFile(
      `${root}/.helpers/_aspire-compat.mts`,
      COMPAT_DOUBLE,
    );
    await Deno.writeTextFile(
      `${root}/.helpers/register-infrastructure.mts`,
      'export interface InfrastructureContext { primaryCacheWiring?: unknown }',
    );
    const path = `${root}/.helpers/register-apps.mts`;
    const source = generateRegisterApps({
      apps: generatedConfig.Apps,
      version: config.Version,
      denoDefaults: config.Defaults.Deno,
    });
    await Deno.writeTextFile(path, source);
    const configPath = `${root}/deno.json`;
    await Deno.writeTextFile(
      configPath,
      JSON.stringify({
        lock: false,
        catalog: SCAFFOLD_WORKSPACE_CATALOG,
        imports: { zod: 'catalog:' },
      }),
    );
    if (!typeChecked.has(source)) {
      const checked = await checkGeneratedFiles({
        args: ['check', '--config', configPath, '--no-lock', '--unstable-kv', path],
      });
      assertEquals(checked.code, 0, new TextDecoder().decode(checked.stderr));
      typeChecked.add(source);
    }
    const module: unknown = await import(toFileUrl(path).href);
    assert(isGeneratedModule(module));
    await module.registerApps(
      {
        addDenoApp(name) {
          const app = new RecordingResource(name);
          apps.set(name, app);
          return app;
        },
      },
      config,
      {},
      services,
      plugins,
      root,
      background,
    );
    return { services, plugins, apps };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/** Resolves the recorded expression only AFTER registration, like AppHost allocation. */
export function allocatedValue(
  value: unknown,
  origins: ReadonlyMap<string, string>,
): string {
  if (typeof value === 'string') return value;
  assert(value !== null && typeof value === 'object');
  if ('resourceName' in value) {
    assert(typeof value.resourceName === 'string');
    const origin = origins.get(value.resourceName);
    assert(origin, `Unallocated endpoint: ${value.resourceName}`);
    return origin;
  }
  assert('strings' in value && Array.isArray(value.strings));
  assert('values' in value && Array.isArray(value.values));
  let result = '';
  for (let i = 0; i < value.strings.length; i++) {
    result += value.strings[i];
    if (i < value.values.length) {
      result += allocatedValue(value.values[i], origins);
    }
  }
  return result;
}

export function corsValue(resource: RecordingResource): unknown {
  return resource.environment.filter((call) => call.key === 'NETSCRIPT_CORS_ORIGINS').at(-1)?.value;
}
