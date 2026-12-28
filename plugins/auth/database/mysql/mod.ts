/**
 * @module @netscript/plugin-auth/database/mysql
 *
 * Compiled MySQL 8 Drizzle database space (`ns_auth`) for `@netscript/plugin-auth`.
 *
 * @example
 * ```ts
 * import { nsAuthSpace } from '@netscript/plugin-auth/database/mysql';
 *
 * console.log(nsAuthSpace.id, nsAuthSpace.dialect); // 'ns_auth', 'mysql'
 * ```
 */

import {
  AuthAccountSchema as emittedAuthAccountSchema,
  type AuthAccountSchemaValue,
  AuthSessionSchema as emittedAuthSessionSchema,
  type AuthSessionSchemaValue,
  AuthUserSchema as emittedAuthUserSchema,
  type AuthUserSchemaValue,
  AuthVerificationSchema as emittedAuthVerificationSchema,
  type AuthVerificationSchemaValue,
} from './dto.ts';
import { migrations as emittedMigrations } from './migrations.generated.ts';
import * as schemaTables from './schema.ts';
import {
  type AuthAccountRow as EmittedAuthAccountRow,
  type AuthSessionRow as EmittedAuthSessionRow,
  type AuthUserRow as EmittedAuthUserRow,
  type AuthVerificationRow as EmittedAuthVerificationRow,
  space as emittedSpace,
} from './space.generated.ts';

/** Ordered SQL migration entry bundled inside `ns_auth`. */
export interface AuthSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized MySQL migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled MySQL 8 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface AuthMysqlSpaceDescriptor {
  /** Logical space identifier (`'ns_auth'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mysql'`). */
  readonly dialect: 'mysql';
  /** Physical MySQL table prefix namespace (`'ns_auth__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_auth`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly AuthSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on MySQL). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Structural validator contract exposed by emitted auth wire DTO schemas. */
export interface AuthDtoValidator<T> {
  /** Parse and return a validated DTO, throwing on invalid input. */
  parse(input: unknown): T;
  /** Parse without throwing, returning a discriminated validation outcome. */
  safeParse(
    input: unknown,
  ): { readonly success: true; readonly data: T } | {
    readonly success: false;
    readonly error: unknown;
  };
}

/** Compiled MySQL 8 space descriptor for `ns_auth`. */
export const nsAuthSpace: AuthMysqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mysql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_auth` (`authUsers`, `authSessions`, `authAccounts`, `authVerifications`). */
export const nsAuthSchema: Readonly<Record<string, unknown>> = Object.freeze({ ...schemaTables });

/** Ordered, SHA-256-digested MySQL 8 migrations for `ns_auth`. */
export const nsAuthMigrations: readonly AuthSpaceMigration[] = emittedMigrations;

/** Pure Zod wire DTO validator for `ns_auth__auth_users`. */
export const AuthUserSchema: AuthDtoValidator<AuthUserDto> = emittedAuthUserSchema;

/** Pure Zod wire DTO validator for `ns_auth__auth_sessions`. */
export const AuthSessionSchema: AuthDtoValidator<AuthSessionDto> = emittedAuthSessionSchema;

/** Pure Zod wire DTO validator for `ns_auth__auth_accounts`. */
export const AuthAccountSchema: AuthDtoValidator<AuthAccountDto> = emittedAuthAccountSchema;

/** Pure Zod wire DTO validator for `ns_auth__auth_verifications`. */
export const AuthVerificationSchema: AuthDtoValidator<AuthVerificationDto> =
  emittedAuthVerificationSchema;

/** Validated wire DTO for `ns_auth__auth_users`. */
export type AuthUserDto = AuthUserSchemaValue;

/** Validated wire DTO for `ns_auth__auth_sessions`. */
export type AuthSessionDto = AuthSessionSchemaValue;

/** Validated wire DTO for `ns_auth__auth_accounts`. */
export type AuthAccountDto = AuthAccountSchemaValue;

/** Validated wire DTO for `ns_auth__auth_verifications`. */
export type AuthVerificationDto = AuthVerificationSchemaValue;

/** Server storage row type for `ns_auth__auth_users`. */
export type AuthUserRow = EmittedAuthUserRow;

/** Server storage row type for `ns_auth__auth_sessions`. */
export type AuthSessionRow = EmittedAuthSessionRow;

/** Server storage row type for `ns_auth__auth_accounts`. */
export type AuthAccountRow = EmittedAuthAccountRow;

/** Server storage row type for `ns_auth__auth_verifications`. */
export type AuthVerificationRow = EmittedAuthVerificationRow;
