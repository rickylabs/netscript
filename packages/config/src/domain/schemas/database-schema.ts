import { z } from 'zod';
import type { DatabaseConfig } from '../config-section-types.ts';

/**
 * Database configuration schema.
 */
export const DatabaseConfigSchema: z.ZodType<DatabaseConfig> = z.object({
  /** Optional name to identify this database (e.g., 'netscript', 'mdb') */
  name: z.string().optional(),
  /** Database provider type */
  provider: z.enum(['postgresql', 'postgres', 'mysql', 'sqlite', 'mssql', 'sqlserver', 'turso']),
  /** Connection URL (can be env:VAR_NAME reference) */
  url: z.string().optional(),
  /** Path to schema directory */
  schema: z.string(),
  /** Path to generated output directory */
  output: z.string().optional(),
});
