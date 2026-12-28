/**
 * @module templates/drizzle/generate-adopted-seed-script
 *
 * Generator for `database/postgres/scripts/seed.ts` in a workspace that `netscript db adopt`
 * converted. The tables hold the rows of the application, so the script adds none of its own.
 */

import { drizzleTargetEnvKey } from './generate-drizzle-config.ts';

/** Generate a seed script without rows, with the transaction and the place to add them. */
export function generateAdoptedSeedScript(options: { readonly configKey: string }): string {
  const envKey = drizzleTargetEnvKey(options.configKey);
  return `import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { defineDatabase, fromAspire, postgres } from '@netscript/database-drizzle-postgres';
import { appSpace } from '../spaces/public/space.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};

export interface SeedRunOptions {
  readonly mode?: 'on-empty' | 'manual';
  readonly target?: string;
  readonly connectionUrl?: string;
}

export interface SeedRunResult {
  readonly seeded: boolean;
  readonly skippedReason?: 'ci' | 'production' | 'manual';
  readonly insertedRows: number;
}

export function resolveOwnerConnectionUrl(target: string = TARGET): string {
  const direct = Deno.env.get(\`ConnectionStrings__\${target}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL');
  return normalizePostgresConnectionString((direct ?? fromAspire(target)()).trim());
}

/** Add the rows that a new database needs. */
export async function runSeed(options: SeedRunOptions = {}): Promise<SeedRunResult> {
  const mode = options.mode ??
    (Deno.env.get('NETSCRIPT_DB_AUTO_SEED') === 'on-empty' ? 'on-empty' : 'manual');
  if (mode === 'on-empty') {
    if (Deno.env.get('CI') === 'true') {
      return { seeded: false, skippedReason: 'ci', insertedRows: 0 };
    }
    if (Deno.env.get('NETSCRIPT_ENV') === 'production') {
      return { seeded: false, skippedReason: 'production', insertedRows: 0 };
    }
  }
  const target = options.target ?? TARGET;
  const connection = options.connectionUrl ?? resolveOwnerConnectionUrl(target);
  const handle = await defineDatabase({
    targets: { [target]: postgres({ connection, max: 1 }) },
    spaces: { [target]: [appSpace] },
  }).connect();
  try {
    return await handle.transaction(
      () =>
        handle.spaces.public.execute((_db) => {
          // Insert your rows here with \`_db.insert(...)\` and return their number.
          const insertedRows = 0;
          return Promise.resolve({ seeded: insertedRows > 0, insertedRows });
        }),
      { spaces: ['public'] },
    );
  } finally {
    await handle.close();
  }
}

if (import.meta.main) {
  const modeIdx = Deno.args.indexOf('--mode');
  const mode = modeIdx >= 0 && Deno.args[modeIdx + 1] === 'on-empty' ? 'on-empty' : 'manual';
  console.log(JSON.stringify(await runSeed({ mode })));
}
`;
}
