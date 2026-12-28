/**
 * @module kernel/adapters/database/adoption/drizzle/schema-code
 *
 * Builds the text of one generated `schema.ts`: the imports, the symbols, and the declarations that
 * columns need. The file imports only `drizzle-orm`, because Drizzle Kit loads it on its own.
 */

import { RUNTIME_DEFAULTS, type RuntimeDefault } from './runtime-defaults.ts';

const PG_CORE = [
  'bigint',
  'bigserial',
  'bit',
  'boolean',
  'bytea',
  'char',
  'customType',
  'date',
  'doublePrecision',
  'foreignKey',
  'index',
  'inet',
  'integer',
  'json',
  'jsonb',
  'numeric',
  'pgEnum',
  'pgTable',
  'primaryKey',
  'real',
  'serial',
  'smallint',
  'smallserial',
  'text',
  'time',
  'timestamp',
  'uniqueIndex',
  'uuid',
  'varchar',
] as const;

/** Function of `drizzle-orm/pg-core` that generated code calls. */
export type PgCoreName = typeof PG_CORE[number];

/** Names that a table or enum cannot take in the generated module. */
const TAKEN_NAMES = (
  'arguments async await break case catch class const continue crypto debugger default delete do ' +
  'else enum eval export extends false finally for function if implements import in instanceof ' +
  'interface let new null package private protected public return static super switch this throw ' +
  'true try typeof undefined var void while with yield ' +
  'defineRelations many one relations sql'
).split(' ');

/** Write a value as a TypeScript literal. */
export function literal(value: unknown): string {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

/** Write text as an SQL literal. */
export function sqlLiteral(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

/** Write a name as a quoted SQL identifier. */
export function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Lower the first letter, as in `OrderLine` to `orderLine`. */
export function toCamel(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** Shared parts of one generated `schema.ts`. */
export class SchemaCode {
  readonly #symbols = new Set<string>([
    ...PG_CORE,
    ...TAKEN_NAMES,
    ...Object.values(RUNTIME_DEFAULTS).map((entry) => entry.symbol),
    'randomText',
  ]);
  readonly #pgImports = new Set<string>();
  readonly #ormImports = new Set<string>();
  readonly #declarations = new Map<string, { readonly symbol: string; readonly code: string }>();
  readonly #runtimeDefaults = new Set<RuntimeDefault>();

  /** Reserve a symbol of the generated module. A taken name gets the suffix. */
  symbol(preferred: string, suffix: string): string {
    const base = preferred.replace(/[^\p{L}\p{N}_$]+/gu, '_').replace(/^(?=\p{N})/u, '_');
    let symbol = base;
    for (let count = 1; this.#symbols.has(symbol); count++) {
      symbol = `${base}${suffix}${count === 1 ? '' : count}`;
    }
    this.#symbols.add(symbol);
    return symbol;
  }

  /** Import a function of `drizzle-orm/pg-core`. */
  pg(name: PgCoreName): string {
    this.#pgImports.add(name);
    return name;
  }

  /** Import a type of `drizzle-orm/pg-core`. */
  pgType(name: 'PgTableExtraConfigValue'): string {
    this.#pgImports.add(`type ${name}`);
    return name;
  }

  /** Import a function of `drizzle-orm`. */
  orm(name: 'defineRelations' | 'sql'): string {
    this.#ormImports.add(name);
    return name;
  }

  /** Write an SQL expression as a tagged template. */
  sql(text: string): string {
    return `${this.orm('sql')}\`${text.replace(/[\\`]|\$\{/g, '\\$&')}\``;
  }

  /** Declare a column type that Drizzle does not have. */
  customType(sqlType: string, data: 'number' | 'string'): string {
    return this.declare(
      sqlType,
      sqlType.replace(/[^a-z0-9]+(.)?/gi, (_, next?: string) => next?.toUpperCase() ?? ''),
      (symbol) =>
        `const ${symbol} = ${this.pg('customType')}<{ data: ${data} }>({ dataType: () => ${
          literal(sqlType)
        } });`,
    );
  }

  /** Add one declaration per key and return its symbol. */
  declare(key: string, preferred: string, write: (symbol: string) => string): string {
    const existing = this.#declarations.get(key);
    if (existing) return existing.symbol;
    const symbol = this.symbol(preferred, 'Type');
    this.#declarations.set(key, { symbol, code: write(symbol) });
    return symbol;
  }

  /** Use a function that makes an ID in the application, as Prisma Client did. */
  runtimeDefault(name: RuntimeDefault): string {
    this.#runtimeDefaults.add(name);
    return RUNTIME_DEFAULTS[name].symbol;
  }

  /** Write the imports, the ID functions and the declarations that the body needs. */
  header(): readonly string[] {
    const imports = (names: ReadonlySet<string>, module: string): readonly string[] =>
      names.size === 0 ? [] : [`import { ${[...names].sort().join(', ')} } from '${module}';`];
    const functions = new Set(
      [...this.#runtimeDefaults].flatMap((name) => RUNTIME_DEFAULTS[name].code),
    );
    return [
      ...imports(this.#ormImports, 'drizzle-orm'),
      ...imports(this.#pgImports, 'drizzle-orm/pg-core'),
      '',
      ...[...functions].flatMap((code) => [code, '']),
      ...[...this.#declarations.values()].map(({ code }) => code),
      ...(this.#declarations.size === 0 ? [] : ['']),
    ];
  }
}
