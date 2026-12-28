import { join } from '@std/path';

const [projectRoot, repoRoot, engine = 'postgres', target = 'main'] = Deno.args;
if (!projectRoot || !repoRoot) throw new Error('project root and repository root are required');
if (Deno.build.os !== 'linux') throw new Error('TTY migration fixture requires Linux script(1)');

const workspace = join(projectRoot, 'database', engine);
const spaceDir = join(workspace, 'spaces', 'app');
const schemaPath = join(spaceDir, 'schema.ts');
const migrationsPath = join(spaceDir, 'migrations');
const snapshotPath = join(spaceDir, 'snapshot.json');
const cli = join(repoRoot, 'packages', 'cli', 'bin', 'netscript-dev.ts');

function columnExpr(columnName: string): string {
  switch (engine) {
    case 'sqlite':
    case 'turso':
      return `text('${columnName}')`;
    case 'mssql':
      return `nvarchar('${columnName}', { length: 255 })`;
    default:
      return `varchar('${columnName}', { length: 255 })`;
  }
}

await mutateSchema(`w2HeadlessProof: ${columnExpr('w2_headless_proof')},`);
const headlessBefore = await migrations();
const headlessGen = await runCli([
  'db',
  'generate',
  '--project-root',
  projectRoot,
  '--db',
  target,
  '--name',
  'w2_headless',
]);
const headlessAdded = assertGeneratedArtifact(
  'headless',
  headlessGen,
  headlessBefore,
  await migrations(),
  'w2_headless',
);
const headlessMigrate = await runCli([
  'db',
  'migrate',
  '--project-root',
  projectRoot,
  '--db',
  target,
]);
if (headlessMigrate.code !== 0) {
  throw new Error(
    `headless migrate failed: ${headlessMigrate.stderr || headlessMigrate.stdout}`,
  );
}

await mutateSchema(`w2TtyProof: ${columnExpr('w2_tty_proof')},`);
const ttyBefore = await migrations();
const ttyCommand = [
  'deno',
  'run',
  '-A',
  cli,
  'db',
  'generate',
  '--project-root',
  projectRoot,
  '--db',
  target,
  '--name',
  'w2_tty',
]
  .map(shellQuote).join(' ');
const ttyGen = await run('script', ['-qec', ttyCommand, '/dev/null'], projectRoot);
const ttyAdded = assertGeneratedArtifact(
  'TTY',
  ttyGen,
  ttyBefore,
  await migrations(),
  'w2_tty',
);
const ttyMigrate = await runCli([
  'db',
  'migrate',
  '--project-root',
  projectRoot,
  '--db',
  target,
]);
if (ttyMigrate.code !== 0) {
  throw new Error(`TTY migrate failed: ${ttyMigrate.stderr || ttyMigrate.stdout}`);
}

const deployBefore = await migrations();
const deploy = await runCli(['db', 'deploy', '--project-root', projectRoot, '--db', target]);
if (deploy.code !== 0) {
  throw new Error(`deploy-only control failed: ${deploy.stderr || deploy.stdout}`);
}
assertSameArtifacts('deploy-only', deployBefore, await migrations());

const noChangeBefore = await migrations();
const snapshotBefore = await Deno.readTextFile(snapshotPath);
const noChange = await runCli([
  'db',
  'generate',
  '--project-root',
  projectRoot,
  '--db',
  target,
  '--name',
  'w2_no_change',
]);
if (noChange.code !== 0) {
  throw new Error(`no-change generate failed: ${noChange.stderr || noChange.stdout}`);
}
assertSameArtifacts('no-change', noChangeBefore, await migrations());
if (await Deno.readTextFile(snapshotPath) !== snapshotBefore) {
  throw new Error('no-change generate rewrote snapshot.json unexpectedly');
}

const checkLive = await runCli([
  'db',
  'check',
  '--live',
  '--project-root',
  projectRoot,
  '--db',
  target,
]);
if (checkLive.code !== 0) {
  throw new Error(`live drift check failed: ${checkLive.stderr || checkLive.stdout}`);
}

const status = await runCli(['db', 'status', '--project-root', projectRoot, '--db', target]);
if (status.code !== 0) {
  throw new Error(`database applied-state inspection failed: ${status.stderr || status.stdout}`);
}
console.info(
  `migration artifact fixture passed: headless=${headlessAdded} tty=${ttyAdded}; live check & status verified`,
);

async function mutateSchema(columnDefinition: string): Promise<void> {
  const schema = await Deno.readTextFile(schemaPath);
  const marker = '  status: ';
  const idx = schema.indexOf(marker);
  if (idx < 0) throw new Error(`generated Drizzle schema omitted ${marker}`);
  const lineEnd = schema.indexOf('\n', idx);
  if (lineEnd < 0) throw new Error('generated Drizzle schema missing newline after status column');
  await Deno.writeTextFile(
    schemaPath,
    `${schema.slice(0, lineEnd + 1)}  ${columnDefinition}\n${schema.slice(lineEnd + 1)}`,
  );
}

async function migrations(): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(migrationsPath)) {
    if (!entry.isDirectory) continue;
    try {
      if ((await Deno.stat(join(migrationsPath, entry.name, 'migration.sql'))).isFile) {
        names.push(entry.name);
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return names.sort();
}

function assertGeneratedArtifact(
  label: string,
  result: Result,
  before: string[],
  after: string[],
  expectedNameToken: string,
): string {
  if (result.code !== 0) {
    throw new Error(`${label} generate failed: ${result.stderr || result.stdout}`);
  }
  const added = created(before, after);
  if (added.length !== 1) {
    throw new Error(`${label} generate created ${added.length} artifacts: ${added.join(',')}`);
  }
  if (!added[0].includes(expectedNameToken)) {
    throw new Error(
      `${label} generate artifact "${
        added[0]
      }" did not preserve requested --name "${expectedNameToken}"`,
    );
  }
  return added[0];
}

function assertSameArtifacts(label: string, before: string[], after: string[]): void {
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error(`${label} control changed migration files`);
  }
}

function created(before: string[], after: string[]): string[] {
  return after.filter((name) => !before.includes(name));
}

function runCli(args: string[]): Promise<Result> {
  return run('deno', ['run', '-A', cli, ...args], projectRoot);
}

interface Result {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(command: string, args: string[], cwd: string): Promise<Result> {
  const output = await new Deno.Command(command, { args, cwd, stdout: 'piped', stderr: 'piped' })
    .output();
  return {
    code: output.code,
    stdout: new TextDecoder().decode(output.stdout),
    stderr: new TextDecoder().decode(output.stderr),
  };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
