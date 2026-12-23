/**
 * @module templates/drizzle/generate-drizzle-service
 *
 * Tier 1 generators for Drizzle-backed service entrypoints and repositories.
 */

import { toCamelCase, toPascalCase } from '@std/text';
import type { DbEngine } from '../../domain/db-engine.ts';
import { deriveDrizzleTableSymbol } from './generate-drizzle-workspace.ts';

/** Options for generating Drizzle service files. */
export interface DrizzleServiceTemplateOptions {
  readonly serviceName: string;
  readonly entityName: string;
  readonly modelName: string;
  readonly servicePort: number;
  readonly dbEngine?: DbEngine;
  readonly authImports?: string;
  readonly authPolicy?: string;
}

/** Generate `services/<name>/src/main.ts` backed by `@database` (`DbHealthPort`). */
export function generateDrizzleServiceMain(options: DrizzleServiceTemplateOptions): string {
  const servicePascal = toPascalCase(options.serviceName);
  const serviceCamel = toCamelCase(options.serviceName);
  const authImportsLine = options.authImports ? `${options.authImports}\n` : '';
  const authPolicyLine = options.authPolicy ? `  ${options.authPolicy}\n` : '';

  return `/**
 * ${servicePascal} Service
 *
 * Type-safe ${options.serviceName} API with oRPC and Drizzle ORM.
 */

import { env } from 'node:process';
import { createServicePreset } from '@netscript/service';
${authImportsLine}import { db } from '@database';
import { createRecordActivityPublisher } from './adapters/record-activity.ts';
import { createRouter } from './router.ts';
import { createDrizzle${servicePascal}Repository } from './adapters/drizzle-${options.entityName}-repository.ts';

const router = createRouter(
  createDrizzle${servicePascal}Repository(db),
  createRecordActivityPublisher(),
);

export const routerName = '${serviceCamel}';
export const serviceBuilder = createServicePreset(router, {
${authPolicyLine}  name: '${options.serviceName}',
  version: '1.0.0',
  port: parseInt(env.PORT || '${options.servicePort}'),
  db,
  openapi: {
    title: '${servicePascal} API',
    description: '${options.serviceName} service',
  },
  debug: true,
  // Reject request bodies over 1 MiB with a typed 413. Raise it for upload-heavy services.
  bodyLimit: { maxBytes: 1024 * 1024 },
});

// A unified host owns startup. Only the dedicated entrypoint opens a listener.
if (import.meta.main) await serviceBuilder.serve();
`;
}

