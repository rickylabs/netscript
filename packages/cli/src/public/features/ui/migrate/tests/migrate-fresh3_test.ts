import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DenoFileSystem } from '../../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { createUiMigrateCommand } from '../migrate-ui-command.ts';
import { createBuiltInAppCodemod, MigrateUiAppUseCase } from '../migrate-ui-variants-use-case.ts';
import { migrateWorkspaceConfig } from '../codemods/fresh3-config.ts';
import { JsonConfig } from '../codemods/json-config.ts';
import { PREACT_PINS } from '../codemods/dependency-pins.ts';
import { preact11Codemod } from '../codemods/preact11-codemod.ts';

Deno.test('preact11 codemod rewrites JSX DOM types, useRef(), sidebar-shell role, and pins idempotently', () => {
  const appFiles = new Map<string, string>([
    [
      'deno.json',
      JSON.stringify(
        {
          imports: {
            preact: 'npm:preact@^10.29.2',
            '@preact/signals': 'npm:@preact/signals@2.0.0',
            'preact-render-to-string': 'npm:preact-render-to-string@^6.5.0',
          },
        },
        null,
        2,
      ) + '\n',
    ],
    [
      'components/ui/sidebar-shell.tsx',
      [
        "import type { ComponentChildren, JSX } from 'preact';",
        "import { useRef } from 'preact/hooks';",
        'export interface Props extends JSX.HTMLAttributes<HTMLElement> { children: ComponentChildren }',
        'export function Sidebar({ children }: Props) {',
        '  const el = useRef<HTMLElement>();',
        '  const timer = useRef<number>();',
        "  return <nav ref={el} data-t={timer.current}><a key='home' role='listitem' href='/'>Home</a>{children}</nav>;",
        '}',
        '',
      ].join('\n'),
    ],
  ]);

  const first = preact11Codemod.migrate({ files: appFiles, workspace: new Map() });
  assertEquals(first.diagnostics, []);
  const sidebar = first.files.get('components/ui/sidebar-shell.tsx')!;
  assertStringIncludes(sidebar, 'HTMLAttributes');
  assert(!sidebar.includes('JSX.HTMLAttributes'));
  assertStringIncludes(sidebar, 'useRef<HTMLElement>(null)');
  assertStringIncludes(sidebar, 'useRef<number>(undefined)');
  assertStringIncludes(sidebar, "<div key='home' role='listitem'><a href='/'>Home</a></div>");
  const manifest = JSON.parse(first.files.get('deno.json')!);
  assertEquals(manifest.imports.preact, `npm:preact@${PREACT_PINS.preact}`);
  assertEquals(
    manifest.imports['@preact/signals'],
    `npm:@preact/signals@${PREACT_PINS['@preact/signals']}`,
  );
  assertEquals(
    manifest.imports['preact-render-to-string'],
    `npm:preact-render-to-string@${PREACT_PINS['preact-render-to-string']}`,
  );

  // Idempotent second pass changes zero files.
  const nextFiles = new Map(appFiles);
  for (const [k, v] of first.files) nextFiles.set(k, v);
  const second = preact11Codemod.migrate({ files: nextFiles, workspace: new Map() });
  assertEquals(second.diagnostics, []);
  assertEquals(second.files.size, 0);
});

