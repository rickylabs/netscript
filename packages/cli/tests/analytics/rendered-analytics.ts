/** Files of the analytics starter rendered outside a project so repository tests can load and run them. */
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';

const repoRoot = fromFileUrl(new URL('../../../../', import.meta.url));
const assets = fromFileUrl(new URL('../../src/kernel/assets/', import.meta.url));
const starter = join(assets, 'starters/analytics');

export interface RenderedAnalytics extends AsyncDisposable {
  readonly root: string;
  readonly configPath: string;
  /** Load one of the rendered files. */
  load<T>(path: string): Promise<T>;
  /** Read raw text of one of the rendered files. */
  readText(path: string): Promise<string>;
}

const CONTEXT = {
  projectName: 'my-analytics',
  serviceName: 'analytics',
  servicePort: '3001',
};

/** Convert resolved HTTPS JSR and cached npm file URLs back to typed `jsr:`/`npm:` specifiers. */
function resolveSpecifier(specifier: string): string {
  const resolved = import.meta.resolve(specifier);
  const jsrMatch = /^https:\/\/jsr\.io\/(@[^/]+\/[^/]+)\/([^/]+)\/(.+)$/.exec(resolved);
  if (jsrMatch) {
    const [, pkg, version, subpath] = jsrMatch;
    return subpath === 'mod.ts' ? `jsr:${pkg}@${version}` : `jsr:${pkg}@${version}/${subpath}`;
  }
  const npmMatch = /\/registry\.npmjs\.org\/((?:@[^/]+\/)?[^/]+)\/([^/]+)\//.exec(resolved);
  if (npmMatch) {
    const [, pkg, version] = npmMatch;
    const suffix = specifier.startsWith(`${pkg}/`) ? specifier.slice(pkg.length) : '';
    return `npm:${pkg}@${version}${suffix}`;
  }
  return resolved;
}

/** Build a standalone deno.json for the temp project using local monorepo packages and strict checking. */
async function buildStandaloneConfig(root: string): Promise<string> {
  const rootManifest = JSON.parse(await Deno.readTextFile(join(repoRoot, 'deno.json'))) as {
    readonly catalog?: Readonly<Record<string, string>>;
    readonly imports?: Readonly<Record<string, string>>;
  };
  const catalog = rootManifest.catalog ?? {};
  const imports: Record<string, string> = {
    '@my-analytics/contracts': './contracts/mod.ts',
    '@std/assert': 'jsr:@std/assert@^1',
    '@std/path': 'jsr:@std/path@^1',
  };
  for (const [name, version] of Object.entries(catalog)) {
    imports[name] = `npm:${name}@${version}`;
  }
  for (const [key, value] of Object.entries(rootManifest.imports ?? {})) {
    imports[key] = value === 'catalog:' && catalog[key] ? `npm:${key}@${catalog[key]}` : value;
  }

  for (const dir of ['packages', 'plugins']) {
    const base = join(repoRoot, dir);
    for await (const entry of Deno.readDir(base)) {
      if (!entry.isDirectory) continue;
      const manifestPath = join(base, entry.name, 'deno.json');
      let manifest: {
        readonly name?: string;
        readonly exports?: string | Readonly<Record<string, string>>;
        readonly imports?: Readonly<Record<string, string>>;
      };
      try {
        manifest = JSON.parse(await Deno.readTextFile(manifestPath));
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) continue;
        throw error;
      }
      for (const [key, value] of Object.entries(manifest.imports ?? {})) {
        if (key.startsWith('@netscript/')) continue;
        if (value === 'catalog:' && catalog[key]) {
          imports[key] = `npm:${key}@${catalog[key]}`;
        } else if (!key.startsWith('.')) {
          imports[key] = value;
        }
      }
      if (!manifest.name) continue;
      const pkgDir = join(base, entry.name);
      if (typeof manifest.exports === 'string') {
        imports[manifest.name] = toFileUrl(join(pkgDir, manifest.exports)).href;
      } else if (manifest.exports) {
        for (const [subpath, target] of Object.entries(manifest.exports)) {
          const fullName = subpath === '.' ? manifest.name : `${manifest.name}${subpath.slice(1)}`;
          imports[fullName] = toFileUrl(join(pkgDir, target)).href;
        }
      }
    }
  }

  const configPath = join(root, 'deno.json');
  await Deno.writeTextFile(
    configPath,
    JSON.stringify(
      {
        unstable: ['kv'],
        catalog,
        imports,
        compilerOptions: {
          strict: true,
          noImplicitAny: true,
          strictNullChecks: true,
          isolatedDeclarations: false,
        },
      },
      null,
      2,
    ),
  );
  return configPath;
}

