import { assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import {
  documentPackage,
  type SurfaceSource,
} from '../../../.llm/tools/docs/generate-export-surface-corpus.ts';
import type { CliCommand } from '../../../.llm/tools/docs/cli-command-tree.ts';
import { writeLlmsIndex } from '../content/agent-files.ts';
import { writeCopy } from '../content/copies.ts';
import { Problems } from '../content/problems.ts';
import { cached, SourceHashes } from '../reference/cache.ts';
import { checkUses } from '../reference/check-uses.ts';
import { readCommands } from '../reference/commands.ts';
import { moduleKey, readModules } from '../reference/modules.ts';
import { modulePage, referencePages } from '../reference/pages.ts';
import { reportPackages, writeReport } from '../reference/report.ts';
import { withReference } from '../reference/site.ts';
import { generatedPages } from '../tasks/agent-files.ts';
import type { ModuleRecord } from '../reference/types.ts';
import { read } from './read-site.ts';

const JOBS = `/**
 * Defines jobs.
 *
 * @module
 */

/** Options of a job. */
export interface JobOptions {
  /** How often the job runs again. */
  readonly retries?: number;
  /** Queue of the job. */
  readonly queue: string | undefined;
}

/**
 * Define a job.
 *
 * @param name - Name in the logs.
 * @param options - How the job runs.
 * @returns The name.
 * @throws {TypeError} When the name is empty.
 * @example
 * \`\`\`ts
 * defineJob('a');
 * \`\`\`
 */
export function defineJob<T extends string>(
  name: T,
  { retries = 3 }: JobOptions = { queue: undefined },
): T {
  if (!name) throw new TypeError(String(retries));
  return name;
}

/** A state. */
export type State = 'ready' | 'done';

export const limit: number = 2;
`;

async function readFixture(): Promise<readonly ModuleRecord[]> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-docs-reference-' });
  try {
    await Deno.writeTextFile(join(root, 'jobs.ts'), JOBS);
    await Deno.writeTextFile(
      join(root, 'mod.ts'),
      "export { defineJob, type JobOptions } from './jobs.ts';\n",
    );
    const sources = ['jobs', 'mod'].map((name): SurfaceSource => ({
      packageName: '@netscript/jobs',
      packageVersion: '1.2.3',
      subpath: name === 'mod' ? '.' : `./${name}`,
      entrypoint: join(root, `${name}.ts`),
    }));
    return readModules(sources, await documentPackage(root, sources), root, () => JOBS);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const modules = await readFixture();
const [jobs, main] = modules;
const named = (name: string) => jobs.names.find((record) => record.name === name)!;

Deno.test('a module record has each export with its signature, options, defaults and errors', () => {
  assertEquals([jobs.specifier, jobs.key], ['@netscript/jobs/jobs', 'reference/jobs/jobs']);
  assertEquals([main.specifier, main.key], ['@netscript/jobs', 'reference/jobs']);
  assertEquals(moduleKey('@netscript/jobs', './check.ts'), 'reference/jobs/check');
  assertEquals(moduleKey('@netscript/jobs', './a.json'), 'reference/jobs/a-json');
  assertEquals(jobs.description, 'Defines jobs.');
  const { forms: [form], ...job } = named('defineJob');
  assertEquals(job.kind, 'function');
  assertEquals(job.source, {
    file: 'jobs.ts',
    line: JOBS.split('\n').findIndex((line) => line.startsWith('export function')) + 1,
  });
  assertEquals(job.examples, ["```ts\ndefineJob('a');\n```"]);
  assertStringIncludes(form.signature, 'defineJob<T extends string>(');
  assertEquals(
    form.parameters.map(({ name, required, description }) => [
      name,
      required,
      description,
    ]),
    [['name', true, 'Name in the logs.'], ['options', false, 'How the job runs.']],
  );
  assertEquals(
    form.options[0].fields.map(({ name, required, default: value }) => [
      name,
      required,
      value,
    ]),
    [['retries', false, '3'], ['queue', true, undefined]],
  );
  assertEquals(form.errors, [{ type: 'TypeError', description: 'When the name is empty.' }]);
  assertEquals(form.returns, { type: 'T', description: 'The name.' });
  assertStringIncludes(named('State').forms[0].signature, "'ready' | 'done'");
});

Deno.test('a name that a module exports again keeps its description and its place', () => {
  assertEquals(main.names, [named('defineJob'), named('JobOptions')]);
});

Deno.test('the report counts the names without a description for each package', () => {
  const [report, ...others] = reportPackages(modules);
  assertEquals(others, []);
  assertEquals(report.withoutDescription.length, 1);
  assertStringIncludes(writeReport([report]), '@netscript/jobs');
});

const COMMANDS = readCommands(readable('netscript', [
  readable('db', [readable('reset', [])]),
  readable('ui:add', []),
]));

function readable(name: string, children: readonly CliCommand[]): CliCommand {
  return {
    getName: () => name,
    getDescription: () => `Run ${name}`,
    getUsage: () => '<name:string> [...tags:string]',
    getAliases: () => [],
    getArguments: () => [{ name: 'name', type: 'string' }],
    getOptions: () => [{
      name: 'port',
      description: 'Port of the service',
      flags: ['-p', '--port'],
      typeDefinition: '<port:number>',
      default: 8000,
      args: [{ type: 'number' }],
    }, {
      name: 'root',
      description: 'Folder of the project',
      flags: ['--root'],
      default: () => '/home',
      args: [{ type: 'string' }],
    }],
    getExamples: () => [],
    getCommands: () => children,
  };
}

Deno.test('a command record has the address, the usage and the defaults from the definition', () => {
  assertEquals(COMMANDS.map(({ command, key }) => [command, key]), [
    ['netscript db', 'reference/cli/db'],
    ['netscript db reset', 'reference/cli/db-reset'],
    ['netscript ui:add', 'reference/cli/ui-add'],
  ]);
  const [, reset] = COMMANDS;
  assertEquals(reset.usage, 'netscript db reset <name> [...tags]');
  assertEquals(reset.options.map(({ flags, default: value }) => [flags, value]), [
    ['-p, --port <port>', '8000'],
    ['--root', undefined],
  ]);
});

Deno.test('a generated page has its facts and links to the written pages that use the module', async () => {
  const written = await read({ 'guides/jobs.md': page('@netscript/jobs/jobs#defineJob') });
  const pages = referencePages({ modules, commands: COMMANDS }, {
    baseUrl: written.baseUrl,
    sourceUrl: 'https://example.com/source/',
    pages: written.pages,
  });
  assertEquals(pages.map(({ key }) => key), [
    ...modules.map(({ key }) => key),
    ...COMMANDS.map(({ key }) => key),
  ]);
  const copy = writeCopy(pages[0], written.baseUrl);
  for (
    const fact of [
      '# @netscript/jobs/jobs\n',
      'defineJob<T extends string>(',
      'How often the job runs again.',
      'When the name is empty.',
      "defineJob('a');",
      'https://example.com/source/jobs.ts',
      '(https://example.com/docs/preview/guides/jobs/)',
    ]
  ) assertStringIncludes(copy, fact);
  const commandCopy = writeCopy(pages.find(({ key }) => key === 'reference/cli/db-reset')!, BASE);
  assertStringIncludes(commandCopy, 'netscript db reset <name> [...tags]');
  assertStringIncludes(commandCopy, '| `-p, --port <port>` | `8000` | Port of the service');
  const parentCopy = writeCopy(pages.find(({ key }) => key === 'reference/cli/db')!, BASE);
  assertStringIncludes(
    parentCopy,
    `[\`netscript db reset\`](${BASE}reference/cli/db-reset/)`,
  );
});

Deno.test('JSON modules emit a valid JSON import attribute and identifier', () => {
  const jsonModule: ModuleRecord = {
    package: '@netscript/fresh-ui',
    specifier: '@netscript/fresh-ui/contracts.json',
    key: 'reference/fresh-ui/contracts-json',
    description: 'Component contracts.',
    source: { file: 'packages/fresh-ui/contracts.json', line: 1 },
    names: [{
      name: 'default',
      kind: 'variable',
      description: 'Contracts JSON.',
      source: { file: 'packages/fresh-ui/contracts.json', line: 1 },
      forms: [{
        signature: 'const contracts: object;',
        parameters: [],
        options: [],
        members: [],
        errors: [],
      }],
      examples: [],
    }],
  };
  const copy = writeCopy(
    modulePage(jsonModule, {
      baseUrl: BASE,
      sourceUrl: 'https://example.com/source/',
      pages: [],
    }),
    BASE,
  );
  assertStringIncludes(
    copy,
    "import contracts from '@netscript/fresh-ui/contracts.json' with { type: 'json' };",
  );
  assertEquals(copy.includes('contracts.json }'), false);
});

Deno.test('generatedPages keeps records sharing a written address under /exports', async () => {
  const written = await read({ 'reference/jobs/jobs.md': page('@netscript/jobs/jobs#defineJob') });
  const pages = generatedPages(written, { modules, commands: COMMANDS, refreshed: 0 });
  const full = pages.find(({ key }) => key === 'reference/jobs/jobs/exports');
  assertEquals(full?.frontMatter.title, '@netscript/jobs/jobs (all exports)');
});

const BASE = 'https://example.com/docs/preview/';

function page(symbol: string, command = 'netscript db reset --port 1'): string {
  return `---
type: guide
title: Run a job
status: shipped
task: Run a job
when: A request is too short
symbols: ["${symbol}"]
commands: ["${command}"]
touches:
  - { path: workers/jobs/send.ts, ownership: yours }
---
`;
}

Deno.test('front matter that names a missing symbol or command is an error with its line', async () => {
  const messages = async (symbol: string, command?: string): Promise<string> => {
    const { pages } = await read({ 'guides/jobs.md': page(symbol, command) });
    const problems = new Problems();
    checkUses(pages, { modules, commands: COMMANDS }, () => 7, problems);
    try {
      problems.stopIfAny();
      return '';
    } catch (error) {
      return String(error);
    }
  };
  assertEquals(await messages('@netscript/jobs/jobs#defineJob'), '');
  assertEquals(await messages('@netscript/jobs/jobs#defineJob', 'deno task dev'), '');
  const place = 'docs/content/guides/jobs.md:7 ';
  assertStringIncludes(
    await messages('@netscript/jobs/jobs#defineTask'),
    `${place}The module "@netscript/jobs/jobs" has no export "defineTask".`,
  );
  assertStringIncludes(
    await messages('@netscript/tasks#defineJob'),
    `${place}The symbol "@netscript/tasks#defineJob" names no published module.`,
  );
  assertStringIncludes(
    await messages('@netscript/jobs/jobs#defineJob', 'netscript database reset'),
    `${place}The CLI has no command "netscript database reset".`,
  );
});

Deno.test('a record is read again when its package or a package that it imports changes', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-docs-cache-' });
  const write = async (path: string, text: string) => {
    await Deno.mkdir(join(root, path, '..'), { recursive: true });
    await Deno.writeTextFile(join(root, path), text);
  };
  const hash = async (name: string) => await (await SourceHashes.open(root)).of(name);
  try {
    for (
      const name of [
        'cli-command-tree',
        'export-corpus-doc-command',
        'generate-export-surface-corpus',
      ]
    ) {
      await write(`.llm/tools/docs/${name}.ts`, '');
    }
    await write('deno.lock', '{}');
    await Deno.mkdir(join(root, 'plugins'));
    for (const name of ['a', 'b', 'c']) {
      await write(`packages/${name}/deno.json`, JSON.stringify({ name: `@netscript/${name}` }));
      await write(`packages/${name}/mod.ts`, `export const ${name} = 1;`);
    }
    await write('packages/a/mod.ts', "export { b } from '@netscript/b/sub';");
    const [a, c] = [await hash('@netscript/a'), await hash('@netscript/c')];
    assertEquals(await hash('@netscript/a'), a);
    await write('packages/b/tests/b_test.ts', 'a test changes no record');
    assertEquals(await hash('@netscript/a'), a);
    await write('packages/b/mod.ts', 'export const b = 2;');
    assertEquals(await hash('@netscript/a') === a, false);
    assertEquals(await hash('@netscript/c'), c);

    let reads = 0;
    const load = (key: string) =>
      cached(join(root, 'cache'), '@netscript/a', key, () => Promise.resolve(++reads));
    assertEquals(await load('one'), { value: 1, hit: false });
    assertEquals(await load('one'), { value: 1, hit: true });
    assertEquals(await load('two'), { value: 2, hit: false });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('a written command keeps its address and the full record has a separate page', async () => {
  const site = await read({ 'reference/cli/db-reset.md': page('@netscript/jobs/jobs#defineJob') });
  const pages = generatedPages(site, { modules, commands: COMMANDS, refreshed: 0 });
  const generated = pages.find((p) => p.key === 'reference/cli/db-reset/generated');
  assertEquals(Boolean(generated), true);
  const next = generated!.blocks.find((block) => block.role === 'next');
  assertEquals(
    next?.part && 'related' in next.part ? next.part.related.map(({ url }) => url) : [],
    ['/docs/preview/reference/cli/db-reset/'],
  );
  const parent = pages.find((p) => p.key === 'reference/cli/db')!;
  assertStringIncludes(writeCopy(parent, BASE), BASE + 'reference/cli/db-reset/)');
});

Deno.test('withReference separates @netscript/cli modules from CLI commands', async () => {
  const site = await read({ 'reference/cli/db-reset.md': page('@netscript/jobs/jobs#defineJob') });
  const cliModule: ModuleRecord = {
    package: '@netscript/cli',
    specifier: '@netscript/cli/testing',
    key: 'reference/cli/testing',
    description: 'CLI test helpers.',
    source: { file: 'packages/cli/src/testing.ts', line: 1 },
    names: [],
  };
  const generated = generatedPages(site, {
    modules: [...modules, cliModule],
    commands: COMMANDS,
    refreshed: 0,
  });
  const combined = withReference(
    { ...site, contents: [{ title: 'Reference', groups: [] }] },
    generated,
    'https://example.com/source/',
  );
  const reference = combined.contents.find((section) => section.title === 'Reference')!;
  const cliCommands = reference.groups.find((group) => group.title === 'CLI')!;
  const cliModules = reference.groups.find((group) => group.title === '@netscript/cli')!;
  assertEquals(
    cliCommands.pages.some(({ key }) => key === 'reference/cli/testing'),
    false,
  );
  assertEquals(
    cliModules.pages.map(({ key }) => key),
    ['reference/cli/testing'],
  );
  const index = writeLlmsIndex({
    baseUrl: BASE,
    version: '1.0.0',
    pages: [],
    reference: [{
      key: 'design-system/components',
      file: 'packages/fresh-ui/registry.json',
      replaces: [],
      frontMatter: {
        type: 'reference',
        title: 'Components',
        status: 'shipped',
        task: 'Browse the Fresh UI components',
        when: 'You want to choose a component',
        symbols: [],
        commands: [],
      },
      blocks: [],
    }],
  });
  assertStringIncludes(index, '## Components\n\nYou want to browse or use a Fresh UI component:');
});
