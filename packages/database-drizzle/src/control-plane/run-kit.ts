import { drizzleKit } from '../adapters/drizzle-kit.ts';
import type { KitRequest, KitResult } from '../ports/kit-runner.ts';
import { stage } from './stage.ts';

/**
 * Run one Kit operation in private scratch. No workspace output path is accepted.
 * Use trusted, self-contained schema modules only. Kit executes their JavaScript.
 * Live push can mutate the database. Scope its credentials to the owned schema.
 *
 * @throws {DbError} When `generate` gets a migration with the first line
 * `-- @netscript-no-transaction` that `recorded` does not name.
 * @example
 * ```ts
 * import { runKit } from '@netscript/database-drizzle/control-plane';
 * const check = await runKit({operation:'check',space:'orders',migrations:{}});
 * ```
 */
export function runKit(input: KitRequest): Promise<KitResult> {
  return stage(input, drizzleKit);
}
