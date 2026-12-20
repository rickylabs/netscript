/** The assistant starter outside a project, so that its own tests can run in this repository. */
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import workspace from '../../../../deno.json' with { type: 'json' };
import aiPackage from '../../../ai/deno.json' with { type: 'json' };
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';
import { assistantFiles } from '../../src/kernel/adapters/starters/assistant/assistant-files.ts';
import { signInFiles } from '../../src/kernel/adapters/starters/shared/sign-in.ts';

const assets = fromFileUrl(new URL('../../src/kernel/assets/', import.meta.url));

/** The address of a package, for a file outside the workspace. */
function addressOf(specifier: string): string {
  const catalogVersion = (workspace.catalog as Record<string, string>)[specifier];
  if (catalogVersion) return `npm:${specifier}@${catalogVersion}`;
  const aiImport = (aiPackage.imports as Record<string, string>)[specifier];
  if (aiImport) return aiImport;
  return import.meta.resolve(specifier);
}

/** They need the database of a project. */
const NEEDS_DATABASE = /\/adapters\/prisma-|\/src\/main\.ts$|^database\//;

export interface RenderedAssistant extends AsyncDisposable {
  readonly root: string;
  /** Load one of the rendered files. */
  load<T>(path: string): Promise<T>;
}

/** Render the assistant starter into a new folder, with package specifiers resolved. */
export async function renderAssistant(): Promise<RenderedAssistant> {
  const root = await Deno.makeTempDir({ prefix: 'assistant-starter-' });
  const write = async (path: string, text: string) => {
    await Deno.mkdir(dirname(join(root, path)), { recursive: true });
    await Deno.writeTextFile(join(root, path), text);
  };
  const files: [string, string][] = [
    ...signInFiles('web', 'assistant'),
    ...assistantFiles('web', 'sqlite'),
  ]
    .filter(([path]) => !NEEDS_DATABASE.test(path))
    .map(([path, template]) => [path.replace('starter/resources/', ''), template]);
  files.push(['services/assistant/src/routers/health.ts', 'service/routers/health.ts.template']);
  const contracts = toFileUrl(join(root, 'contracts/mod.ts')).href;
  for (const [path, template] of files) {
    const source = await Deno.readTextFile(join(assets, template));
    await write(
      path,
      renderTemplate(source, {
        projectName: 'my-assistant',
        appName: 'web',
        dbEngine: 'sqlite',
        serviceName: 'assistant',
        servicePort: '3001',
        authProvider: 'sqlite',
        searchMode: '',
        streamPath: 'TURN_STREAM_PATH',
        streamPathModule: './stream.ts',
      }).replaceAll("from '@my-assistant/contracts'", `from '${contracts}'`).replace(
        /from '((?:@netscript\/|@orpc\/|@std\/|@tanstack\/|zod)[^']*)'/g,
        (_, specifier) => `from '${addressOf(specifier)}'`,
      ),
    );
  }
  await write(
    'contracts/mod.ts',
    "import { AssistantV1 } from './versions/v1/assistant.contract.ts';\n" +
      'export const v1 = { assistant: AssistantV1 };\n',
  );
  return {
    root,
    load: (path) => import(toFileUrl(join(root, path)).href),
    [Symbol.asyncDispose]: () => Deno.remove(root, { recursive: true }),
  };
}
