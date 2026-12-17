// Typed route companions follow @frsh/fresh dist/build/types.js. See THIRD_PARTY_NOTICES.md.
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { projectPath, type RouteGraph } from './fs-routes.ts';

export async function generateTypes(graph: RouteGraph): Promise<void> {
  const dir = join(graph.root, '.fresh');
  const types = join(dir, 'types');
  await mkdir(types, { recursive: true });
  const config = {
    compilerOptions: {
      rootDirs: ['..', './types'],
      jsx: 'react-jsx',
      jsxImportSource: 'preact',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      target: 'ESNext',
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
    },
  };
  await writeFile(join(dir, 'tsconfig.json'), JSON.stringify(config, null, 2) + '\n');
  for (const route of graph.routes) {
    const params = Array.from(
      route.path.matchAll(/:(\w+)(\??)/g),
      ([, name, optional]) => `${JSON.stringify(name)}${optional}: string`,
    );
    const rel = projectPath(graph.root, route.file);
    const parent = rel.startsWith('../')
      ? join(types, 'external', encodeURIComponent(dirname(rel)))
      : join(types, dirname(rel));
    await mkdir(parent, { recursive: true });
    const type = params.length ? `{ ${params.join('; ')} }` : 'Record<PropertyKey, never>';
    const source =
      `import type { HandlerContext, HandlerReturn, HttpMethod, PageContent, PageProps } from '@netscript/fresh-runtime/types';
export type Params = ${type};
type Input = { params: Params };
type Endpoint = (ctx: HandlerContext<Record<string, unknown>> & Input) => HandlerReturn | Promise<HandlerReturn>;
export declare function handlers<H extends Endpoint | Partial<Record<HttpMethod, Endpoint>>>(table: H): H;
export declare function handler<Data>(fn: (ctx: HandlerContext<Record<string, unknown>> & Input) => HandlerReturn<Data> | Promise<HandlerReturn<Data>>): typeof fn;
export declare function page<Data>(fn: (ctx: PageProps<Data, Record<string, unknown>> & Input) => PageContent | Promise<PageContent>): typeof fn;
`;
    await writeFile(join(parent, '$' + basename(route.file, extname(route.file)) + '.ts'), source);
  }
}
