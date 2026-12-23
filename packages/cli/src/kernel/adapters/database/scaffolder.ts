/**
 * @module infra/database/scaffolder
 *
 * Adapter-backed scaffolder for complete Drizzle `database/<engine>/` workspaces.
 */

import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ScaffolderPort, TemplatePort } from '../../ports/template-port.ts';
import { DbEngineRegistry } from '../../application/registries/db-engine-registry.ts';
import type { DatabaseScaffoldOptions, DatabaseScaffoldResult } from '../../domain/db-engine.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import { DrizzleScaffolder } from './drizzle/drizzle-scaffolder.ts';

/** Creates database workspaces using the Drizzle scaffold adapter. */
export class DatabaseScaffolder {
  /**
   * Create a database scaffolder.
   *
   * @param scaffolder - Scaffold file writer abstraction.
   * @param fs - Filesystem abstraction for directory creation.
   * @param templateAdapter - Template renderer (retained for DI compatibility).
   * @param registry - Engine provider registry.
   */
  constructor(
    private readonly scaffolder: ScaffolderPort,
    private readonly fs: FileSystemPort,
    private readonly _templateAdapter: TemplatePort,
    private readonly registry: DbEngineRegistry = new DbEngineRegistry(),
  ) {}

  /**
   * Scaffold a complete Drizzle database workspace for one engine.
   *
   * @param options - Database scaffold options.
   * @returns Created/skipped files plus resolved database identity.
   */
  async scaffold(options: DatabaseScaffoldOptions): Promise<DatabaseScaffoldResult> {
    this.registry.get(options.engine);
    const rawDriver = options.driver as string | undefined;
    if (rawDriver !== undefined && rawDriver !== 'drizzle') {
      throw new ScaffoldValidationError(
        rawDriver === 'prisma'
          ? 'Prisma scaffolding has been removed. NetScript scaffolds Drizzle ORM v1 by default; use `netscript db adopt` to migrate an existing Prisma database.'
          : `Unsupported database driver: ${rawDriver}`,
        { driver: rawDriver },
      );
    }
    return await new DrizzleScaffolder(this.scaffolder, this.fs).scaffold({
      ...options,
      driver: 'drizzle',
    });
  }
}
