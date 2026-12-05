import type { ClientBinding } from '../../resource-slice/selection/client-selector.ts';
import {
  camelCase,
  specifier,
  uiPagePaths,
  type UiPageTemplateContext,
  type UiPageTemplateFiles,
} from './page-templates.ts';

/**
 * Frozen `ui:add page` output of released CLIs. `ui:remove page` proves a page is unedited by
 * matching every generator-owned file against one generation: the current templates or one of
 * these. Never edit a generation. When a page, loader or island template changes, freeze the
 * released output here as a new entry so pages made by that release stay removable.
 */
export interface UiPageGeneration {
  /** The CLI releases that wrote this output. */
  readonly id: string;
  /** Render that release's files for the page described by `context`. */
  readonly render: (context: UiPageTemplateContext) => UiPageTemplateFiles;
}

/** Released generations, newest first. */
export const LEGACY_UI_PAGE_GENERATIONS: readonly UiPageGeneration[] = [
  { id: 'v0.0.9-v0.0.10', render: renderV009 },
  { id: 'v0.0.7-v0.0.8', render: renderV007 },
];

function renderV009(context: UiPageTemplateContext): UiPageTemplateFiles {
  const { name, title, routeId, binding } = context;
  const page = pageV009(name, title, routeId, Boolean(binding));
  if (!binding) return { page };
  const paths = uiPagePaths(context);
  return {
    page,
    loader: loaderV007(binding, paths.loader, name),
    island: islandV009(binding, paths.island, name),
  };
}

function renderV007(context: UiPageTemplateContext): UiPageTemplateFiles {
  const { name, routeId, binding } = context;
  const page = pageV007(name, routeId, Boolean(binding));
  if (!binding) return { page };
  const paths = uiPagePaths(context);
  return {
    page,
    loader: loaderV007(binding, paths.loader, name),
    island: islandV007(binding, paths.island, name),
  };
}

function pageV009(name: string, title: string, routeId: string, dataBound: boolean): string {
  const camel = camelCase(name);
  const imports = dataBound
    ? `import ${name}Island from './(_islands)/${name}Island.tsx';\nimport { load${name}Data } from './(_shared)/query-loaders.ts';\n`
    : '';
  const content = dataBound
    ? ''
    : `\nfunction ${name}Content() {\n  return <p>Start building this page here.</p>;\n}\n`;
  const args = [
    `'${camel}'`,
    dataBound ? `${name}Island` : `${name}Content`,
    dataBound ? `{ loader: load${name}Data }` : '() => ({})',
  ];
  const line = `  .withLayer(${args.join(', ')})`;
  const layer = line.length <= 100
    ? line
    : `  .withLayer(\n${args.map((arg) => `    ${arg},\n`).join('')}  )`;
  const meta = `  .withMeta(() => ({ title: '${title}' }))`;
  const metaCall = meta.length <= 100
    ? meta
    : `  .withMeta(() => ({\n    title: '${title}',\n  }))`;
  return `import { PageHeader } from '@app/components/ui/mod.ts';\nimport { appRoutes } from '@app/router.ts';\nimport { definePage } from '@app/utils.ts';\n${imports}${content}\nexport const ${camel}Page = definePage()\n  .withRoute(appRoutes['${routeId}'])\n${metaCall}\n${layer}\n  .withLayout((slots) => (\n    <main class='ns-shell ns-section ns-stack ns-stack--lg'>\n      <PageHeader>\n        <PageHeader.Main>\n          <PageHeader.Intro>\n            <h1>${title}</h1>\n          </PageHeader.Intro>\n        </PageHeader.Main>\n      </PageHeader>\n      {slots.${camel}()}\n    </main>\n  ))\n  .build();\n\nexport const { default: page } = ${camel}Page;\nexport { page as default };\n`;
}

