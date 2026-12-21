import type { DoctorCheck, DoctorReport } from '@netscript/plugin/adapter';
import { dirname, join, relative, resolve } from '@std/path';
import { type AppEntry, AppEntrySchema } from '@netscript/aspire/config';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import { TEMPLATE_KEYS } from '../../assets/manifest.ts';
import { renderTemplateAssetSync } from '../templates/template-asset.ts';
import { readAuthServiceName, SERVICE_PUBLIC_REASON } from '../service/auth-policy.ts';

interface BrowserAuthEntry {
  readonly Enabled?: boolean;
  readonly ApiPublicReason?: string;
  readonly Type?: string;
  readonly Workdir?: string;
  readonly Entrypoint?: string;
  readonly Auth?: AppEntry['Auth'];
  PluginReferences?: string[];
}
interface BrowserAuthSettings {
  NetScript?: {
    Plugins?: Record<string, BrowserAuthEntry>;
    Apps?: Record<string, BrowserAuthEntry>;
    Services?: Record<string, BrowserAuthEntry>;
  };
}
interface BrowserAuthFile {
  readonly path: string;
  readonly content: string;
  readonly overwrite?: boolean;
  readonly authored?: boolean;
}

/** Written paths and informational checks from browser-auth reconciliation. */
export interface BrowserAuthReconciliationResult {
  /** Files actually created or updated by the existing scaffold policy. */
  readonly written: readonly string[];
  /** Preserved browser files; informational checks always have ok=true. */
  readonly report: DoctorReport;
}

const BROWSER_AUTH_REPORT = 'browser-auth';
const SKIP_REASON = { authored: 'authored topology', present: 'already present' } as const;

// Only scaffold-owned reasons may be replaced; whitespace outside strings is immaterial.
const PUBLIC_REASONS = [
  'Scaffold demo is public; #1382 L2 will wire the guarded auth policy',
  SERVICE_PUBLIC_REASON,
];
const PUBLIC_POLICY = new RegExp(
  String.raw`\bauth\s*:\s*\{\s*public\s*:\s*true\s*,\s*reason\s*:\s*(?:` +
    PUBLIC_REASONS.map((reason) => {
      const escaped = reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return `'${escaped}'|"${escaped}"`;
    }).join('|') + String.raw`)\s*,?\s*\}\s*,`,
);

/** Exact authored paths a lifecycle rollback must preserve before browser reconciliation. */
export async function browserAuthReconciliationPaths(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const auth = await readAuthServiceName(projectRoot, fs);
  if (!auth) return [];
  const settingsPath = join(projectRoot, 'appsettings.json');
  if (!await fs.exists(settingsPath)) return [];
  const settings = JSON.parse(await fs.readFile(settingsPath)) as BrowserAuthSettings;
  return [
    join(projectRoot, 'auth/bff.ts'),
    join(projectRoot, 'auth/service.ts'),
    ...browserApps(settings.NetScript?.Apps).filter(({ ownership }) =>
      ownership.Auth?.BrowserTopology !== 'authored'
    ).flatMap(({ name, entry }) => [
      dirname(appAuthRoute(projectRoot, name, entry)),
      ...Object.keys(settings.NetScript?.Services ?? {}).map((service) =>
        appServiceSessionRoute(projectRoot, name, entry, service)
      ),
    ]),
    ...Object.entries(settings.NetScript?.Services ?? {}).map(([name, entry]) =>
      serviceEntrypoint(projectRoot, name, entry)
    ),
  ];
}

