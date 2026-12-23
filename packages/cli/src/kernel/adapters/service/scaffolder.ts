/**
 * @module infra/service/scaffolder
 *
 * Service workspace scaffolding.
 */

import { join } from '@std/path';
import { toKebabCase } from '@std/text';
import { SCAFFOLD_DIRS } from '../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../constants/scaffold/scaffold-files.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ScaffolderPort, TemplatePort } from '../../ports/template-port.ts';
import type { ScaffoldResult } from '../../domain/core-types.ts';
import { generateServiceDenoJson } from '../../templates/service/generate-service-deno-json.ts';
import {
  generateDrizzleServiceMain,
  generateDrizzleServiceRepository,
} from '../../templates/drizzle/generate-drizzle-service.ts';
import type { ServiceScaffoldOptions, ServiceScaffoldResult } from '../../domain/service-shape.ts';
import { TEMPLATE_KEYS, type TemplateKey } from '../../assets/manifest.ts';
import { renderTemplateAssetSync } from '../templates/template-asset.ts';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';
import { readAuthServiceName, serviceAuthTemplate } from './auth-policy.ts';

/** Creates a complete service workspace under `services/<name>/`. */
export class ServiceScaffolder {
  /** Create a service scaffolder with injected filesystem adapters. */
  constructor(
    private readonly scaffolder: ScaffolderPort,
    private readonly _fs: FileSystemPort,
    private readonly _templateAdapter: TemplatePort,
    private readonly formatter?: GeneratedSourceFormatterPort,
  ) {}