function pageV007(name: string, routeId: string, dataBound: boolean): string {
  const camel = camelCase(name);
  const imports = dataBound
    ? `import ${name}Island from './(_islands)/${name}Island.tsx';\nimport { load${name}Data } from './(_shared)/query-loaders.ts';\n`
    : '';
  const layer = dataBound
    ? `.withLayer('${camel}', ${name}Island, { loader: load${name}Data })`
    : `.withLayer('${camel}', () => <main><h1>${name}</h1></main>, () => ({}))`;
  return `import { appRoutes } from '@app/router.ts';\nimport { definePage } from '@app/utils.ts';\n${imports}\nexport const ${camel}Page = definePage()\n  .withRoute(appRoutes['${routeId}'])\n  .withMeta(() => ({ title: '${name}' }))\n  ${layer}\n  .withLayout((slots) => slots.${camel}())\n  .build();\n\nexport const { default: page } = ${camel}Page;\nexport { page as default };\n`;
}

/** The loader template was unchanged from v0.0.7 to v0.0.10. */
function loaderV007(binding: ClientBinding, path: string, name: string): string {
  const query = binding.queries;
  const input = `${camelCase(name)}ListInput`;
  return `import { createNetScriptQueryClient } from '@netscript/sdk/query-client';\nimport { ${query} } from '${
    specifier(path, binding.path)
  }';\n\nexport const ${input} = ${binding.input};\n\nexport async function load${name}Data() {\n  const input = ${input};\n  const queryClient = createNetScriptQueryClient();\n  const queryOptions = ${query}.list.queryOptions(input);\n  const cachedAt = Date.now();\n  const initialData = await queryClient.fetchQuery({\n    queryKey: queryOptions.queryKey,\n    queryFn: queryOptions.queryFn,\n  });\n  return { input, initialData, cachedAt };\n}\n`;
}

function islandV009(binding: ClientBinding, path: string, name: string): string {
  const query = binding.queries;
  return `import type { VNode } from 'preact';\nimport type { InferDefinePageLayerLoaderProps } from '@netscript/fresh/builders';\nimport { QueryIsland, useIslandQuery } from '@netscript/fresh/query';\nimport { ${query} } from '${
    specifier(path, binding.path)
  }';\nimport { load${name}Data } from '../(_shared)/query-loaders.ts';\n\ntype Props = NonNullable<InferDefinePageLayerLoaderProps<typeof load${name}Data>>;\n\nfunction ${name}Data(props: Props) {\n  const query = useIslandQuery({\n    ...${query}.list.queryOptions(props.input),\n    queryKey: ${query}.list.clientKey(props.input),\n    initialData: props.initialData,\n    initialDataUpdatedAt: props.cachedAt,\n  });\n${RESULT_RETURN_V009}\n}\n${RESULT_TEMPLATE_V009}\nexport default function ${name}Island(props: Props) {\n  return (\n    <QueryIsland>\n      <${name}Data {...props} />\n    </QueryIsland>\n  );\n}\n`;
}

function islandV007(binding: ClientBinding, path: string, name: string): string {
  const query = binding.queries;
  return `import type { InferDefinePageLayerLoaderProps } from '@netscript/fresh/builders';\nimport { QueryIsland, useIslandQuery } from '@netscript/fresh/query';\nimport { ${query} } from '${
    specifier(path, binding.path)
  }';\nimport { load${name}Data } from '../(_shared)/query-loaders.ts';\n\ntype Props = NonNullable<InferDefinePageLayerLoaderProps<typeof load${name}Data>>;\n\nfunction ${name}Data(props: Props) {\n  const query = useIslandQuery({\n    ...${query}.list.queryOptions(props.input),\n    queryKey: ${query}.list.clientKey(props.input),\n    initialData: props.initialData,\n    initialDataUpdatedAt: props.cachedAt,\n  });\n  return <pre>{JSON.stringify(query.data, null, 2)}</pre>;\n}\n\nexport default function ${name}Island(props: Props) {\n  return (\n    <QueryIsland>\n      <${name}Data {...props} />\n    </QueryIsland>\n  );\n}\n`;
}

const RESULT_RETURN_V009 = `  if (query.isLoading) return <p role='status'>Loading records…</p>;
  if (query.isError) return <p role='alert'>Unable to load records. Please try again.</p>;
  return (
    <div data-query-result>
      <QueryResult value={query.data} />
    </div>
  );`;