/** Reconcile browser auth across lifecycle paths using the CLI's injected filesystem boundary. */
export async function reconcileBrowserAuth(
  projectRoot: string,
  fs: FileSystemPort,
  formatter?: GeneratedSourceFormatterPort,
): Promise<BrowserAuthReconciliationResult> {
  const written: string[] = [];
  const checks: DoctorCheck[] = [];
  const result: BrowserAuthReconciliationResult = {
    written,
    report: { plugin: BROWSER_AUTH_REPORT, checks },
  };
  const auth = await readAuthServiceName(projectRoot, fs);
  if (!auth) return result;
  const settingsPath = join(projectRoot, 'appsettings.json');
  const settings = JSON.parse(
    await fs.readFile(settingsPath),
  ) as BrowserAuthSettings;
  const config = settings.NetScript;
  if (!config) return result;
  const sessionContracts = new Map<string, string>();
  for (const service of Object.keys(config.Services ?? {})) {
    const contract = join(projectRoot, 'contracts/versions/v1', `${service}.contract.ts`);
    if (!await fs.exists(contract)) continue;
    // Older or authored contracts need not implement the generated identity proof.
    // Debt CLI-BROWSER-SESSION-CONTRACT-DETECTION: replace source sniffing with a
    // structural capability marker before extending authored-contract support.
    if (/\bsession:\s*baseContract\b/.test(await fs.readFile(contract))) {
      sessionContracts.set(service, contract);
    }
  }
  const apps = browserApps(config.Apps);
  const scaffoldApps = apps.filter(({ ownership }) =>
    ownership.Auth?.BrowserTopology !== 'authored'
  );
  // Preserve the legacy helper-only flow when no browser apps are configured.
  // Task and desktop entries cannot opt an authored browser app back into scaffolding.
  const scaffoldBrowser = apps.length === 0 || scaffoldApps.length > 0;
  if (scaffoldBrowser) {
    // The generated BFF is root userland, so its direct cookie dependency belongs here.
    const denoPath = join(projectRoot, 'deno.json');
    const deno = JSON.parse(await fs.exists(denoPath) ? await fs.readFile(denoPath) : '{}') as {
      imports?: Record<string, string>;
    };
    deno.imports ??= {};
    if (deno.imports['@std/http/cookie'] === undefined) {
      deno.imports['@std/http/cookie'] = 'jsr:@std/http@^1/cookie';
      await fs.writeFile(denoPath, `${JSON.stringify(deno, null, 2)}\n`);
    }
  }
  const authServiceName = `'${auth}'`;
  const files: BrowserAuthFile[] = [
    {
      path: join(projectRoot, 'auth/bff.ts'),
      authored: !scaffoldBrowser,
      content: renderTemplateAssetSync(TEMPLATE_KEYS.authBff, {
        authServiceName,
      }),
    },
    {
      path: join(projectRoot, 'auth/service.ts'),
      authored: !scaffoldBrowser,
      content: renderTemplateAssetSync(TEMPLATE_KEYS.authService, {
        authServiceName,
      }),
    },
  ];
  for (const { name, entry, ownership } of apps) {
    const authored = ownership.Auth?.BrowserTopology === 'authored';
    const resolvedRoot = resolve(projectRoot, entry.Workdir ?? `apps/${name}`);
    const resourcePath = relative(projectRoot, resolvedRoot);
    // Authored layouts were never constrained to generated resource directories.
    // Report their selected routes without probing paths outside that boundary.
    if (authored && (resourcePath === '' || resourcePath.startsWith('..'))) {
      for (
        const path of [
          join(resolvedRoot, 'routes/auth/[action].ts'),
          ...Array.from(
            sessionContracts.keys(),
            (service) => join(resolvedRoot, 'routes/examples', service, 'session.ts'),
          ),
        ]
      ) {
        checks.push({
          name: relative(projectRoot, path).replaceAll('\\', '/'),
          ok: true,
          message: `Skipped (${SKIP_REASON.authored}); authored app layout, not inspected.`,
        });
      }
      continue;
    }
    const appRoot = workspacePath(projectRoot, entry.Workdir ?? `apps/${name}`);
    const path = appAuthRoute(projectRoot, name, entry);
    // Custom layouts are left to their author; this route is for generated Fresh apps.
    if (!authored && !await fs.exists(join(appRoot, 'utils.ts'))) continue;
    const bffImport = relative(dirname(path), join(projectRoot, 'auth/bff.ts'))
      .replaceAll('\\', '/');
    files.push({
      path,
      authored,
      content: renderTemplateAssetSync(TEMPLATE_KEYS.authRoute, { bffImport }),
    });
    for (const [service, contract] of sessionContracts) {
      const route = appServiceSessionRoute(projectRoot, name, entry, service);
      const importFrom = (target: string) => {
        const specifier = relative(dirname(route), target).replaceAll('\\', '/');
        return specifier.startsWith('.') ? specifier : `./${specifier}`;
      };
      files.push({
        path: route,
        authored,
        content: renderTemplateAssetSync(TEMPLATE_KEYS.authServiceSessionRoute, {
          serviceName: service,
          utilsImport: importFrom(join(appRoot, 'utils.ts')),
          contractImport: importFrom(contract),
          bffImport: importFrom(join(projectRoot, 'auth/bff.ts')),
        }),
      });
    }
    if (authored) continue;
    entry.PluginReferences = [
      ...new Set([...(entry.PluginReferences ?? []), auth]),
    ];
  }
  for (const [name, entry] of Object.entries(config.Services ?? {})) {
    const path = serviceEntrypoint(projectRoot, name, entry);
    if (!await fs.exists(path)) continue;
    const current = await fs.readFile(path);
    if (
      !current.includes('await defineService(router, {') &&
      !current.includes('createServicePreset(router, {')
    ) continue;
    if (current.includes('authenticator: browserAuthenticator')) continue;
    // An authored guarded policy is authoritative; a scaffold opt-out must compose exactly.
    const publicPolicy = current.match(PUBLIC_POLICY)?.[0];
    if (!publicPolicy) {
      if (
        /\bauth\s*:/.test(current) && !current.includes('Scaffold demo is public') &&
        !current.includes(SERVICE_PUBLIC_REASON)
      ) continue;
      throw new TypeError(
        `Cannot wire browser auth for ${name}: expected the scaffold public policy with an unchanged reason`,
      );
    }
    const authImport = relative(
      dirname(path),
      join(projectRoot, 'auth/service.ts'),
    ).replaceAll('\\', '/');
    files.push({
      path,
      overwrite: true,
      content: `import { browserAuthenticator } from '${authImport}';\n` +
        "import { createContractAuthorizer } from '@netscript/service/auth';\n" +
        current.replace(
          publicPolicy,
          `auth: {
    authn: {
      authenticator: browserAuthenticator,
      // Public discovery endpoints; demo procedures declare access in their contracts.
      allowAnonymous: ['/health', '/api/openapi.json', '/api/docs'],
    },
    authz: { authorizer: createContractAuthorizer(router) },
  },`,
        ),
    });
    entry.PluginReferences = [
      ...new Set([...(entry.PluginReferences ?? []), auth]),
    ];
  }
  if (
    !scaffoldBrowser &&
    (files.some((file) => file.overwrite) ||
      ['workers-api', 'sagas-api', 'triggers-api', 'streams'].some((name) => {
        const entry = config.Plugins?.[name];
        return entry && entry.Enabled !== false && !entry.ApiPublicReason?.trim();
      }))
  ) {
    files.push({
      path: join(projectRoot, 'auth/service.ts'),
      content: renderTemplateAssetSync(TEMPLATE_KEYS.authService, { authServiceName }),
    });
  }
  // The independent service policy may opt auth/service.ts back into generation.
  const candidates = new Map(files.map((file) => [file.path, file]));
  for (const file of candidates.values()) {
    const present = await fs.exists(file.path);
    // Missing authored files need no generator comparison or formatter process.
    if (file.authored && !present) {
      checks.push({
        name: relative(projectRoot, file.path).replaceAll('\\', '/'),
        ok: true,
        message: `Skipped (${SKIP_REASON.authored}); preserved.`,
      });
      continue;
    }
    const content = formatter
      ? await formatter.formatContent(file.path, file.content)
      : file.content;
    const current = present ? await fs.readFile(file.path) : undefined;
    const divergent = present && current !== content;
    if (file.authored || (present && !file.overwrite)) {
      // An exact generator rerun is current; only preserved differences need attention.
      if (file.authored || divergent) {
        checks.push({
          name: relative(projectRoot, file.path).replaceAll('\\', '/'),
          ok: true,
          message: `Skipped (${file.authored ? SKIP_REASON.authored : SKIP_REASON.present}); ` +
            (divergent ? 'divergent from current generator output; preserved.' : 'preserved.'),
        });
      }
      continue;
    }
    if (current === content) continue;
    await fs.createDir(dirname(file.path));
    await fs.writeFile(file.path, content);
    written.push(file.path);
  }
  const content = `${JSON.stringify(settings, null, 2)}\n`;
  if (await fs.readFile(settingsPath) !== content) {
    await fs.writeFile(settingsPath, content);
  }
  return result;
}

