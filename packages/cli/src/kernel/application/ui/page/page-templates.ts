import { dirname, relative, resolve } from '@std/path';
import type { ClientBinding } from '../../resource-slice/selection/client-selector.ts';
import {
  GENERATED_LINE_WIDTH,
  QUERY_MODULE_IDENTIFIERS,
  queryResultModuleParts,
  queryResultReturn,
} from './query-result-template.ts';

/** Inputs one `ui:add page` template generation renders from. */
export interface UiPageTemplateContext {
  /** Absolute route directory, `routes/<segment>`. */
  readonly dir: string;
  /** PascalCase component prefix derived from the last path segment. */
  readonly name: string;
  /** Human-readable title derived from the last path segment. */
  readonly title: string;
  /** Typed route id registered in `appRoutes`. */
  readonly routeId: string;
  /** Generated query client binding; present only for data-bound (`--island`) pages. */
  readonly binding?: ClientBinding;
}

/** Rendered contents of a page's generator-owned files. Data-bound pages carry all three. */
export type UiPageTemplateFiles = Readonly<{
  page: string;
  loader?: string;
  island?: string;
}>;

/** Where a page's generator-owned files live. Every template generation uses these paths. */
export function uiPagePaths(
  context: Pick<UiPageTemplateContext, 'dir' | 'name'>,
): Readonly<{ page: string; loader: string; island: string }> {
  return {
    page: resolve(context.dir, 'index.tsx'),
    loader: resolve(context.dir, '(_shared)', 'query-loaders.ts'),
    island: resolve(context.dir, '(_islands)', `${context.name}Island.tsx`),
  };
}

/** Render the files the current `ui:add page` writes. */
export function renderUiPage(context: UiPageTemplateContext): UiPageTemplateFiles {
  const { name, title, routeId, binding } = context;
  const page = pageTemplate(name, title, routeId, Boolean(binding));
  if (!binding) return { page };
  const paths = uiPagePaths(context);
  return {
    page,
    loader: loaderTemplate(binding, paths.loader, name),
    island: dataIslandTemplate(binding, paths.island, name),
  };
}

/** Render the module `ui:add island` writes at `path`. */
export function renderUiIsland(path: string, name: string, binding?: ClientBinding): string {
  return binding ? queryIslandTemplate(binding, path, name) : signalTemplate(name);
}

/** Relative import specifier from one generated module to another. */
export function specifier(from: string, target: string): string {
  const path = relative(dirname(from), target).replaceAll('\\', '/');
  return path.startsWith('.') ? path : `./${path}`;
}

/** Lower-case the first letter of a PascalCase name. */
export function camelCase(value: string): string {
  return value[0].toLowerCase() + value.slice(1);
}

function pageTemplate(
  name: string,
  title: string,
  routeId: string,
  dataBound: boolean,
): string {
  const camel = camelCase(name);
  // `define` would otherwise declare `definePage` over its own import.
  const pageName = distinctName(`${camel}Page`, ['PageHeader', 'appRoutes', 'definePage', 'page']);
  const imports = dataBound
    ? `import ${name}Island from './(_islands)/${name}Island.tsx';\nimport { load${name}Data } from './(_shared)/query-loaders.ts';\n`
    : '';
  const content = dataBound
    ? ''
    : `\nfunction ${name}Content() {\n  return <p>Start building this page here.</p>;\n}\n`;
  const layer = chainCall('withLayer', [
    `'${camel}'`,
    dataBound ? `${name}Island` : `${name}Content`,
    dataBound ? `{ loader: load${name}Data }` : '() => ({})',
  ]);
  const meta = `  .withMeta(() => ({ title: '${title}' }))`;
  const metaCall = meta.length <= GENERATED_LINE_WIDTH
    ? meta
    : `  .withMeta(() => ({\n    title: '${title}',\n  }))`;
  return `import { PageHeader } from '@app/components/ui/mod.ts';\nimport { appRoutes } from '@app/router.ts';\nimport { definePage } from '@app/utils.ts';\n${imports}${content}\nexport const ${pageName} = definePage()\n${
    chainCall('withRoute', [routeReference(routeId)])
  }\n${metaCall}\n${layer}\n  .withLayout((slots) => (\n    <main class='ns-shell ns-section ns-stack ns-stack--lg'>\n      <PageHeader>\n        <PageHeader.Main>\n          <PageHeader.Intro>\n            <h1>${title}</h1>\n          </PageHeader.Intro>\n        </PageHeader.Main>\n      </PageHeader>\n      {slots.${camel}()}\n    </main>\n  ))\n  .build();\n\nexport const { default: page } = ${pageName};\nexport { page as default };\n`;
}

/**
 * The page's `appRoutes['id']` argument. When even its own argument line overflows, `deno fmt`
 * breaks inside the brackets.
 */
function routeReference(routeId: string): string {
  const reference = `appRoutes['${routeId}']`;
  return `    ${reference},`.length <= GENERATED_LINE_WIDTH
    ? reference
    : `appRoutes[\n      '${routeId}'\n    ]`;
}

/** Emit a `.method(args)` chain link the way `deno fmt` lays it out at the generated width. */
function chainCall(method: string, args: readonly string[]): string {
  const line = `  .${method}(${args.join(', ')})`;
  if (line.length <= GENERATED_LINE_WIDTH) return line;
  return `  .${method}(\n${args.map((arg) => `    ${arg},\n`).join('')}  )`;
}

/**
 * Emit `export const name = value;`. Past the generated width, `deno fmt` puts each property of an
 * object literal on its own line, so a long page name never fails the workspace's `fmt --check`.
 */
