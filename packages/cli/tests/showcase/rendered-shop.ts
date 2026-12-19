/** Files of the shop starter outside a project, so that a test can load them. */
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';

const starter = fromFileUrl(new URL('../../src/kernel/assets/starters/shop/', import.meta.url));

type Address = (specifier: string) => string;

/** The address of a package in this process. It is a file in the cache once the package is loaded. */
const here: Address = (specifier) => import.meta.resolve(specifier);

/** The address of a package for another process, which cannot load a file of the cache. */
export const elsewhere: Address = (specifier) =>
  here(specifier).replace(
    /^file:.*\/npm\/registry\.npmjs\.org\/((?:@[^/]+\/)?[^/]+)\/([^/]+)\/.*$/,
    'npm:$1@$2',
  );

export interface RenderedShop extends AsyncDisposable {
  readonly root: string;
  /** Load one of the rendered files. */
  load<T>(path: string): Promise<T>;
}

/** Render templates of the shop into a new folder. The keys are templates, the values are targets. */
async function renderShop(
  files: Readonly<Record<string, string>>,
  address: Address = here,
): Promise<RenderedShop> {
  const root = await Deno.makeTempDir({ prefix: 'shop-starter-' });
  for (const [template, path] of Object.entries(files)) {
    const source = renderTemplate(await Deno.readTextFile(join(starter, `${template}.template`)), {
      projectName: 'my-shop',
      authProvider: 'sqlite',
    });
    const target = join(root, path);
    await Deno.mkdir(dirname(target), { recursive: true });
    // The files are outside the workspace here, so each package gets its address.
    await Deno.writeTextFile(
      target,
      source.replace(
        /from '((?:@netscript\/|@orpc\/|@std\/|zod)[^']*)'/g,
        (_, specifier) => `from '${address(specifier)}'`,
      ),
    );
  }
  return {
    root,
    load: (path) => import(toFileUrl(join(root, path)).href),
    [Symbol.asyncDispose]: () => Deno.remove(root, { recursive: true }),
  };
}

const CONTRACT = { 'service/contract.ts': 'contracts/versions/v1/shop.contract.ts' };

/** The background jobs and the checkout saga, with the contract that they use. */
export const renderJobs = (): Promise<RenderedShop> =>
  renderShop({
    ...CONTRACT,
    'background/services.ts': 'workers/services.ts',
    'background/checkout.ts': 'workers/jobs/checkout.ts',
    'background/fulfil-order.ts': 'workers/jobs/fulfil-order.ts',
    'background/checkout-saga.ts': 'sagas/checkout/checkout-saga.ts',
  });

/** Files of the shop service, with the contract that they use. */
export const renderService = (
  files: readonly string[],
  address?: Address,
): Promise<RenderedShop> =>
  renderShop({
    ...CONTRACT,
    ...Object.fromEntries(files.map((file) => [`service/${file}`, `services/shop/src/${file}`])),
  });

/** Files of the web app that need nothing but the contract. */
export const renderApp = (files: readonly string[]): Promise<RenderedShop> =>
  renderShop({
    ...CONTRACT,
    ...Object.fromEntries(files.map((file) => [`app/${file}`, `apps/web/${file}`])),
  });