function browserApps(apps: Record<string, BrowserAuthEntry> | undefined) {
  return Object.entries(apps ?? {}).map(([name, entry]) => ({
    name,
    entry,
    // Validate only the ownership projection with the existing settings contract.
    // Unrelated fields must not turn this reconciler into a full settings validator.
    ownership: AppEntrySchema.parse({ Type: entry.Type, Auth: entry.Auth }),
  })).filter(({ ownership }) => ownership.Type === 'app');
}

function appAuthRoute(root: string, name: string, entry: BrowserAuthEntry): string {
  return join(workspacePath(root, entry.Workdir ?? `apps/${name}`), 'routes/auth/[action].ts');
}

function appServiceSessionRoute(
  root: string,
  name: string,
  entry: BrowserAuthEntry,
  service: string,
): string {
  return join(
    workspacePath(root, entry.Workdir ?? `apps/${name}`),
    'routes/examples',
    service,
    'session.ts',
  );
}

function serviceEntrypoint(root: string, name: string, entry: BrowserAuthEntry): string {
  return join(
    workspacePath(root, entry.Workdir ?? `services/${name}`),
    entry.Entrypoint ?? 'src/main.ts',
  );
}

function workspacePath(root: string, path: string): string {
  const resolved = resolve(root, path);
  const rel = relative(root, resolved);
  if (rel.startsWith('..') || rel === '') {
    throw new TypeError(
      'Browser auth requires a resource directory inside its workspace',
    );
  }
  return resolved;
}
