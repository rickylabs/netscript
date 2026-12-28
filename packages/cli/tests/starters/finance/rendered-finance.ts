/** The finance starter outside a project, so that its pure modules and jobs can be tested directly. */
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import workspace from '../../../../../deno.json' with { type: 'json' };
import { renderTemplate } from '../../../src/kernel/adapters/scaffold/template-adapter.ts';
import { financeFiles } from '../../../src/kernel/adapters/starters/finance/finance-files.ts';

const assets = fromFileUrl(new URL('../../../src/kernel/assets/', import.meta.url));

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

const NEEDS_DATABASE = /\/adapters\/drizzle-|\/src\/main\.ts$|^database\//;

export interface RenderedFinance extends AsyncDisposable {
  readonly root: string;
  load<T>(path: string): Promise<T>;
}

/** Render the finance starter into a temp folder with workspace package specifiers resolved. */
export async function renderFinance(): Promise<RenderedFinance> {
  const root = await Deno.makeTempDir({ prefix: 'finance-starter-' });
  const write = async (path: string, text: string) => {
    await Deno.mkdir(dirname(join(root, path)), { recursive: true });
    await Deno.writeTextFile(join(root, path), text);
  };
  const files: [string, string][] = [
    ...financeFiles('portal', 'sqlite'),
  ]
    .filter(([path]) => !NEEDS_DATABASE.test(path))
    .map(([path, template]) => [path.replace('starter/resources/', ''), template]);
  files.push(['services/finance/src/routers/health.ts', 'service/routers/health.ts.template']);
  const contracts = toFileUrl(join(root, 'contracts/mod.ts')).href;
  const database = toFileUrl(join(root, 'database/mod.ts')).href;
  await write('database/mod.ts', 'export const appSchema = {}; export type AppDb = unknown;\n');
  for (const [path, template] of files) {
    const source = await Deno.readTextFile(join(assets, template));
    await write(
      path,
      renderTemplate(source, {
        projectName: 'my-finance',
        appName: 'portal',
        dbEngine: 'sqlite',
        serviceName: 'finance',
        brandName: 'Alder',
        servicePort: '3001',
      })
        .replaceAll("from '@my-finance/contracts'", `from '${contracts}'`)
        .replaceAll("from '@database'", `from '${database}'`)
        .replace(
          /from '((?:@netscript\/|@orpc\/|@std\/|drizzle-orm|zod)[^']*)'/g,
          (_, specifier) => `from '${addressOf(specifier)}'`,
        ),
    );
  }
  await write(
    'contracts/mod.ts',
    "import { FinanceV1 } from './versions/v1/finance.contract.ts';\n" +
      'export const v1 = { finance: FinanceV1 };\n',
  );
  return {
    root,
    load: (path) => import(toFileUrl(join(root, path)).href),
    [Symbol.asyncDispose]: () => Deno.remove(root, { recursive: true }),
  };
}