/** The v0.0.9–v0.0.10 query result renderer, byte for byte. */
/** The query result view every generator shipped in v0.0.9 through v0.0.10. */
export const RESULT_TEMPLATE_V009: string = `
function fieldLabel(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
}
function isFieldRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    !(value instanceof Date);
}
/** Amount units are explicit; unknown service contracts retain their raw numeric value. */
type AmountUnit = 'minor' | 'major';
function RichRecordValue(
  { row, field, amountUnit }: {
    row: Record<string, unknown>;
    field: string;
    amountUnit?: AmountUnit;
  },
): VNode {
  if (field === 'amount' && typeof row.amount === 'number' && typeof row.currency === 'string') {
    if (amountUnit && /^[A-Z]{3}$/.test(row.currency)) {
      try {
        const format = new Intl.NumberFormat(undefined, {
          style: 'currency',
          currency: row.currency,
        });
        const divisor = amountUnit === 'minor'
          ? 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)
          : 1;
        return <span class='workspace-money'>{format.format(row.amount / divisor)}</span>;
      } catch { /* Unsupported currencies retain the actual value and unit below. */ }
    }
    return <span class='workspace-money'>{String(row.amount)} {row.currency}</span>;
  }
  if (field === 'ownerName') {
    return (
      <div class='workspace-owner'>
        <span class='workspace-avatar' aria-hidden='true'>
          {String(row.ownerName).split(/\\s+/).slice(0, 2).map((part) => part[0]).join('')}
        </span>
        <span>
          {String(row.ownerName)}
          <small class='workspace-record-description'>{String(row.ownerEmail ?? '')}</small>
        </span>
      </div>
    );
  }
  if (field === 'reference') {
    return (
      <span class='workspace-record-link'>
        {String(row.reference)}
        <small class='workspace-record-description'>{String(row.name ?? '')}</small>
      </span>
    );
  }
  return <QueryResult value={row[field]} amountUnit={amountUnit} />;
}
/** Tables preserve the actual payload fields; dates are values rather than empty objects. */
function QueryResult({ value, amountUnit }: { value: unknown; amountUnit?: AmountUnit }): VNode {
  if (value === null || value === undefined) return <span class='text-ns-muted-fg'>—</span>;
  if (value instanceof Date || (typeof value === 'string' && /^\\d{4}-\\d{2}-\\d{2}T/.test(value))) {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime())
      ? (
        <time dateTime={date.toISOString()}>
          {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
            date,
          )}
        </time>
      )
      : <span>—</span>;
  }
  if (Array.isArray(value)) {
    if (!value.length) {
      return (
        <div class='workspace-empty' role='status'>
          <h3>No records yet</h3>
          <p>New records will appear here when your service returns them.</p>
        </div>
      );
    }
    if (value.every(isFieldRecord)) {
      const rich = value.every((row) =>
        typeof row.reference === 'string' && typeof row.ownerName === 'string' &&
        typeof row.currency === 'string' && typeof row.amount === 'number' &&
        (row.name === undefined || typeof row.name === 'string') &&
        (row.ownerEmail === undefined || typeof row.ownerEmail === 'string')
      );
      const mappedFields = new Set([
        'reference',
        'name',
        'ownerName',
        'ownerEmail',
        'status',
        'amount',
        'currency',
        'createdAt',
      ]);
      const extraFields = rich
        ? [...new Set(value.flatMap((row) => Object.keys(row)))].filter((field) =>
          !mappedFields.has(field)
        )
        : [];
      const fields = rich
        ? ['reference', 'ownerName', 'status', 'amount', 'createdAt']
        : [...new Set(value.flatMap((row) => Object.keys(row)))];
      return (
        <div class='workspace-query-scroll' role='region' aria-label='Service results' tabIndex={0}>
          <table class='workspace-query-table' data-rich={rich ? 'true' : undefined}>
            <thead>
              <tr>
                {fields.map((field) => (
                  <th key={field} scope='col'>
                    {field === 'ownerName' ? 'Owner' : fieldLabel(field)}
                  </th>
                ))}
                {extraFields.length > 0 && <th scope='col'>Details</th>}
              </tr>
            </thead>
            <tbody>
              {value.map((row, index) => (
                <tr key={typeof row.id === 'string' || typeof row.id === 'number' ? row.id : index}>
                  {fields.map((field) => (
                    <td
                      key={field}
                      data-field={field}
                      data-label={field === 'ownerName' ? 'Owner' : fieldLabel(field)}
                    >
                      {rich && field !== 'status'
                        ? <RichRecordValue row={row} field={field} amountUnit={amountUnit} />
                        : field === 'status' && typeof row[field] === 'string'
                        ? (
                          <span
                            class='ns-badge'
                            data-emphasis='subtle'
                            data-scope='badge'
                            data-part='root'
                            data-variant={row[field] === 'paid' || row[field] === 'completed'
                              ? 'success'
                              : row[field] === 'failed'
                              ? 'destructive'
                              : row[field] === 'awaiting_payment'
                              ? 'warning'
                              : row[field] === 'shipped'
                              ? 'info'
                              : 'muted'}
                          >
                            <span
                              class='ns-badge__dot'
                              data-part='dot'
                              data-scope='badge'
                              aria-hidden='true'
                            />
                            <span data-part='label' data-scope='badge'>
                              {fieldLabel(row[field]).replace(
                                /^./,
                                (letter) => letter.toUpperCase(),
                              )}
                            </span>
                          </span>
                        )
                        : <QueryResult value={row[field]} amountUnit={amountUnit} />}
                    </td>
                  ))}
                  {extraFields.length > 0 && (
                    <td data-field='details' data-label='Details'>
                      <details>
                        <summary>More fields</summary>
                        <QueryResult
                          value={Object.fromEntries(
                            extraFields.filter((field) => Object.hasOwn(row, field)).map((
                              field,
                            ) => [field, row[field]]),
                          )}
                          amountUnit={amountUnit}
                        />
                      </details>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    return (
      <ul class='ns-stack ns-stack--sm'>
        {value.map((item, index) => (
          <li key={index}>
            <QueryResult value={item} amountUnit={amountUnit} />
          </li>
        ))}
      </ul>
    );
  }
  if (isFieldRecord(value)) {
    const pagination = typeof value.page === 'number' && typeof value.total === 'number' &&
      typeof value.totalPages === 'number';
    const fields = Object.entries(value).filter(([key]) =>
      !pagination ||
      !['page', 'total', 'totalPages'].includes(key) &&
        !(key === 'limit' && typeof value.limit === 'number') &&
        !(['hasNext', 'hasPrev'].includes(key) && typeof value[key] === 'boolean')
    );
    if (!fields.length && !pagination) return <p role='status'>No fields returned.</p>;
    return (
      <div class='workspace-query-fields'>
        {pagination && (
          <div class='workspace-query-pagination' role='status'>
            <span>
              Page {String(value.page)} of {Math.max(1, Number(value.totalPages))} ·{' '}
              {String(value.total)} {value.total === 1 ? 'record' : 'records'}
              {typeof value.limit === 'number' && <>· {value.limit} per page</>}
            </span>
            <span>
              {value.hasNext === true
                ? 'More records available →'
                : value.hasNext === false
                ? 'End of results'
                : ''}
              {value.hasPrev === true && ' · Earlier records available'}
            </span>
          </div>
        )}
        {fields.map(([label, field]) =>
          Array.isArray(field)
            ? (
              <section key={label}>
                {label !== 'data' && label !== 'items' && (
                  <h3 class='workspace-query-label'>{fieldLabel(label)}</h3>
                )}
                <QueryResult value={field} amountUnit={amountUnit} />
              </section>
            )
            : label === 'pagination' && isFieldRecord(field) && typeof field.page === 'number' &&
                typeof field.total === 'number' && typeof field.totalPages === 'number'
            ? <QueryResult key={label} value={field} amountUnit={amountUnit} />
            : (
              <dl key={label} class='workspace-query-field'>
                <dt>{fieldLabel(label)}</dt>
                <dd>
                  <QueryResult value={field} amountUnit={amountUnit} />
                </dd>
              </dl>
            )
        )}
      </div>
    );
  }
  return <span>{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)}</span>;
}
`;
