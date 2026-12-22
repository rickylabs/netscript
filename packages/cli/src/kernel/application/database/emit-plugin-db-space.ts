/**
 * @module kernel/application/database/emit-plugin-db-space
 *
 * Application use case for `netscript plugin db emit [--verify]`.
 * Pure orchestration with zero direct `Deno.*` or `@cliffy/*` imports.
 */

import { DbError } from '@netscript/database/contracts';
import type { PluginSpaceEmitOutcome } from '../../adapters/database/drizzle/plugin-emit-adapter.ts';

/** Request for emitting or verifying one plugin's database space. */
export interface EmitPluginDbSpaceRequest {
  readonly pluginRoot: string;
  readonly dialect: string;
  readonly emissionPath?: string;
  readonly verify: boolean;
}

/** Port executing build-time plugin space emission / verification. */
export interface EmitPluginDbSpacePort {
  readonly execute: (request: EmitPluginDbSpaceRequest) => Promise<PluginSpaceEmitOutcome>;
}

/** Validate dialect capability and delegate to the plugin emission adapter. */
export async function emitPluginDbSpace(
  request: EmitPluginDbSpaceRequest,
  port: EmitPluginDbSpacePort,
): Promise<PluginSpaceEmitOutcome> {
  if (request.dialect !== 'postgres') {
    throw new DbError('db.capability.unsupported', { target: request.dialect });
  }
  return await port.execute(request);
}
