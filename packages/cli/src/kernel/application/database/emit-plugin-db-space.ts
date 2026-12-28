/**
 * @module kernel/application/database/emit-plugin-db-space
 *
 * Application use case for `netscript plugin db emit [--verify]`.
 * Pure orchestration with zero direct `Deno.*`, `@cliffy/*`, or adapter imports.
 */

import { DbError } from '@netscript/database/contracts';

/** Result of emitting or verifying one plugin database space. */
export interface PluginSpaceEmitOutcome {
  readonly ok: boolean;
  readonly exitCode: 0 | 4;
  readonly mode: 'emit' | 'verify';
  readonly spaceId: string;
  readonly emissionPath: string;
  readonly outputDir: string;
  readonly files: readonly string[];
  readonly driftedFiles: readonly string[];
}

/** Request for emitting or verifying one plugin's database space. */
export interface EmitPluginDbSpaceRequest {
  readonly pluginRoot: string;
  readonly dialect: string;
  readonly emissionPath?: string;
  readonly verify: boolean;
}

/** Port executing build-time plugin space emission / verification. */
export interface EmitPluginDbSpacePort {
  readonly execute: (
    request: EmitPluginDbSpaceRequest,
  ) => Promise<PluginSpaceEmitOutcome>;
}

const EMITTABLE_DIALECTS = new Set(['postgres', 'mysql', 'mssql', 'sqlite']);

/** Validate dialect capability and delegate to the plugin emission adapter. */
export async function emitPluginDbSpace(
  request: EmitPluginDbSpaceRequest,
  port: EmitPluginDbSpacePort,
): Promise<PluginSpaceEmitOutcome> {
  if (!EMITTABLE_DIALECTS.has(request.dialect)) {
    throw new DbError('db.capability.unsupported', { target: request.dialect });
  }
  return await port.execute(request);
}
