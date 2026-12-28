/**
 * @module kernel/adapters/database/adoption/prisma/resolved-schema
 *
 * A Prisma schema with every database name, type, default and constraint worked out.
 */

import type { PrismaModelBlock } from './schema-parser.ts';
import type { SchemaCode } from '../drizzle/schema-code.ts';

/** Column of one table. */
export interface ResolvedColumn {
  /** Property in the generated table, which is the Prisma field name. */
  readonly property: string;
  readonly name: string;
  /** Type as PostgreSQL reports it. */
  readonly sqlType: string;
  /** Drizzle column with this physical name, without nullability and default. */
  readonly build: (name: string, code: SchemaCode) => string;
  /** The same for a column that points to this one, so never with a sequence. */
  readonly buildReference: (name: string, code: SchemaCode) => string;
  readonly notNull: boolean;
  /** Code for the default and for the update value. */
  readonly suffix: string;
  readonly zod: string;
}

/** Primary key of a table. */
export interface ResolvedKey {
  readonly name: string;
  readonly columns: readonly ResolvedColumn[];
}

/** Index of a table. */
export interface ResolvedIndex {
  readonly name: string;
  readonly unique: boolean;
  readonly method?: string;
  readonly parts: readonly {
    readonly column: ResolvedColumn;
    readonly descending: boolean;
    readonly operatorClass?: string;
  }[];
  /** SQL condition of a partial index. */
  readonly where?: string;
}

/** Action of a foreign key, in the spelling of Drizzle. */
export type ReferentialAction = 'cascade' | 'no action' | 'restrict' | 'set default' | 'set null';

/** Foreign key of a table. */
export interface ResolvedForeignKey {
  readonly name: string;
  readonly columns: readonly ResolvedColumn[];
  readonly target: ResolvedTable;
  readonly targetColumns: readonly ResolvedColumn[];
  readonly onDelete: ReferentialAction;
  readonly onUpdate: ReferentialAction;
}

/** Relation for relational queries. */
export interface ResolvedRelation {
  readonly property: string;
  readonly many: boolean;
  readonly optional: boolean;
  readonly target: ResolvedTable;
  readonly from: readonly ResolvedColumn[];
  readonly to: readonly ResolvedColumn[];
  /** Join table of an implicit many-to-many relation. */
  readonly through?: {
    readonly table: ResolvedTable;
    readonly from: ResolvedColumn;
    readonly to: ResolvedColumn;
  };
}

/** One table. The lists fill up while the resolvers run. */
export interface ResolvedTable {
  /** Prisma block. Absent for the join table of an implicit relation. */
  readonly block?: PrismaModelBlock;
  readonly name: string;
  /** Exported constant in the generated `schema.ts`. */
  readonly symbol: string;
  readonly columns: ResolvedColumn[];
  key?: ResolvedKey;
  readonly indexes: ResolvedIndex[];
  readonly foreignKeys: ResolvedForeignKey[];
  readonly relations: ResolvedRelation[];
}

/** One enum. */
export interface ResolvedEnum {
  readonly model: string;
  readonly name: string;
  readonly symbol: string;
  /** Database label by Prisma value. */
  readonly labels: ReadonlyMap<string, string>;
}

/** The application schema, which becomes the adopted `public` space. */
export interface ResolvedSchema {
  readonly code: SchemaCode;
  readonly enums: readonly ResolvedEnum[];
  readonly tables: readonly ResolvedTable[];
  /** PostgreSQL extensions that the schema needs. */
  readonly extensions: readonly string[];
}

const MAX_IDENTIFIER_BYTES = 63;

/** Cut text to a number of UTF-8 bytes without splitting a character. */
function cutBytes(text: string, limit: number): string {
  const encoder = new TextEncoder();
  let result = '';
  let size = 0;
  for (const char of text) {
    size += encoder.encode(char).length;
    if (size > limit) break;
    result += char;
  }
  return result;
}

/** Name that Prisma Migrate gives to a key, an index or a foreign key. */
export function constraintName(
  table: string,
  columns: readonly string[],
  kind: 'fkey' | 'idx' | 'key' | 'pkey',
): string {
  const suffix = `_${kind}`;
  return cutBytes([table, ...columns].join('_'), MAX_IDENTIFIER_BYTES - suffix.length) + suffix;
}
