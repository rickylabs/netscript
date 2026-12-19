import type { ScaffoldResult } from '../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../domain/scaffold/scaffold-options.ts';
import type { Starter, StarterId } from '../../domain/scaffold/starters.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ScaffolderPort } from '../../ports/template-port.ts';
import { scaffoldShop } from './shop/scaffold-shop.ts';

/** Ports that a starter uses to read and write the generated workspace. */
export interface StarterWriterPorts {
  /** File and directory writer for scaffold operations. */
  readonly scaffolder: ScaffolderPort;
  /** Filesystem that holds the files of the ordinary scaffold phases. */
  readonly fs: FileSystemPort;
}

/** Write the files of one starter into an already scaffolded workspace. */
export type StarterWriter = (
  ports: StarterWriterPorts,
  options: ValidatedInitOptions,
) => Promise<ScaffoldResult>;

const WRITERS: Readonly<Record<StarterId, StarterWriter>> = { shop: scaffoldShop };

/** Compose the selected starter after the unchanged default scaffold phases. */
export function scaffoldStarter(
  ports: StarterWriterPorts,
  starter: Starter,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  return WRITERS[starter.id](ports, options);
}