function constDeclaration(name: string, value: string): string {
  const line = `export const ${name} = ${value};`;
  const object = value.match(/^\{ (.+) \}( as const)?$/);
  if (line.length <= GENERATED_LINE_WIDTH || !object) return line;
  const properties = object[1].split(', ').map((property) => `  ${property},\n`).join('');
  return `export const ${name} = {\n${properties}}${object[2] ?? ''};`;
}

/** Emit `head(params) {`, moving the parameter onto its own line the way `deno fmt` does. */
function functionSignature(head: string, params: string): string {
  const line = `${head}(${params}) {`;
  return line.length <= GENERATED_LINE_WIDTH ? line : `${head}(\n  ${params},\n) {`;
}

/** Emit the island's props alias, wrapped inside `NonNullable<…>` the way `deno fmt` does. */
function propsType(loader: string): string {
  const inner = `InferDefinePageLayerLoaderProps<typeof ${loader}>`;
  const line = `type Props = NonNullable<${inner}>;`;
  if (line.length <= GENERATED_LINE_WIDTH) return line;
  const argument = `  ${inner}`.length <= GENERATED_LINE_WIDTH
    ? `  ${inner}`
    : `  InferDefinePageLayerLoaderProps<\n    typeof ${loader}\n  >`;
  return `type Props = NonNullable<\n${argument}\n>;`;
}

function loaderTemplate(binding: ClientBinding, path: string, name: string): string {
  const query = binding.queries;
  const input = `${camelCase(name)}ListInput`;
  return `import { createNetScriptQueryClient } from '@netscript/sdk/query-client';\nimport { ${query} } from '${
    specifier(path, binding.path)
  }';\n\n${
    constDeclaration(input, binding.input)
  }\n\n/** Server prefetch. A failed service call still renders the page; the island offers a retry. */\nexport async function load${name}Data() {\n  const input = ${input};\n  const queryClient = createNetScriptQueryClient();\n  const queryOptions = ${query}.list.queryOptions(input);\n  const cachedAt = Date.now();\n  try {\n    const initialData = await queryClient.fetchQuery({\n      queryKey: queryOptions.queryKey,\n      queryFn: queryOptions.queryFn,\n    });\n    return { input, initialData, cachedAt, prefetchFailed: false };\n  } catch (error) {\n    console.error('Unable to prefetch records; the page renders with a retry.', error);\n    return { input, initialData: undefined, cachedAt, prefetchFailed: true };\n  }\n}\n`;
}

/**
 * A component name that shadows nothing else the module declares or imports (`ui:add island alert
 * --query` must not declare `Alert` over its UI import). File names keep the public name.
 */
function distinctName(candidate: string, reserved: readonly string[]): string {
  let name = candidate;
  while (reserved.includes(name)) name = `${name}View`;
  return name;
}

function dataIslandTemplate(binding: ClientBinding, path: string, name: string): string {
  const query = binding.queries;
  const loader = `load${name}Data`;
  const reserved = [
    ...QUERY_MODULE_IDENTIFIERS,
    'InferDefinePageLayerLoaderProps',
    'Props',
    'useState',
    query,
  ];
  const data = distinctName(`${name}Data`, [...reserved, loader]);
  const island = distinctName(`${name}Island`, [...reserved, loader, data]);
  const { uiImport, body } = queryResultModuleParts(binding.amountUnit);
  return `import type { VNode } from 'preact';\nimport type { InferDefinePageLayerLoaderProps } from '@netscript/fresh/builders';\nimport { useState } from 'preact/hooks';\nimport { QueryIsland, useIslandQuery } from '@netscript/fresh/query';\n${uiImport}\nimport { ${query} } from '${
    specifier(path, binding.path)
  }';\nimport { ${loader} } from '../(_shared)/query-loaders.ts';\n\n${
    propsType(loader)
  }\n\nfunction ${data}(props: Props) {\n  const query = useIslandQuery({\n    ...${query}.list.queryOptions(props.input),\n    queryKey: ${query}.list.clientKey(props.input),\n    initialData: props.initialData,\n    initialDataUpdatedAt: props.cachedAt,\n    enabled: !props.prefetchFailed,\n  });\n${
    queryResultReturn({ amountUnit: binding.amountUnit, prefetch: true })
  }\n}\n${body}\n${
    functionSignature(`export default function ${island}`, 'props: Props')
  }\n  return (\n    <QueryIsland>\n      <${data} {...props} />\n    </QueryIsland>\n  );\n}\n`;
}

function queryIslandTemplate(binding: ClientBinding, path: string, name: string): string {
  const query = binding.queries;
  const reserved = [...QUERY_MODULE_IDENTIFIERS, query, 'input'];
  const island = distinctName(name, reserved);
  const data = distinctName(`${name}Data`, [...reserved, island]);
  const { uiImport, body } = queryResultModuleParts(binding.amountUnit);
  return `import type { VNode } from 'preact';\nimport { QueryIsland, useIslandQuery } from '@netscript/fresh/query';\n${uiImport}\nimport { ${query} } from '${
    specifier(path, binding.path)
  }';\n\nconst input = ${binding.input};\n\nfunction ${data}() {\n  const query = useIslandQuery({\n    ...${query}.list.queryOptions(input),\n    queryKey: ${query}.list.clientKey(input),\n  });\n${
    queryResultReturn({ amountUnit: binding.amountUnit })
  }\n}\n${body}\nexport default function ${island}() {\n  return (\n    <QueryIsland>\n      <${data} />\n    </QueryIsland>\n  );\n}\n`;
}

function signalTemplate(name: string): string {
  const island = distinctName(name, ['Button', 'count', 'useSignal']);
  return `import { useSignal } from '@preact/signals';\nimport { Button } from '@app/components/ui/mod.ts';\n\nexport default function ${island}() {\n  const count = useSignal(0);\n  return <Button type='button' onClick={() => count.value++}>Count: {count.value}</Button>;\n}\n`;
}
