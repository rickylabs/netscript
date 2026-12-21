import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DenoFileSystem } from '../../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { netscriptJsrSpecifier } from '../../../../../kernel/constants/jsr-specifiers.ts';
import { createUiMigrateCommand } from '../migrate-ui-command.ts';
import { chartsCodemod } from '../codemods/charts-codemod.ts';

Deno.test('ui:migrate charts rewrites uses, keeps copied sources, and leaves manual choices on the old import', async () => {
  const root = await Deno.makeTempDir();
  const app = join(root, 'apps', 'web');
  const file = join(app, 'routes/index.tsx');
  const manifest = join(root, 'deno.jsonc');
  const fs = new DenoFileSystem();
  const run = async (...args: string[]) => {
    const messages: string[] = [];
    const command = createUiMigrateCommand({
      fs,
      resolveUiAppRoot: () => Promise.resolve(app),
      print: (text) => messages.push(text),
    });
    await command.parse(['charts', '--project-root', app, ...args]);
    return messages.join('\n');
  };
  try {
    await Deno.mkdir(join(app, 'routes'), { recursive: true });
    await Deno.mkdir(join(app, 'components/ui'), { recursive: true });
    const before = `import { ChartBlock as Bars, Button } from '@app/components/ui/mod.ts';
import { Donut } from '../components/ui/donut.tsx';
import { Chart } from '../components/ui/chart.tsx';
const view = <>
  <Bars title='Orders' data={rows} sub='Daily' />
  <Bars data={rows} variant="column" />
  <Bars data={rows} variant={layout} />
  <Chart title='Weekly' series={[{ label: 'Orders' }]} data={weeks} type='line' />
  <Donut total={42} data={rows} />
  <Button>Close</Button>
</>;`;
    const old =
      "import { ChartBlock } from './chart-block.tsx';\nexport const chart = <ChartBlock data={rows} />;";
    const copy = join(app, 'components/ui/message.tsx');
    const appConfig = join(app, 'deno.json');
    await Deno.writeTextFile(
      manifest,
      `{
      // keep
      "workspace":["./apps/web"],
      "minimumDependencyAge":{"age":"P1D","exclude":["jsr:@netscript/fresh-ui"]}
    }`,
    );
    await Deno.writeTextFile(appConfig, '{}');
    await Deno.writeTextFile(file, before);
    await Deno.writeTextFile(copy, old);
    const dry = await run('--dry-run');
    assertStringIncludes(dry, 'would migrate\t../../deno.jsonc');
    assertStringIncludes(dry, 'would migrate\tdeno.json');
    assertStringIncludes(dry, 'routes/index.tsx:7:');
    assertEquals(await Deno.readTextFile(file), before);
    assert(!(await Deno.readTextFile(manifest)).includes('charts'));
    assertEquals(await Deno.readTextFile(appConfig), '{}');
    assertStringIncludes(await run(), 'Migrated 3 files.');
    const after = await Deno.readTextFile(file);
    assertStringIncludes(after, 'import { ChartBlock as Bars, Button }');
    assertStringIncludes(after, "<Ranking title='Orders' data={rows} description='Daily'");
    assertStringIncludes(
      after,
      "<OverTime data={rows} title='Chart' x='label' y='value' label='Value' form='bars'",
    );
    assertStringIncludes(after, '<Bars data={rows} variant={layout} />');
    assertStringIncludes(after, 'value: values[0]');
    assertStringIncludes(after, "form='line'");
    assertStringIncludes(
      after,
      "<Share total={(42)?.toString()} data={rows} title='Chart' name='label' value='value' form='ring'",
    );
    assertEquals(after.match(/import \{ OverTime \}/g)?.length, 1);
    assert(!after.includes('ui/donut.tsx'));
    assertEquals(await Deno.readTextFile(copy), old);
    const workspace = await Deno.readTextFile(manifest);
    assertStringIncludes(workspace, '// keep');
    assertStringIncludes(workspace, '"jsr:@netscript/charts"');
    assert(!workspace.includes('"imports"'));
    assertStringIncludes(await Deno.readTextFile(appConfig), netscriptJsrSpecifier('charts'));
    assertStringIncludes(await run(), 'Migrated 0 files.');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('chart migration keeps paired tags on the original binding while migrating siblings', () => {
  const files = new Map([
    ['deno.json', '{}'],
    [
      'report.tsx',
      `import { ChartBlock as Bars } from '@ui/chart-block.tsx';
const view = <>
  <Bars data={a}></Bars>
  <Bars data={b} />
</>;`,
    ],
  ]);
  const workspace = new Map([['deno.json', '{"importMap":"./common.json"}']]);
  const result = chartsCodemod.migrate({ files, workspace });
  assertEquals(result.diagnostics, []);
  assertEquals(result.workspace.size, 0);
  assertStringIncludes(result.files.get('deno.json')!, netscriptJsrSpecifier('charts'));
  assertEquals(result.notes.length, 1);
  assertStringIncludes(result.notes[0], 'report.tsx:3: Check the children');
  const after = result.files.get('report.tsx')!;
  assertStringIncludes(after, "import { ChartBlock as Bars } from '@ui/chart-block.tsx'");
  assertStringIncludes(after, '<Bars data={a}></Bars>');
  assertStringIncludes(after, '<Ranking data={b}');
});

Deno.test('chart migration changes only a Fresh release exclusion and respects a workspace pin', () => {
  const charts = netscriptJsrSpecifier('charts');
  for (
    const [pin, exclude, add] of [
      [charts, ['jsr:@netscript/fresh'], true],
      [charts.replace('jsr:', 'jsr:/'), ['jsr:@netscript/fresh-ui'], true],
      [netscriptJsrSpecifier('charts-custom'), ['jsr:@netscript/fresh-ui'], false],
      [charts, ['jsr:@netscript/fresh', 'jsr:@netscript/charts'], false],
      [charts, ['npm:preact'], false],
      ['./packages/charts/mod.ts', ['jsr:@netscript/fresh'], false],
    ] as const
  ) {
    const manifest = JSON.stringify({
      imports: { '@netscript/charts': pin },
      minimumDependencyAge: { age: 'P1D', exclude },
    });
    const result = chartsCodemod.migrate({
      files: new Map([['deno.json', '{}']]),
      workspace: new Map([['deno.json', manifest]]),
    });
    assertEquals(result.diagnostics, []);
    assertEquals(result.files.size, 0);
    assertEquals(result.workspace.size, add ? 1 : 0);
    if (add) {
      const config = JSON.parse(result.workspace.get('deno.json')!);
      assertEquals(config.imports['@netscript/charts'], pin);
      assertEquals(config.minimumDependencyAge.exclude, [...exclude, 'jsr:@netscript/charts']);
    }
  }
});

Deno.test('chart migration keeps empty rows typed, optional values optional and expressions in order', () => {
  const files = new Map([
    ['deno.json', '{}'],
    ['components/ui/chart-block.tsx', '/* ChartBlock: app-owned code is never parsed'],
    [
      'overview.tsx',
      `import { Chart, ChartBlock, Donut } from './components/ui/mod.ts';
const view = <>
  <ChartBlock title={title} /* monthly */ data={[]}/>
  <Chart data={[] as const} series={[{ label: 'Sales' }]} title='Sales' />
  <Donut total={readTotal()} data={readRows()} />
  <Donut data={rows} total={undefined} />
  <Donut data={zero} total={0} />
  <Donut data={missing} total={/* absent */ null} />
  <Donut data={pending} total={void 0} />
  <Donut data={[/* pending */]} />
</>;`,
    ],
    [
      'other.jsx',
      `import { Donut } from './components/ui/donut.tsx';
const view = <Donut data={[]}/>;`,
    ],
  ]);
  const migrated = chartsCodemod.migrate({ files, workspace: new Map() });
  assertEquals(migrated.diagnostics, []);
  assertEquals(migrated.notes, []);
  const result = migrated.files.get('overview.tsx')!;
  assertStringIncludes(result, "title={(title) || 'Chart'} /* monthly */ data=");
  assertEquals(result.match(/as readonly \{ label: string; value: number \}\[\]/g)?.length, 3);
  assertStringIncludes(result, 'data={[/* pending */] as readonly');
  assert(!result.includes('.map('));
  assertStringIncludes(result, 'total={(readTotal())?.toString()} data={readRows()}');
  assertStringIncludes(result, "<Share data={rows} title='Chart'");
  assertStringIncludes(result, '<Share data={zero} total={(0)?.toString()}');
  assertStringIncludes(result, "<Share data={missing} title='Chart'");
  assertStringIncludes(result, "<Share data={pending} title='Chart'");
  assertStringIncludes(migrated.files.get('other.jsx')!, "<Share data={[]} title='Chart'");
});

Deno.test('chart migration respects custom aliases and local pins, and reports each ambiguous data shape', () => {
  const source = `import { Chart } from '@app/design/chart.tsx';
import { ChartBlock } from '@ui/chart-block.tsx';
import { Donut } from './vendor/donut.tsx';
const Ranking = 1;
const example = "<ChartBlock data={rows} />";
const view = <>
  <Chart data={rows} series={series} title='Two measures' />
  <Chart data={weeks} series={[{ label: 'A' }, { label: 'B' }]} title='Week' />
  <ChartBlock {...props} />
  <ChartBlock data={data} />
  <Donut data={rows} />
</>;`;
  const files = new Map([
    ['components.json', '{"aliases":{"ui":"design"}}'],
    ['deno.json', '{"imports":{"@netscript/charts":"./vendor/charts.ts"}}'],
    ['app.tsx', source],
  ]);
  const migrated = chartsCodemod.migrate({ files, workspace: new Map() });
  assertEquals(migrated.diagnostics, []);
  assertEquals([...migrated.files.keys()], ['app.tsx']);
  assertEquals(migrated.notes.map((n) => n.split(':')[1]), ['7', '8', '9']);
  const after = migrated.files.get('app.tsx')!;
  assertStringIncludes(after, 'import { Ranking as ChartRanking }');
  assertStringIncludes(after, '<ChartRanking data={data}');
  assertStringIncludes(after, '<Donut data={rows} />');
  assertStringIncludes(after, '"<ChartBlock data={rows} />"');
});

Deno.test('chart migration rejects unreadable configuration before writing', () => {
  const files = new Map([['deno.json', '{']]);
  const migrated = chartsCodemod.migrate({ files, workspace: new Map() });
  assertEquals(migrated.diagnostics.length, 1);
  assertStringIncludes(migrated.diagnostics[0], 'deno.json');
});