  /**
   * Scaffold the service workspace.
   *
   * @param options - Service scaffold options
   * @returns Service-specific scaffold result
   */
  async scaffold(options: ServiceScaffoldOptions): Promise<ServiceScaffoldResult> {
    const start = performance.now();
    const filesCreated: string[] = [];
    const directoriesCreated: string[] = [];
    const filesSkipped: string[] = [];

    const serviceDir = join(
      options.targetPath,
      SCAFFOLD_DIRS.SERVICES,
      options.serviceName,
    );
    const srcDir = join(serviceDir, 'src');
    const routersDir = join(srcDir, 'routers');

    await this.createDir(serviceDir, directoriesCreated);
    await this.createDir(srcDir, directoriesCreated);
    await this.createDir(routersDir, directoriesCreated);

    const authServiceName = await readAuthServiceName(options.targetPath, this._fs);
    const entityName = toKebabCase(
      options.hasDatabase ? (options.modelName ?? options.serviceName) : options.serviceName,
    );
    const isDrizzleDb = Boolean(options.hasDatabase && options.databaseDriver === 'drizzle');
    const authTemplate = serviceAuthTemplate();
    const templateVars = {
      entityName,
      serviceName: options.serviceName,
      modelName: options.modelName || options.serviceName,
      projectName: options.projectName,
      servicePort: String(options.servicePort),
      searchMode: options.dbEngine === 'postgres' ? ", mode: 'insensitive' as const" : '',
      ...authTemplate,
    };
    await this.writeGenerated(
      join(serviceDir, SCAFFOLD_FILES.DENO_JSON),
      generateServiceDenoJson({
        projectName: options.projectName,
        serviceName: options.serviceName,
        importMode: options.importMode,
        localBase: options.localBase,
        packagesAsWorkspaceMembers: options.packagesAsWorkspaceMembers,
        hasDatabase: options.hasDatabase,
        dbEngine: options.dbEngine,
        databaseDriver: options.databaseDriver,
        authServiceName,
      }),
      options.force,
      filesCreated,
      filesSkipped,
    );
    if (isDrizzleDb) {
      await this.writeGenerated(
        join(srcDir, SCAFFOLD_FILES.MAIN),
        generateDrizzleServiceMain({
          serviceName: options.serviceName,
          entityName,
          modelName: options.modelName || options.serviceName,
          servicePort: options.servicePort,
          authImports: authTemplate.authImports,
          authPolicy: authTemplate.authPolicy,
        }),
        options.force,
        filesCreated,
        filesSkipped,
      );
    } else {
      await this.writeRendered(
        options.hasDatabase ? TEMPLATE_KEYS.serviceMain : TEMPLATE_KEYS.serviceMainMemory,
        join(srcDir, SCAFFOLD_FILES.MAIN),
        templateVars,
        options.force,
        filesCreated,
        filesSkipped,
      );
    }
    await this.writeRendered(
      TEMPLATE_KEYS.serviceRouter,
      join(srcDir, 'router.ts'),
      templateVars,
      options.force,
      filesCreated,
      filesSkipped,
    );
    await this.writeRendered(
      TEMPLATE_KEYS.serviceRoutersHealth,
      join(routersDir, 'health.ts'),
      templateVars,
      options.force,
      filesCreated,
      filesSkipped,
    );
    await this.writeRendered(
      options.hasDatabase ? TEMPLATE_KEYS.serviceRoutersV1 : TEMPLATE_KEYS.serviceRoutersV1Memory,
      join(routersDir, 'v1.ts'),
      templateVars,
      options.force,
      filesCreated,
      filesSkipped,
    );

    const layers: readonly [string, TemplateKey][] = options.hasDatabase
      ? isDrizzleDb
        ? [
          [`domain/${entityName}.ts`, TEMPLATE_KEYS.serviceDomainEntity],
          [`application/${entityName}.ts`, TEMPLATE_KEYS.serviceApplicationEntity],
          [`domain/${entityName}_test.ts`, TEMPLATE_KEYS.serviceDomainEntityTest],
        ]
        : [
          [`domain/${entityName}.ts`, TEMPLATE_KEYS.serviceDomainEntity],
          [`application/${entityName}.ts`, TEMPLATE_KEYS.serviceApplicationEntity],
          [`adapters/prisma-${entityName}-repository.ts`, TEMPLATE_KEYS.servicePrismaRepository],
          [`domain/${entityName}_test.ts`, TEMPLATE_KEYS.serviceDomainEntityTest],
        ]
      : [
        [`domain/${entityName}.ts`, TEMPLATE_KEYS.serviceDomainEntityMemory],
        [`application/${entityName}.ts`, TEMPLATE_KEYS.serviceApplicationEntityMemory],
        [`adapters/memory-${entityName}-repository.ts`, TEMPLATE_KEYS.serviceMemoryRepository],
        ['adapters/sample-records.ts', TEMPLATE_KEYS.serviceSampleRecords],
        [`application/${entityName}_test.ts`, TEMPLATE_KEYS.serviceApplicationEntityMemoryTest],
      ];
    for (const role of ['domain', 'application', 'adapters']) {
      await this.createDir(join(srcDir, role), directoriesCreated);
    }
    if (isDrizzleDb) {
      await this.writeGenerated(
        join(srcDir, `adapters/drizzle-${entityName}-repository.ts`),
        generateDrizzleServiceRepository({
          serviceName: options.serviceName,
          entityName,
          modelName: options.modelName || options.serviceName,
          servicePort: options.servicePort,
          dbEngine: options.dbEngine,
        }),
        options.force,
        filesCreated,
        filesSkipped,
      );
    }
    const activityLayers: readonly [string, TemplateKey][] = [
      ['domain/record-activity.ts', TEMPLATE_KEYS.serviceRecordActivity],
      ['adapters/record-activity.ts', TEMPLATE_KEYS.serviceRecordActivityAdapter],
    ];
    for (const [path, template] of [...layers, ...activityLayers]) {
      await this.writeRendered(
        template,
        join(srcDir, path),
        templateVars,
        options.force,
        filesCreated,
        filesSkipped,
      );
    }

    const scaffoldResult: ScaffoldResult = {
      filesCreated,
      directoriesCreated,
      filesSkipped,
      totalOperations: filesCreated.length + directoriesCreated.length,
      durationMs: performance.now() - start,
    };

    return {
      scaffoldResult,
      serviceDir,
      port: options.servicePort,
      configEntry: {
        Enabled: true,
        Runtime: 'deno',
        ...(options.hostPort !== undefined ? { HostPort: options.hostPort } : {}),
        Entrypoint: 'src/main.ts',
        Workdir: `${SCAFFOLD_DIRS.SERVICES}/${options.serviceName}`,
        ...(authServiceName ? { PluginReferences: [authServiceName] } : {}),
        ...(options.serviceReferences?.length
          ? { ServiceReferences: [...options.serviceReferences] }
          : {}),
      },
    };
  }

  private async createDir(path: string, directoriesCreated: string[]): Promise<void> {
    await this.scaffolder.createDir(path);
    directoriesCreated.push(path);
  }

  private async writeRendered(
    template: TemplateKey,
    path: string,
    vars: Record<string, string>,
    force: boolean,
    filesCreated: string[],
    filesSkipped: string[],
  ): Promise<void> {
    const content = renderTemplateAssetSync(template, vars);
    await this.writeGenerated(path, content, force, filesCreated, filesSkipped);
  }

  private async writeGenerated(
    path: string,
    content: string,
    force: boolean,
    filesCreated: string[],
    filesSkipped: string[],
  ): Promise<void> {
    const canonicalContent = this.formatter
      ? await this.formatter.formatContent(path, content)
      : content;
    if (await this.scaffolder.writeFile(path, canonicalContent, force)) {
      filesCreated.push(path);
    } else {
      filesSkipped.push(path);
    }
  }
}
