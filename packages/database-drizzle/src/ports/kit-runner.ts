/** Staged, relative file names mapped to UTF-8 text. */
export type StagedFiles = Readonly<Record<string, string>>;

/** Explicit PostgreSQL rename or creation. The first tuple element is the namespace. */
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
 * PostgreSQL Kit operation. The caller verifies ownership and supplies trusted
 * executable schema source. Live operations require a separate affirmative choice.
 * Kit RC.6 rejects arrays on push. Resolve renames during generation.
 */
export type KitRequest =
  & { readonly space: string }
  & (
    | { readonly operation: 'check' | 'up'; readonly migrations: StagedFiles }
    | { readonly operation: 'exportSql'; readonly schema: string }
    | {
      readonly operation: 'generate';
      readonly schema: string;
      readonly migrations: StagedFiles;
      readonly name: string;
      readonly fixConflicts?: boolean;
      readonly hints?: readonly KitDecision[];
    }
    | { readonly operation: 'pull'; readonly live: true; readonly url: string }
    | {
      readonly operation: 'push';
      readonly live: true;
      readonly url: string;
      readonly schema: string;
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

type Pg = { dialect: 'postgresql' };
type Output = Pg & { out: string };
type Schema = Pg & { schema: string };
type Live = Pg & { url: string; schemaFilter: string };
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