/** Generate `services/<name>/src/adapters/drizzle-<entity>-repository.ts`. */
export function generateDrizzleServiceRepository(options: DrizzleServiceTemplateOptions): string {
  const servicePascal = toPascalCase(options.serviceName);
  const modelName = options.modelName || servicePascal;
  const tableSymbol = deriveDrizzleTableSymbol(modelName);
  const engine = options.dbEngine ?? 'postgres';

  if (engine === 'mysql') {
    return `/** Drizzle MySQL implementation of the ${modelName} repository port. */
import { and, asc, count, desc, eq, like, sql, type SQL } from 'drizzle-orm';
import { ${servicePascal}${modelName}SchemaV1 as entitySchema } from '../../../../contracts/versions/v1/${options.serviceName}.contract.ts';
import { type AppDb, appSchema } from '@database';
import type { ${servicePascal}Repository } from '../application/${options.entityName}.ts';

const table = appSchema.${tableSymbol};

function formatCreatedAt(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDtoRow(row: typeof table.$inferSelect) {
  return entitySchema.parse({
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: formatCreatedAt(row.createdAt),
  });
}

function resolveOrderColumn(field: string) {
  switch (field) {
    case 'name':
      return table.name;
    case 'status':
      return table.status;
    case 'createdAt':
      return table.createdAt;
    default:
      return table.id;
  }
}

export function createDrizzle${servicePascal}Repository(database: AppDb): ${servicePascal}Repository {
  return {
    async list(query) {
      const { rows, total } = await database.spaces.app.execute(async (d) => {
        const conditions: SQL[] = [];
        if (query.where.status) conditions.push(eq(table.status, query.where.status));
        if (query.where.name?.contains) {
          conditions.push(like(table.name, \`%\${query.where.name.contains}%\`));
        }
        const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
        const orderExprs = query.orderBy.map((entry) => {
          const [field, dir] = Object.entries(entry)[0] ?? ['id', 'asc'];
          const col = resolveOrderColumn(field);
          return dir === 'desc' ? desc(col) : asc(col);
        });
        const [rows, totalRows] = await Promise.all([
          d.select().from(table).where(whereClause).orderBy(...orderExprs).limit(query.take).offset(query.skip),
          d.select({ value: count() }).from(table).where(whereClause),
        ]);
        return { rows, total: Number(totalRows[0]?.value ?? 0) };
      });
      return { data: rows.map(toDtoRow), total };
    },
    async getById(id) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d.select().from(table).where(eq(table.id, id)).limit(1);
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
    async create(input) {
      const row = await database.spaces.app.execute(async (d) => {
        await d.insert(table).values({
          name: input.name,
          ...(input.status !== undefined ? { status: input.status } : {}),
        });
        const rows = await d.select().from(table).where(eq(table.id, sql\`LAST_INSERT_ID()\`)).limit(1);
        return rows[0]!;
      });
      return toDtoRow(row);
    },
    async update(id, input) {
      const row = await database.spaces.app.execute(async (d) => {
        const patch: Partial<typeof table.$inferInsert> = {};
        if (input.name !== undefined) patch.name = input.name;
        if (input.status !== undefined) patch.status = input.status;
        if (Object.keys(patch).length > 0) {
          await d.update(table).set(patch).where(eq(table.id, id));
        }
        const rows = await d.select().from(table).where(eq(table.id, id)).limit(1);
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
    async delete(id) {
      const row = await database.spaces.app.execute(async (d) => {
        const existing = await d.select().from(table).where(eq(table.id, id)).limit(1);
        if (!existing[0]) return null;
        await d.delete(table).where(eq(table.id, id));
        return existing[0];
      });
      return row ? toDtoRow(row) : null;
    },
  };
}
`;
  }

  if (engine === 'mssql') {
    return `/** Drizzle SQL Server 2022 implementation of the ${modelName} repository port. */
import { and, asc, count, desc, eq, like, type SQL } from 'drizzle-orm';
import { ${servicePascal}${modelName}SchemaV1 as entitySchema } from '../../../../contracts/versions/v1/${options.serviceName}.contract.ts';
import { type AppDb, appSchema } from '@database';
import type { ${servicePascal}Repository } from '../application/${options.entityName}.ts';

const table = appSchema.${tableSymbol};

function formatCreatedAt(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDtoRow(row: typeof table.$inferSelect) {
  return entitySchema.parse({
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: formatCreatedAt(row.createdAt),
  });
}

function resolveOrderColumn(field: string) {
  switch (field) {
    case 'name':
      return table.name;
    case 'status':
      return table.status;
    case 'createdAt':
      return table.createdAt;
    default:
      return table.id;
  }
}

export function createDrizzle${servicePascal}Repository(database: AppDb): ${servicePascal}Repository {
  return {
    async list(query) {
      const { rows, total } = await database.spaces.app.execute(async (d) => {
        const conditions: SQL[] = [];
        if (query.where.status) conditions.push(eq(table.status, query.where.status));
        if (query.where.name?.contains) {
          conditions.push(like(table.name, \`%\${query.where.name.contains}%\`));
        }
        const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
        const orderExprs = query.orderBy.map((entry) => {
          const [field, dir] = Object.entries(entry)[0] ?? ['id', 'asc'];
          const col = resolveOrderColumn(field);
          return dir === 'desc' ? desc(col) : asc(col);
        });
        const [rows, totalRows] = await Promise.all([
          d.select().from(table).where(whereClause).orderBy(...orderExprs).offset(query.skip).fetch(query.take),
          d.select({ value: count() }).from(table).where(whereClause),
        ]);
        return { rows, total: Number(totalRows[0]?.value ?? 0) };
      });
      return { data: rows.map(toDtoRow), total };
    },
    async getById(id) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d.select().top(1).from(table).where(eq(table.id, id));
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
    async create(input) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d.insert(table).output().values({
          name: input.name,
          ...(input.status !== undefined ? { status: input.status } : {}),
        });
        return rows[0]!;
      });
      return toDtoRow(row);
    },
    async update(id, input) {
      const row = await database.spaces.app.execute(async (d) => {
        const patch: Partial<typeof table.$inferInsert> = {};
        if (input.name !== undefined) patch.name = input.name;
        if (input.status !== undefined) patch.status = input.status;
        if (Object.keys(patch).length === 0) {
          const existing = await d.select().top(1).from(table).where(eq(table.id, id));
          return existing[0] ?? null;
        }
        const rows = await d.update(table).set(patch).output().where(eq(table.id, id));
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
    async delete(id) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d.delete(table).output().where(eq(table.id, id));
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
  };
}
`;
  }

  const filterFn = engine === 'postgres' ? 'ilike' : 'like';
  return `/** Drizzle ${
    engine === 'postgres' ? 'PostgreSQL 18' : engine
  } implementation of the ${modelName} repository port. */
import { and, asc, count, desc, eq, ${filterFn}, type SQL } from 'drizzle-orm';
import { ${servicePascal}${modelName}SchemaV1 as entitySchema } from '../../../../contracts/versions/v1/${options.serviceName}.contract.ts';
import { type AppDb, appSchema } from '@database';
import type { ${servicePascal}Repository } from '../application/${options.entityName}.ts';

const table = appSchema.${tableSymbol};

function formatCreatedAt(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDtoRow(row: typeof table.$inferSelect) {
  return entitySchema.parse({
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: formatCreatedAt(row.createdAt),
  });
}

function resolveOrderColumn(field: string) {
  switch (field) {
    case 'name':
      return table.name;
    case 'status':
      return table.status;
    case 'createdAt':
      return table.createdAt;
    default:
      return table.id;
  }
}

export function createDrizzle${servicePascal}Repository(database: AppDb): ${servicePascal}Repository {
  return {
    async list(query) {
      const { rows, total } = await database.spaces.app.execute(async (d) => {
        const conditions: SQL[] = [];
        if (query.where.status) {
          conditions.push(eq(table.status, query.where.status));
        }
        if (query.where.name?.contains) {
          conditions.push(${filterFn}(table.name, \`%\${query.where.name.contains}%\`));
        }
        const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
        const orderExprs = query.orderBy.map((entry) => {
          const [field, dir] = Object.entries(entry)[0] ?? ['id', 'asc'];
          const col = resolveOrderColumn(field);
          return dir === 'desc' ? desc(col) : asc(col);
        });

        const [rows, totalRows] = await Promise.all([
          d.select()
            .from(table)
            .where(whereClause)
            .orderBy(...orderExprs)
            .limit(query.take)
            .offset(query.skip),
          d.select({ value: count() }).from(table).where(whereClause),
        ]);

        return {
          rows,
          total: Number(totalRows[0]?.value ?? 0),
        };
      });
      return {
        data: rows.map(toDtoRow),
        total,
      };
    },
    async getById(id) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d.select().from(table).where(eq(table.id, id)).limit(1);
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
    async create(input) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d
          .insert(table)
          .values({
            name: input.name,
            ...(input.status !== undefined ? { status: input.status } : {}),
          })
          .returning();
        return rows[0]!;
      });
      return toDtoRow(row);
    },
    async update(id, input) {
      const row = await database.spaces.app.execute(async (d) => {
        const patch: Partial<typeof table.$inferInsert> = {};
        if (input.name !== undefined) patch.name = input.name;
        if (input.status !== undefined) patch.status = input.status;
        if (Object.keys(patch).length === 0) {
          const existing = await d.select().from(table).where(eq(table.id, id)).limit(1);
          return existing[0] ?? null;
        }
        const rows = await d.update(table).set(patch).where(eq(table.id, id)).returning();
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
    async delete(id) {
      const row = await database.spaces.app.execute(async (d) => {
        const rows = await d.delete(table).where(eq(table.id, id)).returning();
        return rows[0] ?? null;
      });
      return row ? toDtoRow(row) : null;
    },
  };
}
`;
}
