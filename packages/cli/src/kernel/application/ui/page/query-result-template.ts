/** Where every generated query surface imports its app-owned Fresh UI primitives from. */
const UI_BARREL = '@app/components/ui/mod.ts';
/** Line width of the generated workspace's `deno fmt` config. */
export const GENERATED_LINE_WIDTH = 100;

/** Primitives `QUERY_RESULT_TEMPLATE` renders with. */
export const QUERY_RESULT_COMPONENTS: readonly string[] = [
  'Badge',
  'EmptyState',
  'ResponsiveTable',
  'type ResponsiveTableColumn',
];
/** Primitives `QUERY_STATE_TEMPLATE` renders with. */
export const QUERY_STATE_COMPONENTS: readonly string[] = ['Alert', 'Button', 'Skeleton'];

/**
 * One import of the app's UI barrel, sorted by name and laid out the way the generated workspace's
 * `deno fmt` lays it out.
 */
export function uiBarrelImport(names: readonly string[]): string {
  const sorted = [...new Set(names)].sort((left, right) => {
    const a = left.replace(/^type /, '').toLowerCase();
    const b = right.replace(/^type /, '').toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const line = `import { ${sorted.join(', ')} } from '${UI_BARREL}';`;
  if (line.length <= GENERATED_LINE_WIDTH) return line;
  return `import {\n${sorted.map((name) => `  ${name},\n`).join('')}} from '${UI_BARREL}';`;
}

const STANDARD_TABLE = `/** Render each field the service returned, in contract order. */
function RecordTable({ rows }: { rows: readonly Record<string, unknown>[] }): VNode {
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const columns: ResponsiveTableColumn<Record<string, unknown>>[] = fields.map((field, index) => ({
    key: field,
    label: fieldLabel(field),
    priority: index === 0 ? 'primary' : 'secondary',
    cell: (row) =>
      field === 'status' && typeof row.status === 'string'
        ? <StatusBadge status={row.status} />
        : <QueryResult value={row[field]} />,
  }));
  return (
    <ResponsiveTable
      columns={columns}
      rows={rows}
      getRowKey={(row, index) =>
        typeof row.id === 'string' || typeof row.id === 'number' ? row.id : index}
    />
  );
}
`;

const UNIT_TABLE =
  `/** Amount units are explicit; unknown service contracts retain their raw numeric value. */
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
/** Record lists render as a ResponsiveTable: columns on wide screens, labelled cards on phones. */
function RecordTable(
  { rows, amountUnit }: { rows: readonly Record<string, unknown>[]; amountUnit?: AmountUnit },
): VNode {
  const rich = rows.every((row) =>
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
  const allFields = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const extraFields = rich ? allFields.filter((field) => !mappedFields.has(field)) : [];
  const fields = rich ? ['reference', 'ownerName', 'status', 'amount', 'createdAt'] : allFields;
  const columns: ResponsiveTableColumn<Record<string, unknown>>[] = fields.map((field, index) => ({
    key: field,
    label: field === 'ownerName' ? 'Owner' : fieldLabel(field),
    priority: index === 0 ? 'primary' : 'secondary',
    align: rich && field === 'amount' ? 'end' : 'start',
    cell: (row) =>
      field === 'status' && typeof row.status === 'string'
        ? <StatusBadge status={row.status} />
        : rich
        ? <RichRecordValue row={row} field={field} amountUnit={amountUnit} />
        : <QueryResult value={row[field]} amountUnit={amountUnit} />,
  }));
  if (extraFields.length > 0) {
    columns.push({
      key: 'details',
      label: 'Details',
      priority: 'tertiary',
      cell: (row) => (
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
      ),
    });
  }
  return (
    <ResponsiveTable
      columns={columns}
      rows={rows}
      getRowKey={(row, index) =>
        typeof row.id === 'string' || typeof row.id === 'number' ? row.id : index}
    />
  );
}
`;

/**
 * Emit unit conversion only for a contract that declares its numeric unit.
 * All other tables use the keys returned by the service.
 */
export function queryResultTemplate(unit?: QueryAmountUnit): string {
  const props = unit
    ? '{ value, amountUnit }: { value: unknown; amountUnit?: AmountUnit }'
    : '{ value }: { value: unknown }';
  const unitProp = unit ? ' amountUnit={amountUnit}' : '';
  return `
function fieldLabel(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
}
function isFieldRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    !(value instanceof Date);
}
/** Status strings read as badges; failures stay destructive and cancellations stay neutral. */
function StatusBadge({ status }: { status: string }): VNode {
  const variant = status === 'active' || status === 'completed'
    ? 'success'
    : status === 'failed'
    ? 'destructive'
    : status === 'running'
    ? 'info'
    : 'muted';
  return (
    <Badge variant={variant}>
      {fieldLabel(status).replace(/^./, (letter) => letter.toUpperCase())}
    </Badge>
  );
}
${
    unit
      ? UNIT_TABLE
      : STANDARD_TABLE
  }/** Tables preserve the actual payload fields; dates are values rather than empty objects. */
function QueryResult(${props}): VNode {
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
        <EmptyState heading='No records yet' role='status'>
          New records will appear here when your service returns them.
        </EmptyState>
      );
    }
    if (value.every(isFieldRecord)) return <RecordTable rows={value}${unitProp} />;
    return (
      <ul class='ns-stack ns-stack--sm'>
        {value.map((item, index) => (
          <li key={index}>
            <QueryResult value={item}${unitProp} />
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
                <QueryResult value={field}${unitProp} />
              </section>
            )
            : label === 'pagination' && isFieldRecord(field) && typeof field.page === 'number' &&
                typeof field.total === 'number' && typeof field.totalPages === 'number'
            ? <QueryResult key={label} value={field}${unitProp} />
            : (
              <dl key={label} class='workspace-query-field'>
                <dt>{fieldLabel(label)}</dt>
                <dd>
                  <QueryResult value={field}${unitProp} />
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
}

/** Default view for a query with no unit metadata. */
export const QUERY_RESULT_TEMPLATE: string = queryResultTemplate();

/** Loading and failure states for a generated query surface, built from Fresh UI primitives. */
export const QUERY_STATE_TEMPLATE: string = `
/**
 * Loading: the skeleton is decorative, so the visually hidden label is what gets announced. Bones
 * take the border role for contrast, and phones get stacked cards like ResponsiveTable's.
 */
function QueryLoading({ label }: { label: string }): VNode {
  return (
    <div role='status' aria-busy='true' style='--ns-muted: var(--ns-border)'>
      <span class='sr-only'>{label}</span>
      <div class='max-[44rem]:hidden'>
        <Skeleton variant='table' rows={5} />
      </div>
      <div class='hidden max-[44rem]:block'>
        <Skeleton variant='stats' cards={3} style='--ns-grid-min: 100%' />
      </div>
    </div>
  );
}
/** Failure: a destructive alert whose action refetches the same query. */
function QueryFailure(
  { message, retrying, onRetry }: { message: string; retrying: boolean; onRetry: () => void },
): VNode {
  return (
    <Alert
      variant='destructive'
      title={message}
      description='Check that the service is running, then try again.'
      action={
        <Button type='button' variant='outline' size='sm' loading={retrying} onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}
`;

/** The query surface a generated module embeds: its UI barrel import plus state and result views. */
export function queryResultModuleParts(
  unit?: QueryAmountUnit,
): Readonly<{ uiImport: string; body: string }> {
  return {
    uiImport: uiBarrelImport([...QUERY_STATE_COMPONENTS, ...QUERY_RESULT_COMPONENTS]),
    body: `${QUERY_STATE_TEMPLATE}${queryResultTemplate(unit).slice(1)}`,
  };
}

/** Identifiers a generated query module declares or imports besides its own components. */
export const QUERY_MODULE_IDENTIFIERS: readonly string[] = [
  ...[...QUERY_STATE_COMPONENTS, ...QUERY_RESULT_COMPONENTS].map((name) =>
    name.replace(/^type /, '')
  ),
  'AmountUnit',
  'QueryFailure',
  'QueryIsland',
  'QueryLoading',
  'QueryResult',
  'RecordTable',
  'RichRecordValue',
  'StatusBadge',
  'VNode',
  'fieldLabel',
  'isFieldRecord',
  'useIslandQuery',
];

/** Amount unit a service contract declares for its records' `amount` field. */
export type QueryAmountUnit = 'minor' | 'major';

/** Shared successful result surface for page and resource-island generators. */
export const QUERY_RESULT_SUCCESS_RETURN: string = `  return (
    <div data-query-result>
      <QueryResult value={query.data} />
    </div>
  );`;

/**
 * The success return, passing the contract's declared amount unit to the formatter. `value` is the
 * expression holding the rows (`query.data` unless the island screens them first).
 */
export function querySuccessReturn(amountUnit?: QueryAmountUnit, value = 'query.data'): string {
  const props = amountUnit ? `value={${value}} amountUnit='${amountUnit}'` : `value={${value}}`;
  return QUERY_RESULT_SUCCESS_RETURN.replace('value={query.data}', props);
}

/** Retry state of a page island whose server prefetch failed. */
const PREFETCH_RETRY =
  `  // After a failed prefetch, show only rows that a retry on this page fetched: rows already in
  // the shared query cache can belong to another request.
  const [retry, setRetry] = useState<'idle' | 'pending' | 'settled'>('idle');
  const onRetry = () => {
    setRetry('pending');
    void query.refetch().finally(() => setRetry('settled'));
  };
  const data = props.prefetchFailed && retry !== 'settled' ? undefined : query.data;
  const pending = query.isFetching || retry === 'pending';
`;

/**
 * Query-state presentation. With `prefetch`, a failed server prefetch (`props.prefetchFailed`)
 * renders the failure at once, whatever the query cache holds. A retry shows the skeleton while it
 * is pending and then only the rows it fetched. Data already loaded stays visible unless a later
 * fetch fails.
 */
export function queryResultReturn(
  options: Readonly<{ amountUnit?: QueryAmountUnit; prefetch?: boolean }> = {},
): string {
  const prefetch = options.prefetch === true;
  const data = prefetch ? 'data' : 'query.data';
  const pending = prefetch ? 'pending' : 'query.isFetching';
  const settled = prefetch ? '(!query.isError && !props.prefetchFailed)' : '!query.isError';
  return `${prefetch ? PREFETCH_RETRY : ''}  const waiting = ${pending} || ${settled};
  if (${data} === undefined && waiting) return <QueryLoading label='Loading records…' />;
  if (query.isError || ${data} === undefined) {
    return (
      <QueryFailure
        message='Unable to load records.'
        retrying={${pending}}
        onRetry={${prefetch ? 'onRetry' : '() => query.refetch()'}}
      />
    );
  }
${querySuccessReturn(options.amountUnit, data)}`;
}
