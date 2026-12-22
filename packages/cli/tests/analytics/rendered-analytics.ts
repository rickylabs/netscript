/** The analytics starter outside a project, so that its own tests can run in this repository. */
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import workspace from '../../../../deno.json' with { type: 'json' };
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';
import { analyticsFiles } from '../../src/kernel/adapters/starters/analytics/analytics-files.ts';
import { reportFiles } from '../../src/kernel/adapters/starters/shared/reports.ts';
import { signInFiles } from '../../src/kernel/adapters/starters/shared/sign-in.ts';

const assets = fromFileUrl(new URL('../../src/kernel/assets/', import.meta.url));

/** The address of a package, for a file outside the workspace. */
function addressOf(specifier: string): string {
  const catalog = workspace.catalog as Record<string, string>;
  if (specifier in catalog) return `npm:${specifier}@${catalog[specifier]}`;
  for (const [pkg, version] of Object.entries(catalog)) {
    if (specifier.startsWith(`${pkg}/`)) {
      return `npm:${pkg}@${version}${specifier.slice(pkg.length)}`;
    }
  }
  return import.meta.resolve(specifier);
}

/** They need the database of a project. */
const NEEDS_DATABASE = /\/adapters\/drizzle-|\/src\/main\.ts$|^database\//;

export interface RenderedAnalytics extends AsyncDisposable {
  readonly root: string;
  /** Load one of the rendered files. */
  load<T>(path: string): Promise<T>;
}

/** Render the starter into a new folder, with the addresses of the packages in its files. */
export async function renderAnalytics(): Promise<RenderedAnalytics> {
  const root = await Deno.makeTempDir({ prefix: 'analytics-starter-' });
  const write = async (path: string, text: string) => {
    await Deno.mkdir(dirname(join(root, path)), { recursive: true });
    await Deno.writeTextFile(join(root, path), text);
  };
  const files: [string, string][] = [
    ...signInFiles('web', 'analytics', 'sqlite'),
    ...reportFiles('web'),
    ...analyticsFiles('web', 'sqlite'),
  ]
    .filter(([path]) => !NEEDS_DATABASE.test(path))
    // The setup of a project copies the background files into place.
    .map(([path, template]) => [path.replace('starter/resources/', ''), template]);
  files.push(['services/analytics/src/routers/health.ts', 'service/routers/health.ts.template']);
  const contracts = toFileUrl(join(root, 'contracts/mod.ts')).href;
  const database = toFileUrl(join(root, 'database/mod.ts')).href;
  await write('database/mod.ts', 'export const appSchema = {}; export type AppDb = unknown;\n');
  for (const [path, template] of files) {
    const source = await Deno.readTextFile(join(assets, template));
    await write(
      path,
      path.endsWith('.js') ? source : renderTemplate(source, {
        projectName: 'my-analytics',
        appName: 'web',
        dbEngine: 'sqlite',
        serviceName: 'analytics',
        servicePort: '3001',
      }).replaceAll("from '@my-analytics/contracts'", `from '${contracts}'`)
        .replaceAll("from '@database'", `from '${database}'`)
        .replace(
          /from '((?:@netscript\/|@orpc\/|@std\/|drizzle-orm|zod)[^']*)'/g,
          (_, specifier) => `from '${addressOf(specifier)}'`,
        ),
    );
  }
  await write(
    'contracts/mod.ts',
    "import { AnalyticsV1 } from './versions/v1/analytics.contract.ts';\n" +
      'export const v1 = { analytics: AnalyticsV1 };\n',
  );
  return {
    root,
    load: (path) => import(toFileUrl(join(root, path)).href),
    [Symbol.asyncDispose]: () => Deno.remove(root, { recursive: true }),
  };
}