Deno.test('preact11 and fresh3 emit blocking manual diagnostics without writing any files', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ui-migrate-diag-' });
  const fs = new DenoFileSystem();
  try {
    await Deno.mkdir(join(root, 'components/ui'), { recursive: true });
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    const sidebarPath = join(root, 'components/ui/sidebar-shell.tsx');
    const originalSidebar =
      "export const Link = (props: Record<string, unknown>) => <a role='listitem' {...props}>Home</a>;\n";
    await Deno.writeTextFile(sidebarPath, originalSidebar);
    await Deno.writeTextFile(join(root, 'routes/_404.tsx'), 'export default () => <h1>404</h1>;\n');

    await assertRejects(
      () =>
        new MigrateUiAppUseCase(fs).execute({
          appRoot: root,
          codemod: createBuiltInAppCodemod('preact11'),
        }),
      Error,
      'spreads other props',
    );
    assertEquals(await Deno.readTextFile(sidebarPath), originalSidebar);

    await assertRejects(
      () =>
        new MigrateUiAppUseCase(fs).execute({
          appRoot: root,
          codemod: createBuiltInAppCodemod('fresh3'),
        }),
      Error,
      'Fresh 3 does not load this page',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('MigrateUiAppUseCase rolls back all written files if a write fails mid-apply', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ui-migrate-rollback-' });
  const fs = new DenoFileSystem();
  try {
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    const utilsPath = join(root, 'utils.ts');
    const routePath = join(root, 'routes/index.tsx');
    const originalUtils =
      "import { createDefine } from 'fresh';\nexport const define = createDefine();\n";
    const originalRoute =
      "import { HttpError } from 'fresh';\nexport const handler = { GET() { throw new HttpError(404); } };\n";
    await Deno.writeTextFile(utilsPath, originalUtils);
    await Deno.writeTextFile(routePath, originalRoute);

    let writeCount = 0;
    const realWrite = fs.writeFile.bind(fs);
    fs.writeFile = (path, content) => {
      writeCount += 1;
      if (writeCount === 2) return Promise.reject(new Error('simulated disk full'));
      return realWrite(path, content);
    };

    await assertRejects(
      () =>
        new MigrateUiAppUseCase(fs).execute({
          appRoot: root,
          codemod: createBuiltInAppCodemod('fresh3'),
        }),
      Error,
      'simulated disk full',
    );
    assertEquals(await Deno.readTextFile(utilsPath), originalUtils);
    assertEquals(await Deno.readTextFile(routePath), originalRoute);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('ui:migrate CLI wires preact11 and fresh3 with --dry-run, apply, and idempotency', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ui-migrate-cli-' });
  const app = join(root, 'apps', 'web');
  const fs = new DenoFileSystem();
  try {
    await Deno.mkdir(join(app, 'routes'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify(
        {
          workspace: ['./apps/web'],
          exclude: ['**/_fresh/*'],
          tasks: {
            dev:
              'deno task deps:closure && deno task deps:verify && deno run --allow-all apps/web/main.ts',
          },
        },
        null,
        2,
      ) + '\n',
    );
    await Deno.writeTextFile(
      join(app, 'deno.json'),
      JSON.stringify(
        {
          tasks: { start: 'deno serve -A _fresh/server.js' },
          imports: {
            fresh: 'jsr:@fresh/core@^2.3.3',
            preact: 'npm:preact@^10.29.2',
            vite: 'npm:vite@7.2.2',
          },
        },
        null,
        2,
      ) + '\n',
    );
    await Deno.writeTextFile(
      join(app, 'utils.ts'),
      "import { createDefine } from 'fresh';\nexport const define = createDefine();\n",
    );
    await Deno.writeTextFile(
      join(app, 'routes/index.tsx'),
      "import { IS_BROWSER } from 'fresh/runtime';\nexport const handler = { GET() { return new Response(String(IS_BROWSER)); } };\n",
    );

    const runCli = async (args: string[]): Promise<string[]> => {
      const lines: string[] = [];
      const cmd = createUiMigrateCommand({
        fs,
        resolveUiAppRoot: () => Promise.resolve(root),
        print: (line) => lines.push(line),
      });
      await cmd.parse(args);
      return lines;
    };

    const dry = await runCli(['fresh3', '--project-root', root, '--app', 'web', '--dry-run']);
    assert(dry.some((line) => line.startsWith('would migrate\t../../deno.json')));
    assert(dry.some((line) => line.startsWith('would migrate\troutes/index.tsx')));
    assert(dry.some((line) => line.startsWith('note\t') && line.includes('preact11')));
    assertStringIncludes(await Deno.readTextFile(join(app, 'utils.ts')), "from 'fresh'");

    const applied = await runCli(['preact11', '--project-root', root, '--app', 'web']);
    assert(applied.some((line) => line.startsWith('migrated\tdeno.json')));
    const appliedFresh = await runCli(['fresh3', '--project-root', root, '--app', 'web']);
    assert(appliedFresh.some((line) => line.startsWith('migrated\troutes/index.tsx')));
    assert(appliedFresh.some((line) => line.startsWith('migrated\t../../deno.json')));
    const rootConfig = JSON.parse(await Deno.readTextFile(join(root, 'deno.json')));
    assertEquals(rootConfig.tasks.dev, 'deno task --cwd apps/web dev');

    // Second apply is a strict no-op for both subcommands.
    const repeatPreact = await runCli(['preact11', '--project-root', root, '--app', 'web']);
    assertEquals(repeatPreact.at(-1), 'Migrated 0 files.');
    const repeatFresh = await runCli(['fresh3', '--project-root', root, '--app', 'web']);
    assertEquals(repeatFresh.at(-1), 'Migrated 0 files.');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('fresh3 replaces only the generated root dev task', () => {
  const migrate = (dev: string): string => {
    const config = new JsonConfig(JSON.stringify({ tasks: { dev } }));
    migrateWorkspaceConfig(config);
    return JSON.parse(config.text).tasks.dev;
  };
  const load = 'deno run --allow-all apps/web/main.ts';
  for (
    const generated of [
      load,
      `deno task deps:verify && ${load}`,
      `deno task deps:closure && deno task deps:verify && ${load}`,
    ]
  ) assertEquals(migrate(generated), 'deno task --cwd apps/web dev');
  for (
    const own of [
      'deno task --cwd apps/web dev',
      'deno run --allow-all services/api/main.ts',
      'deno run --allow-all --watch apps/web/main.ts',
      `${load} && echo done`,
    ]
  ) assertEquals(migrate(own), own);
});

Deno.test('fresh3 JSR-mode migration populates every emitted runtime and Fresh subpath import', () => {
  const codemod = createBuiltInAppCodemod('fresh3');
  const appFiles = new Map<string, string>([
    [
      'deno.json',
      JSON.stringify(
        {
          imports: {
            fresh: 'jsr:@fresh/core@^2.3.3',
            '@fresh/plugin-vite': 'jsr:@fresh/plugin-vite@^1.0.8',
            preact: 'npm:preact@^11.2.0',
            vite: 'npm:vite@7.2.2',
          },
        },
        null,
        2,
      ) + '\n',
    ],
    [
      'utils.ts',
      "import { createDefine } from 'fresh';\nexport const define = createDefine();\n",
    ],
    [
      'routes/index.tsx',
      "import { HttpError, type PageProps } from 'fresh';\nexport const handler = { GET() { throw new HttpError(404); } };\nexport default function Page(_props: PageProps) { return <div />; }\n",
    ],
  ]);

  const result = codemod.migrate({ files: appFiles, workspace: new Map() });
  assertEquals(result.diagnostics, []);
  const manifest = JSON.parse(result.files.get('deno.json')!);
  for (
    const specifier of [
      '@netscript/fresh',
      '@netscript/fresh/server',
      '@netscript/fresh/vite',
      '@netscript/fresh-runtime',
      '@netscript/fresh-runtime/runtime',
      '@netscript/fresh-runtime/vite',
      '@netscript/fresh-runtime/types',
      '@netscript/fresh-runtime/errors',
      'vite',
    ]
  ) {
    assertEquals(typeof manifest.imports[specifier], 'string', `missing import ${specifier}`);
  }
  assert(manifest.imports['@netscript/fresh/server'].endsWith('/server'));
  assert(manifest.imports['@netscript/fresh/vite'].endsWith('/vite'));
  assert(manifest.imports['@netscript/fresh-runtime/types'].endsWith('/types'));
  assert(manifest.imports['@netscript/fresh-runtime/errors'].endsWith('/errors'));
});

Deno.test('preact11 preserves default imports on mixed clauses and wraps adjacent listitem links cleanly', () => {
  const appFiles = new Map<string, string>([
    [
      'components/mixed.tsx',
      [
        "import Preact, { JSX } from 'preact';",
        'export type Props = JSX.HTMLAttributes<HTMLDivElement> & { extra?: Preact.ComponentChildren };',
        "export const Nav = () => <div role='list'><a role='listitem' href='/a'>A</a><a role='listitem' href='/b'>B</a></div>;",
        '',
      ].join('\n'),
    ],
    [
      'components/mixed-keep.tsx',
      [
        "import Preact, { h, JSX } from 'preact';",
        'export type Props = JSX.HTMLAttributes<HTMLDivElement> & { extra?: Preact.ComponentChildren };',
        "export const el = h('div', null);",
        '',
      ].join('\n'),
    ],
  ]);

  const result = preact11Codemod.migrate({ files: appFiles, workspace: new Map() });
  assertEquals(result.diagnostics, []);

  const mixed = result.files.get('components/mixed.tsx')!;
  assertStringIncludes(mixed, "import Preact from 'preact';");
  assertStringIncludes(mixed, "import type { HTMLAttributes } from 'preact';");
  assertStringIncludes(
    mixed,
    "<div role='listitem'><a href='/a'>A</a></div><div role='listitem'><a href='/b'>B</a></div>",
  );

  const mixedKeep = result.files.get('components/mixed-keep.tsx')!;
  assertStringIncludes(mixedKeep, "import Preact, { h } from 'preact';");
  assertStringIncludes(mixedKeep, "import type { HTMLAttributes } from 'preact';");

  // Second pass stays strictly idempotent.
  const nextFiles = new Map(appFiles);
  for (const [k, v] of result.files) nextFiles.set(k, v);
  const second = preact11Codemod.migrate({ files: nextFiles, workspace: new Map() });
  assertEquals(second.diagnostics, []);
  assertEquals(second.files.size, 0);
});