/** Render analytics starter templates into a temporary workspace. */
async function renderAnalytics(
  files: Readonly<Record<string, string>>,
  options: { readonly rewriteImports?: boolean } = {},
): Promise<RenderedAnalytics> {
  const root = await Deno.makeTempDir({ prefix: 'analytics-starter-' });
  const configPath = await buildStandaloneConfig(root);

  const contractsBarrel = join(root, 'contracts/mod.ts');
  await Deno.mkdir(dirname(contractsBarrel), { recursive: true });
  await Deno.writeTextFile(
    contractsBarrel,
    "import { AnalyticsV1 } from './versions/v1/analytics.contract.ts';\n" +
      "export * from './versions/v1/analytics.contract.ts';\n" +
      'export const v1 = { analytics: AnalyticsV1 };\n',
  );
  const contractsUrl = toFileUrl(contractsBarrel).href;

  for (const [template, path] of Object.entries(files)) {
    const raw = await Deno.readTextFile(join(starter, `${template}.template`));
    const rendered = path.endsWith('.js') ? raw : renderTemplate(raw, CONTEXT);
    const target = join(root, path);
    await Deno.mkdir(dirname(target), { recursive: true });
    const content = path.endsWith('.js') || !options.rewriteImports ? rendered : rendered
      .replaceAll("from '@my-analytics/contracts'", `from '${contractsUrl}'`)
      .replace(
        /from '((?:@netscript\/|@orpc\/|@std\/|zod)[^']*)'/g,
        (_, specifier) => `from '${resolveSpecifier(specifier)}'`,
      );
    await Deno.writeTextFile(target, content);
  }

  return {
    root,
    configPath,
    load: (path) => import(toFileUrl(join(root, path)).href),
    readText: (path) => Deno.readTextFile(join(root, path)),
    [Symbol.asyncDispose]: () => Deno.remove(root, { recursive: true }),
  };
}

const CONTRACT = {
  'service/contract.ts': 'contracts/versions/v1/analytics.contract.ts',
};

const SERVICE_FILES = [
  'domain/visitor.ts',
  'domain/visitor_test.ts',
  'domain/address.ts',
  'domain/address_test.ts',
  'domain/user-agent.ts',
  'domain/user-agent_test.ts',
  'domain/visits.ts',
  'domain/visits_test.ts',
  'domain/report.ts',
  'domain/report_test.ts',
  'domain/funnel.ts',
  'domain/funnel_test.ts',
  'application/accounts.ts',
  'application/errors.ts',
  'application/intake.ts',
  'application/intake_test.ts',
  'application/totals.ts',
  'application/totals_test.ts',
  'application/workspaces.ts',
  'application/workspaces_test.ts',
  'application/sites.ts',
  'application/sites_test.ts',
  'application/funnels.ts',
  'application/reports.ts',
  'application/reports_test.ts',
  'routers/v1.ts',
  'router.ts',
  'service.ts',
  'access_test.ts',
] as const;

/** Renders the full testable analytics service (contract, domain, application, router, service and tests). */
export const renderService = (): Promise<RenderedAnalytics> =>
  renderAnalytics({
    ...CONTRACT,
    '../../service/routers/health.ts': 'services/analytics/src/routers/health.ts',
    ...Object.fromEntries(
      SERVICE_FILES.map((file) => [`service/${file}`, `services/analytics/src/${file}`]),
    ),
  });

/** Renders the background jobs, scheduled trigger and contract. */
export const renderJobs = (): Promise<RenderedAnalytics> =>
  renderAnalytics(
    {
      ...CONTRACT,
      'background/services.ts': 'workers/services.ts',
      'background/store-events.ts': 'workers/jobs/store-events.ts',
      'background/build-totals.ts': 'workers/jobs/build-totals.ts',
      'background/totals-schedule.ts': 'triggers/totals-schedule.ts',
    },
    { rewriteImports: true },
  );

/** Renders the website script together with the contract for schema validation. */
export const renderCollectScript = (): Promise<RenderedAnalytics> =>
  renderAnalytics(
    {
      ...CONTRACT,
      'site/collect.js': 'apps/web/static/collect.js',
    },
    { rewriteImports: true },
  );
