import { basename, dirname, join } from '@std/path';
import { toPascalCase } from '@std/text';
import { TEMPLATE_KEYS } from '../../assets/manifest.ts';
import { readTemplateAssetSync, renderTemplateAssetSync } from '../templates/template-asset.ts';
import type { ScaffolderPort } from '../../ports/template-port.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';

/** Producer identity stored in generated service-client modules. */
export const SERVICE_CLIENT_GENERATOR = 'public.service.generate';
/** Ownership marker line embedded at the top of generated service-client modules. */
export const SERVICE_CLIENT_MARKER = `// @netscript-generated ${SERVICE_CLIENT_GENERATOR}\n`;

/** Classification of how a planned service-client write should proceed. */
export type ServiceClientWriteDecision = 'write' | 'current' | 'authored';

/** Return whether an existing service-client module carries the generator ownership marker. */
export function isGeneratedServiceClientContent(content: string): boolean {
  const normalized = content.replace(/\r\n/g, '\n');
  if (normalized.startsWith(SERVICE_CLIENT_MARKER)) return true;
  // Allow formatter-injected leading comment headers directly above the ownership marker.
  const lines = normalized.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === `// @netscript-generated ${SERVICE_CLIENT_GENERATOR}`) return true;
    if (trimmed.length === 0 || trimmed.startsWith('//')) continue;
    return false;
  }
  return false;
}

/** One fully validated generated service-client module. */
export interface ServiceClientFilePlan {
  /** Manifest service name. */
  readonly serviceName: string;
  /** Generator-owned output path. */
  readonly path: string;
  /** Rendered TypeScript module. */
  readonly content: string;
}

/** Resolve the conventional typed-client path for the first app workspace. */
export async function findServiceClientPath(
  projectRoot: string,
  serviceName: string,
  fs: FileSystemPort,
): Promise<string | undefined> {
  const config = JSON.parse(await fs.readFile(join(projectRoot, 'deno.json'))) as {
    workspace?: string[];
  };
  const appMember = config.workspace?.find((member) => /^(?:\.\/)?apps\/[^/]+$/.test(member));
  return appMember
    ? join(projectRoot, appMember.replace(/^\.\//, ''), 'lib', `${serviceName}.ts`)
    : undefined;
}

/** Scaffold typed SDK and query helpers for a newly added service. */
export class ServiceClientScaffolder {
  /** Create a client scaffolder backed by the shared scaffold writer. */
  constructor(
    private readonly scaffolder: ScaffolderPort,
    private readonly fs: FileSystemPort,
    private readonly formatter: GeneratedSourceFormatterPort,
  ) {}

  /** Validate and render `apps/<app>/lib/<service>.ts` without writing it. */
  async plan(
    projectRoot: string,
    projectName: string,
    serviceName: string,
  ): Promise<ServiceClientFilePlan> {
    const path = await findServiceClientPath(projectRoot, serviceName, this.fs);
    if (!path) {
      throw new ScaffoldValidationError(
        'Cannot scaffold a typed client because no ./apps/<name> workspace member was found.',
        { projectRoot },
      );
    }
    const contractPath = join(
      projectRoot,
      'contracts',
      'versions',
      'v1',
      `${serviceName}.contract.ts`,
    );
    const contractExport = `${toPascalCase(serviceName)}ContractV1`;
    if (!await this.fs.exists(contractPath)) {
      throw new ScaffoldValidationError(
        `Cannot generate the service client for "${serviceName}": expected V1 contract at ${contractPath}.`,
        { projectRoot, serviceName, contractPath },
      );
    }
    const contractSource = await this.fs.readFile(contractPath);
    if (!new RegExp(`\\bexport\\s+const\\s+${contractExport}\\b`).test(contractSource)) {
      throw new ScaffoldValidationError(
        `Cannot generate the service client for "${serviceName}": expected ${contractExport} in ${contractPath}.`,
        { projectRoot, serviceName, contractPath, contractExport },
      );
    }
    const content = await this.formatter.formatContent(
      path,
      renderTemplateAssetSync(TEMPLATE_KEYS.appRoutesExamplesServiceLibServiceQuery, {
        name: projectName,
        serviceName,
      }),
    );
    return { serviceName, path, content };
  }

  /** Classify whether a planned module should be written, skipped as current, or preserved as authored. */
  async classifyWrite(
    plan: ServiceClientFilePlan,
    force: boolean,
  ): Promise<ServiceClientWriteDecision> {
    if (!await this.fs.exists(plan.path)) return 'write';
    const existing = await this.fs.readFile(plan.path);
    if (force) return 'write';
    if (!isGeneratedServiceClientContent(existing)) return 'authored';
    return existing !== plan.content ? 'write' : 'current';
  }

  /** Return whether a validated module differs from its owned output. */
  async needsWrite(plan: ServiceClientFilePlan, force: boolean): Promise<boolean> {
    return (await this.classifyWrite(plan, force)) === 'write';
  }

  /** Write one previously validated module. */
  async write(plan: ServiceClientFilePlan): Promise<void> {
    await this.scaffolder.writeFile(plan.path, plan.content, true);
  }

  /** Validate, render, and reconcile one generated client module. */
  async scaffold(
    projectRoot: string,
    projectName: string,
    serviceName: string,
    force: boolean,
  ): Promise<string> {
    const plan = await this.plan(projectRoot, projectName, serviceName);
    if (await this.needsWrite(plan, force)) await this.write(plan);
    return plan.path;
  }
}

/** Connect only an untouched scaffold placeholder to a newly generated memory-service client. */
export async function connectScaffoldRecords(
  clientPath: string,
  serviceName: string,
  fs: FileSystemPort,
  formatter: GeneratedSourceFormatterPort,
): Promise<string | undefined> {
  const path = join(dirname(clientPath), 'scaffold-records.ts');
  if (!await fs.exists(path)) return undefined;
  const placeholder = await formatter.formatContent(
    path,
    readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldRecords),
  );
  if (await fs.readFile(path) !== placeholder) return undefined;
  const content = await formatter.formatContent(
    path,
    renderTemplateAssetSync(
      TEMPLATE_KEYS.appScaffoldRecordsMemory,
      { serviceName, serviceQueryModule: `./${basename(clientPath)}` },
    ),
  );
  await fs.writeFile(path, content);
  return path;
}
