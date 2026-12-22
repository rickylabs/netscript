/**
 * @module kernel/adapters/database/drizzle/plugin-emit-adapter
 *
 * Loads a plugin's `database/<dialect>/emission.ts` `SpaceEmission` and runs
 * `@netscript/database-drizzle/control-plane` `emitSpace` or `verifyEmission`.
 */

import { dirname, join, resolve, toFileUrl } from '@std/path';
import {
  emitSpace,
  type GeneratedSpace,
  type SpaceEmission,
  verifyEmission,
} from '@netscript/database-drizzle/control-plane';
import { DbError } from '@netscript/database/contracts';
import type { PluginSpaceEmitOutcome } from '../../../application/database/emit-plugin-db-space.ts';

export type { PluginSpaceEmitOutcome } from '../../../application/database/emit-plugin-db-space.ts';

const GENERATED_FILES = [
  'dto.ts',
  'space.generated.ts',
  'migrations.generated.ts',
] as const;

function isSpaceEmission(value: unknown): value is SpaceEmission {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.id === 'string' &&
    typeof rec.entities === 'object' && rec.entities !== null &&
    Array.isArray(rec.migrations);
}

async function readTextIfExists(path: string): Promise<string> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return '';
    throw error;
  }
}

const EMITTABLE_DIALECTS = new Set(['postgres', 'mysql', 'mssql', 'sqlite']);

/** Resolve the `emission.ts` file for a plugin root and dialect. */
export async function resolvePluginEmissionPath(options: {
  readonly pluginRoot: string;
  readonly dialect: string;
  readonly emissionPath?: string;
}): Promise<string> {
  if (!EMITTABLE_DIALECTS.has(options.dialect)) {
    throw new DbError('db.capability.unsupported', { target: options.dialect });
  }
  const candidate = options.emissionPath ? resolve(options.pluginRoot, options.emissionPath) : join(
    resolve(options.pluginRoot),
    'database',
    options.dialect,
    'emission.ts',
  );
  try {
    const stat = await Deno.stat(candidate);
    if (!stat.isFile) {
      throw new DbError('db.policy.denied', { space: candidate });
    }
    return candidate;
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('db.policy.denied', { space: candidate });
  }
}

/** Load the exported `SpaceEmission` from a plugin's `emission.ts` module. */
export async function loadPluginSpaceEmission(
  emissionPath: string,
): Promise<SpaceEmission> {
  const mod = await import(toFileUrl(resolve(emissionPath)).href) as Record<
    string,
    unknown
  >;
  if (isSpaceEmission(mod.default)) return mod.default;
  if (isSpaceEmission(mod.spaceEmission)) return mod.spaceEmission;
  for (const [key, value] of Object.entries(mod)) {
    if (key.endsWith('SpaceEmission') && isSpaceEmission(value)) {
      return value;
    }
  }
  for (const value of Object.values(mod)) {
    if (isSpaceEmission(value)) return value;
  }
  throw new DbError('db.policy.denied', { space: emissionPath });
}

/** Run `verifyEmission` (read-only) or `emitSpace` (write 3 files) for a plugin space. */
export async function executePluginSpaceEmit(options: {
  readonly pluginRoot: string;
  readonly dialect: string;
  readonly emissionPath?: string;
  readonly verify: boolean;
}): Promise<PluginSpaceEmitOutcome> {
  const emissionPath = await resolvePluginEmissionPath(options);
  const outputDir = dirname(emissionPath);
  const emission = await loadPluginSpaceEmission(emissionPath);

  if (options.verify) {
    const actual: GeneratedSpace = {
      'dto.ts': await readTextIfExists(join(outputDir, 'dto.ts')),
      'space.generated.ts': await readTextIfExists(
        join(outputDir, 'space.generated.ts'),
      ),
      'migrations.generated.ts': await readTextIfExists(
        join(outputDir, 'migrations.generated.ts'),
      ),
    };
    try {
      await verifyEmission(emission, actual);
      return {
        ok: true,
        exitCode: 0,
        mode: 'verify',
        spaceId: emission.id,
        emissionPath,
        outputDir,
        files: [...GENERATED_FILES],
        driftedFiles: [],
      };
    } catch {
      const expected = await emitSpace(emission);
      const driftedFiles = GENERATED_FILES.filter((file) => actual[file] !== expected[file]);
      return {
        ok: false,
        exitCode: 4,
        mode: 'verify',
        spaceId: emission.id,
        emissionPath,
        outputDir,
        files: [...GENERATED_FILES],
        driftedFiles,
      };
    }
  }

  const emitted = await emitSpace(emission);
  for (const file of GENERATED_FILES) {
    await Deno.writeTextFile(join(outputDir, file), emitted[file]);
  }
  return {
    ok: true,
    exitCode: 0,
    mode: 'emit',
    spaceId: emission.id,
    emissionPath,
    outputDir,
    files: [...GENERATED_FILES],
    driftedFiles: [],
  };
}
