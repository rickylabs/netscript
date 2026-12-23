import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { DbEngine } from '../../../domain/db-engine.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import { FINANCE_STARTER } from '../../../domain/scaffold/starters.ts';
import { netscriptJsrSpecifier } from '../../../constants/jsr-specifiers.ts';
import { writeStarterAppSpace } from '../shared/database-space.ts';
import { signInImports } from '../shared/sign-in.ts';
import {
  openStarterProject,
  starterConfiguration,
  starterVariables,
  type StarterWriterPorts,
} from '../starter-project.ts';
import { financeDatabaseSpace } from './database-schema.ts';
import { financeFiles } from './finance-files.ts';

const EXAMPLE_SERVICE_FILES = [
  'services/finance/src/adapters/drizzle-invoice-repository.ts',
  'services/finance/src/adapters/record-activity.ts',
  'services/finance/src/application/invoice.ts',
  'services/finance/src/domain/record-activity.ts',
  'services/finance/src/domain/invoice.ts',
  'services/finance/src/domain/invoice_test.ts',
] as const;

/** Turn the ordinary scaffold into the finance starter. */
export async function scaffoldFinance(
  context: StarterWriterPorts,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const project = openStarterProject(context, options);
  const { patch } = project;

  await project.remove(EXAMPLE_SERVICE_FILES);
  await project.render(
    financeFiles(options.appName, options.dbEngine),
    starterVariables(options, FINANCE_STARTER),
  );
  const dbEngine = options.dbEngine as DbEngine;
  await writeStarterAppSpace(project, dbEngine, financeDatabaseSpace(dbEngine));
  await patch('deno.json', (source) =>
    starterConfiguration(source, options, {
      ...signInImports(),
      '@netscript/sdk/client': netscriptJsrSpecifier('sdk', '/client'),
      '@netscript/sdk/discovery': netscriptJsrSpecifier('sdk', '/discovery'),
      '@netscript/plugin-workers-core/contracts/v1': netscriptJsrSpecifier(
        'plugin-workers-core',
        '/contracts/v1',
      ),
      '@netscript/plugin-sagas-core': netscriptJsrSpecifier('plugin-sagas-core'),
      '@netscript/plugin-sagas-core/contracts/v1': netscriptJsrSpecifier(
        'plugin-sagas-core',
        '/contracts/v1',
      ),
      '@netscript/charts': netscriptJsrSpecifier('charts'),
    }));
  return await project.finish();
}
