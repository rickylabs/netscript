/** Staged, relative file names mapped to UTF-8 text. */
export type StagedFiles = Readonly<Record<string, string>>;

/**
 * Explicit rename or creation hint.
 * For schema-scoped dialects (`postgres`, `mssql`), element 0 is the space schema.
 * For prefixed dialects (`mysql`, `sqlite`, `turso`), element 0 is `'public'` and
 * element 1 carries the `<space>__` physical table/view prefix.
 */
export type KitDecision =
  | {
    readonly type: 'rename';
    readonly kind: 'table' | 'view' | 'enum' | 'sequence';
    readonly from: readonly [string, string];
    readonly to: readonly [string, string];
  }
  | {
    readonly type: 'create';
    readonly kind: 'table' | 'view' | 'enum' | 'sequence';
    readonly entity: readonly [string, string];
  }
  | {
    readonly type: 'rename';
    readonly kind:
      | 'column'
      | 'index'
      | 'policy'
      | 'unique'
      | 'check'
      | 'primary_key'
      | 'foreign key'
      | 'default';
    readonly from: readonly [string, string, string];
    readonly to: readonly [string, string, string];
  }
  | {
    readonly type: 'create';
    readonly kind:
      | 'column'
      | 'index'
      | 'policy'
      | 'unique'
      | 'check'
      | 'primary_key'
      | 'foreign key'
      | 'default';
    readonly entity: readonly [string, string, string];
  };

/**
 * Drizzle Kit operation scoped to one NetScript space.
 * The caller verifies ownership and supplies trusted executable schema source.
 * Live operations require a separate affirmative choice.
 * Kit RC.6 rejects arrays on push. Resolve renames during generation.
 */
export type KitRequest =
  & {
    readonly space: string;
    readonly dialect?: 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso';
  }
  & (
    | { readonly operation: 'check' | 'up'; readonly migrations: StagedFiles }
    | { readonly operation: 'exportSql'; readonly schema: string }
    | {
      readonly operation: 'generate';
      readonly schema: string;
      readonly migrations: StagedFiles;
      /** IDs of all entries that `recordMigrations` returned for these migrations. */
      readonly recorded?: readonly string[];
      readonly name: string;
      readonly fixConflicts?: boolean;
      readonly hints?: readonly KitDecision[];
    }
    | {
      readonly operation: 'pull';
      readonly live: true;
      readonly url: string;
      readonly authToken?: string;
    }
    | {
      readonly operation: 'push';
      readonly live: true;
      readonly url: string;
      readonly schema: string;
      readonly authToken?: string;
    }
  );

/**
 * Success contains proposed files or SQL, never the temporary directory.
 * Treat all output as untrusted data. Missing decisions require a separate review.
 */
export type KitResult =
  | {
    readonly status: 'ok' | 'no_changes';
    readonly files: StagedFiles;
    readonly statements: readonly string[];
  }
  | { readonly status: 'missing_hints'; readonly unresolved: number }
  | {
    readonly status: 'error';
    readonly code: 'invalid_request' | 'kit_failed' | 'staging_failed';
  };

type KitDialect = 'postgresql' | 'mysql' | 'mssql' | 'sqlite' | 'turso';
type DialectOption = { dialect: KitDialect };
type Output = DialectOption & { out: string };
type Schema = DialectOption & { schema: string };
type Live =
  & DialectOption
  & { url: string; authToken?: string }
  & ({ schemaFilter: string; tablesFilter?: never } | {
    tablesFilter: string;
    schemaFilter?: never;
  });
type Response = Promise<
  | { status: 'ok'; dialect?: string; statements?: readonly string[] }
  | { status: 'no_changes'; dialect?: string }
  | { status: 'missing_hints'; unresolved: readonly unknown[] }
  | { status: 'error' }
>;

/** Internal SDK boundary with no arbitrary config, paths or force flag. */
export interface KitRunner {
  check(options: Output): Response;
  up(options: Output): Response;
  exportSql(options: Schema): Response;
  generate(
    options: Schema & Output & { name: string; fixConflicts: boolean; hints: KitDecision[] },
  ): Response;
  pull(options: Live & Output): Response;
  push(options: Live & Schema): Response;
}
