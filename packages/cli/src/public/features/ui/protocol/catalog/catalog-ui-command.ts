import { Command } from '@cliffy/command';
import { outputText } from '../../../../../kernel/presentation/output/default-output.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import {
  DEFAULT_UI_BUILDERS_OUT,
  DEFAULT_UI_CATALOG_OUT,
  generateUiCatalog,
} from '../../../../../kernel/application/ui/agent-ui/generate-ui-catalog.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../../presentation/support.ts';

/** Dependencies for the public `ui:catalog` command. */
export interface UiCatalogCommandDependencies {
  readonly fs: FileSystemPort;
  readonly resolveUiAppRoot: UiAppRootResolver;
  readonly print?: (message: string) => void;
}

interface UiCatalogCommandOptions {
  readonly projectRoot?: string;
  readonly app?: string;
  readonly out?: string;
  readonly builders?: string;
  readonly appContracts?: string;
  readonly catalogId?: string;
  readonly all?: boolean;
  readonly check?: boolean;
  readonly json?: boolean;
}

/** Create `netscript ui:catalog` to compile Fresh UI contracts into A2UI v1.0 catalog & macro stubs. */
export function createUiCatalogCommand(
  dependencies: UiCatalogCommandDependencies,
) {
  const print = dependencies.print ?? outputText;
  return new Command()
    .name('ui:catalog')
    .description(
      'Generate deterministic A2UI v1.0 catalog JSON and typed TypeScript macro builder stubs from Fresh UI contracts and fresh-ui.lock.json.',
    )
    .example(
      'Generate app catalog and macro stubs',
      `netscript ui:catalog --out ${DEFAULT_UI_CATALOG_OUT} --builders ${DEFAULT_UI_BUILDERS_OUT}`,
    )
    .option('--project-root <path:string>', 'Fresh application root directory')
    .option('--app <name:string>', 'Fresh app workspace name')
    .option(
      '--out <path:string>',
      `Output path for A2UI v1.0 catalog JSON (default: ${DEFAULT_UI_CATALOG_OUT})`,
    )
    .option(
      '--builders <path:string>',
      `Output path for typed TypeScript macro builders (default: ${DEFAULT_UI_BUILDERS_OUT})`,
    )
    .option(
      '--app-contracts <path:string>',
      'Optional JSON file declaring extra app-owned ComponentContract entries',
    )
    .option(
      '--catalog-id <uri:string>',
      'Override the generated A2UI catalog URI',
    )
    .option(
      '--all',
      'Include all shipped Fresh UI contracts even when fresh-ui.lock.json is present',
      { default: false },
    )
    .option(
      '--check',
      'Verify generated catalog and macro builder files are up to date without writing',
      { default: false },
    )
    .option('--json', 'Emit structured catalog generation summary', { default: false })
    .action(async (options: UiCatalogCommandOptions): Promise<void> => {
      const root = await requireUiAppRoot(dependencies.resolveUiAppRoot, {
        projectRoot: options.projectRoot,
        app: options.app,
      });
      const result = await generateUiCatalog({
        root,
        out: options.out,
        builders: options.builders,
        appContractsPath: options.appContracts,
        catalogId: options.catalogId,
        all: options.all,
        check: options.check,
      }, dependencies.fs);
      if (options.json) {
        print(JSON.stringify(
          {
            catalogId: result.catalogId,
            catalogPath: result.catalogPath,
            buildersPath: result.buildersPath,
            componentCount: result.componentNames.length,
            components: result.componentNames,
            lockFiltered: result.lockFiltered,
            appContractCount: result.appContractCount,
          },
          null,
          2,
        ));
      } else {
        const verb = options.check ? 'Verified' : 'Generated';
        print(
          `${verb} A2UI catalog (${result.componentNames.length} components): ${result.catalogPath}`,
        );
        print(`${verb} macro builders: ${result.buildersPath}`);
      }
    });
}
