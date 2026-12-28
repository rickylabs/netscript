/**
 * @module kernel/application/database/adopt-schema-plan
 *
 * What `netscript db adopt` knows about the application schema before it writes anything: the files
 * it read, the models it will convert, and every reason not to start.
 */

/** Application model that becomes a Drizzle table. */
export interface AdoptSchemaModel {
  /** `.prisma` file relative to the project root. */
  readonly file: string;
  readonly model: string;
  /** Physical table, with its schema when that is not `public`. */
  readonly table: string;
}

/** Model whose table belongs to a plugin. The plugin space replaces it. */
export interface AdoptPluginModel extends AdoptSchemaModel {
  readonly space: string;
}

/** Reason why the schema cannot be converted without a loss. */
export interface AdoptSchemaProblem {
  /** File relative to the project root. */
  readonly file: string;
  readonly line?: number;
  readonly model?: string;
  readonly field?: string;
  readonly message: string;
}

/** Difference between the schema of the workspace and the live database. */
export interface CatalogDifference {
  readonly space: string;
  /** Absent for an object that belongs to no table. */
  readonly table?: string;
  /** Part that differs, such as `column "total"`. Absent when only one side has the table. */
  readonly part?: string;
  /** Definition in the schema, or `table`. Absent when the schema does not have it. */
  readonly expected?: string;
  /** Definition in the database, or `table`. Absent when the database does not have it. */
  readonly actual?: string;
}

/** File that the command writes or removes, relative to the project root. */
export interface AdoptFileChange {
  readonly file: string;
  /** `keep` is a Prisma file that changed after an earlier run converted it. */
  readonly action: 'create' | 'replace' | 'remove' | 'keep';
}

/** Conversion plan of the application schema. */
export interface AdoptSchemaPlan {
  /** False when at least one problem or conflict stops the command. */
  readonly ok: boolean;
  /**
   * - `convert`: the Prisma files become the Drizzle space `public`.
   * - `converted`: the workspace has its spaces already and no Prisma files.
   * - `new`: the workspace has neither, and gets a starter space.
   */
  readonly status: 'convert' | 'converted' | 'new';
  /** Schema file or folder relative to the project root. */
  readonly location?: string;
  readonly files: readonly string[];
  readonly models: readonly AdoptSchemaModel[];
  readonly pluginModels: readonly AdoptPluginModel[];
  readonly problems: readonly AdoptSchemaProblem[];
  /** PostgreSQL extensions that an administrator installs in a new database. */
  readonly extensions: readonly string[];
  /**
   * - `matches`: the database has every table of the schema.
   * - `empty`: the database has none of the tables, so the first migration creates them.
   * - `differs`: the database lacks a part of the schema, which stops the command.
   */
  readonly database: 'matches' | 'empty' | 'differs';
  readonly conflicts: readonly CatalogDifference[];
  /** Definitions that the first migration takes from the database. */
  readonly fromDatabase: readonly CatalogDifference[];
  /** Tables, columns and other objects that only the database has. They stay as they are. */
  readonly onlyInDatabase: readonly CatalogDifference[];
  /** What the command does with the first migration. Absent without a space `public`. */
  readonly baseline?: AdoptBaseline;
  readonly changes: readonly AdoptFileChange[];
}

/** First migration of the space `public` in the journal of the database. */
export interface AdoptBaseline {
  readonly migration: string;
  /** Digest of the migration. */
  readonly digest: string;
  /**
   * - `recorded`: the database has the tables, so this run records the migration as applied.
   * - `present`: an earlier run recorded it.
   * - `pending`: the database does not have the tables, so `netscript db migrate` creates them.
   */
  readonly status: 'recorded' | 'present' | 'pending';
}

/** Workspace and database of one run. */
export interface AdoptWorkspaceRequest {
  readonly projectRoot: string;
  readonly target: string;
  readonly ownerUrl: string;
  /** Tables of the database that the plugin spaces take, or that are in them already. */
  readonly pluginTables: readonly string[];
}

/** Prepared change of a workspace. The adapter that made it adds the text of the files. */
export interface AdoptWorkspaceDraft {
  readonly plan: AdoptSchemaPlan;
}
