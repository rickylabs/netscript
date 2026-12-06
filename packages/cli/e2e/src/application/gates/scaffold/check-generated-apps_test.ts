import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { checkGeneratedApps, discoverGeneratedAppChecks } from './check-generated-apps.ts';

const APP_CONFIG = JSON.stringify({
  tasks: { check: 'deno lint .' },
  lint: { rules: { tags: ['fresh', 'recommended'] } },
  compilerOptions: { jsx: 'precompile', jsxImportSource: 'preact' },
});

async function writeApp(projectRoot: string, app: string, source: string): Promise<void> {
  const dir = join(projectRoot, 'apps', app);
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(join(dir, 'deno.json'), APP_CONFIG);
  await Deno.writeTextFile(join(dir, 'page.tsx'), source);
}

async function withProject(body: (projectRoot: string) => Promise<void>): Promise<void> {
  const projectRoot = await Deno.makeTempDir({ prefix: 'netscript-app-check-' });
  try {
    await body(projectRoot);
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
}

const IGNORED = [
  "const s = 'x';",
  'export const P = () => (',
  '  <script',
  '    // deno-lint-ignore react-no-danger -- static constant',
  '    dangerouslySetInnerHTML={{ __html: s }}',
  '  />',
  ');',
  '',
].join('\n');

const UNIGNORED = [
  "const s = 'x';",
  'export const P = () => <script dangerouslySetInnerHTML={{ __html: s }} />;',
  '',
].join('\n');

Deno.test('generated app discovery keeps only apps that declare a check task', async () => {
  await withProject(async (projectRoot) => {
    await writeApp(projectRoot, 'web', IGNORED);
    await Deno.mkdir(join(projectRoot, 'apps', 'no-config'), { recursive: true });
    const noTask = join(projectRoot, 'apps', 'no-task');
    await Deno.mkdir(noTask, { recursive: true });
    await Deno.writeTextFile(join(noTask, 'deno.json'), '{"tasks":{}}');
    assertEquals(await discoverGeneratedAppChecks(projectRoot), ['web']);
  });
});

Deno.test('generated app check goes red on an unignored react-no-danger use', async () => {
  await withProject(async (projectRoot) => {
    await writeApp(projectRoot, 'clean', IGNORED);
    await writeApp(projectRoot, 'dirty', UNIGNORED);
    const results = await checkGeneratedApps(projectRoot);
    assertEquals(results.map(({ app, exitCode }) => [app, exitCode === 0]), [
      ['clean', true],
      ['dirty', false],
    ]);
  });
});
