/**
 * Prepare the landing page. The compiler reads each code sample, so the page shows code that
 * works, with the types that an editor shows.
 */
import { join } from '@std/path';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { TOOL_NAMES } from '../../../packages/mcp/src/domain/tool-types.ts';
import {
  resolveWorkspaceSurface,
  type WorkspaceSurface,
} from '../../../.llm/tools/docs/snippet-workspace.ts';
import { importOf, readHover } from '../content/code/cards.ts';
import { encode, hash, hashFiles } from '../content/code/example-project.ts';
import { LanguageServer } from '../content/code/language-server.ts';
import { colourLines, type LineName } from '../content/code/lines.ts';
import { readNames } from '../content/code/names.ts';
import { formatSignature } from '../content/code/signature.ts';
import { measurements } from '../landing/benchmarks.ts';
import { readLines, readRegion, type Region } from '../landing/code.ts';
import comparison from '../landing/data/comparison.json' with { type: 'json' };
import { PROVIDERS, sampleFor } from '../landing/data/sign-in.ts';
import type { CodeLine, Counts, Landing, RenameError, TypeCard } from '../landing/model.ts';
import type { Reference } from '../reference/types.ts';
import { APP_ROOT, GENERATED_DIR, readRecords } from './app.ts';
import { listFunctions } from './landing-functions.ts';
import { readViews } from './landing-views.tsx';
import { wallScript, wallStyles } from './landing-wall.ts';
import { REPO_ROOT } from './options.ts';
import { minifyCss } from './styles.ts';

const SAMPLES_DIR = join(APP_ROOT, 'landing/samples');
const PUBLIC_DIR = join(APP_ROOT, 'static/landing-files');
const CHECK_DIR = join(GENERATED_DIR, 'landing');
/** A package has to declare the type of each export. The code of an app does not. */
const ISOLATED_DECLARATIONS = /^90\d\d$/;
/** The samples that use the field which the page renames, and the file with the contract. */
const RENAMED = ['invite.ts', 'client.ts'];
const CONTRACT = 'clients.ts';
const PROVIDER_SAMPLE = 'auth-oauth.ts';

interface Sample {
  readonly name: string;
  readonly source: string;
  readonly region?: Region;
}

/** What the build asks the compiler. */
export type Compiler = Pick<LanguageServer, 'diagnostics' | 'hover'>;

interface CheckedSamples {
  readonly lines: Readonly<Record<string, readonly CodeLine[]>>;
  readonly renameErrors: readonly RenameError[];
  readonly types: readonly TypeCard[];
}

/** Check the samples, and write what the browser loads later to `static/landing-files/`. */
export async function buildLanding({ modules }: Pick<Reference, 'modules'>): Promise<Landing> {
  const functions = listFunctions(modules);
  const [{ lines, renameErrors, types }, views, parts, wall, wallCss] = await Promise.all([
    checkSamples(),
    readViews(),
    countParts(),
    wallScript(),
    wallStyles(),
  ]);
  await Deno.mkdir(PUBLIC_DIR, { recursive: true });
  const write = (name: string, text: string) => Deno.writeTextFile(join(PUBLIC_DIR, name), text);
  await write('types.json', JSON.stringify(types));
  await write('functions.json', JSON.stringify(functions));
  await write('views.html', views.page);
  await write('wall.js', wall);
  await write('wall.css', wallCss);
  await write('link-preview.css', await linkPreviewStyles());
  await write('benchmarks.json', JSON.stringify(measurements));
  await write('comparison.json', JSON.stringify(comparison));
  return {
    counts: { ...parts, functions: functions.length },
    samples: lines,
    renameErrors,
    views: views.sources,
  };
}

/** The page gets the styles of the component, and its own ones after them, with their script. */
async function linkPreviewStyles(): Promise<string> {
  const files = [
    join(REPO_ROOT, 'packages/fresh-ui/registry/islands/link-preview.css'),
    join(APP_ROOT, 'landing/styles/link-preview.css'),
  ];
  return minifyCss((await Promise.all(files.map((file) => Deno.readTextFile(file)))).join('\n'));
}

/** Count what the registry has, so the text of the page is right after a release. */
async function countParts(): Promise<Omit<Counts, 'functions'>> {
  const file = join(REPO_ROOT, 'packages/fresh-ui/registry.json');
  const { items }: { items: readonly { type: string }[] } = JSON.parse(
    await Deno.readTextFile(file),
  );
  const count = (type: string) => items.filter((item) => item.type === `registry:${type}`).length;
  return {
    components: count('component'),
    blocks: count('block'),
    themes: TOKEN_PRESETS.length,
    tools: TOOL_NAMES.length,
  };
}

/** Ask the compiler, or read its answer when no sample and no package has changed since. */
async function checkSamples(): Promise<CheckedSamples> {
  const surface = await resolveWorkspaceSurface(REPO_ROOT, {});
  const sources = /\.(?:ts|tsx)$|deno\.json$/;
  const version = await hash([
    encode(JSON.stringify(surface)),
    await Deno.readFile(new URL(import.meta.url)),
    await Deno.readFile(join(APP_ROOT, 'landing/code.ts')),
    await Deno.readFile(join(APP_ROOT, 'landing/data/sign-in.ts')),
    await Deno.readFile(join(APP_ROOT, 'deno.json')),
    await Deno.readFile(join(REPO_ROOT, 'deno.lock')),
    ...(await Promise.all([
      hashFiles(join(APP_ROOT, 'landing/samples'), sources),
      hashFiles(join(APP_ROOT, 'content/code'), sources),
      hashFiles(join(REPO_ROOT, 'packages'), sources),
      hashFiles(join(REPO_ROOT, 'plugins'), sources),
    ])).map(encode),
  ]);
  const file = join(CHECK_DIR, 'checked.json');
  const known = await Deno.readTextFile(file).then(JSON.parse, () => undefined);
  if (known?.version === version) return known;
  const checked = await askCompiler(surface);
  await Deno.writeTextFile(file, JSON.stringify({ version, ...checked }));
  return checked;
}

async function askCompiler(surface: WorkspaceSurface): Promise<CheckedSamples> {
  const samples: Sample[] = [];
  for await (const { name } of Deno.readDir(SAMPLES_DIR)) {
    const source = await Deno.readTextFile(join(SAMPLES_DIR, name));
    samples.push({
      name,
      source,
      region: name === 'session.ts' ? undefined : readRegion(source, name),
    });
  }
  samples.sort((a, b) => a.name.localeCompare(b.name));
  // The page writes the other providers into this sample, so they have to compile too.
  const { source } = samples.find(({ name }) => name === PROVIDER_SAMPLE)!;
  for (const provider of PROVIDERS.slice(1)) {
    samples.push({ name: `auth-${provider.preset}.ts`, source: sampleFor(provider, source) });
  }

  // The compiler needs minutes to read the workspace, and seconds to read one map of its packages.
  const { compilerOptions } = JSON.parse(await Deno.readTextFile(join(APP_ROOT, 'deno.json')));
  const { imports, scopes, catalog } = surface;
  // The answer of an earlier build stands in this folder too, and the caller writes the new one.
  await Deno.remove(CHECK_DIR, { recursive: true }).catch(() => {});
  await Deno.mkdir(CHECK_DIR, { recursive: true });
  await Deno.copyFile(join(REPO_ROOT, 'deno.lock'), join(CHECK_DIR, 'deno.lock'));
  await Deno.writeTextFile(
    join(CHECK_DIR, 'deno.json'),
    JSON.stringify({ compilerOptions, imports, scopes, catalog }),
  );
  // A sample can import one that the server has not opened yet. It then reads the file.
  for (const { name, source } of samples) {
    await Deno.writeTextFile(join(CHECK_DIR, name), source);
  }
  await using server = await LanguageServer.start(CHECK_DIR);
  for (const { name, source } of samples) server.write(name, source);
  const { lines, types } = await readSamples(server, samples);
  return { lines, renameErrors: await renameField(server, samples), types };
}

/**
 * Read the errors of the samples, and then the type of each name in them.
 *
 * The compiler names the parts of a union in the order in which it first met them. So it gets one
 * question after the other, in the order of the samples, and each build shows the same cards.
 */
export async function readSamples(
  server: Compiler,
  samples: readonly Sample[],
): Promise<Pick<CheckedSamples, 'lines' | 'types'>> {
  await assertSamples(server, samples);
  const cards = new Cards();
  const lines: Record<string, CodeLine[]> = {};
  for (const sample of samples) {
    const { name, source, region } = sample;
    if (!region) continue;
    const names = await readTypes(server, sample, region, cards);
    lines[name] = readLines(source, region, name.endsWith('x'), names);
  }
  return { lines, types: cards.list };
}

/** Two names with the same card share it. */
class Cards {
  readonly list: TypeCard[] = [];
  readonly #known = new Map<string, number>();

  add(card: TypeCard): number {
    const key = JSON.stringify(card);
    const known = this.#known.get(key);
    if (known !== undefined) return known;
    const number = this.list.push(card) - 1;
    this.#known.set(key, number);
    return number;
  }
}

async function assertSamples(server: Compiler, samples: readonly Sample[]): Promise<void> {
  const found: string[] = [];
  for (const { name } of samples) {
    for (const { range, code, message } of await readErrors(server, name)) {
      found.push(`landing/samples/${name}:${range.start.line + 1} TS${code} ${message}`);
    }
  }
  if (found.length > 0) {
    throw new Error(
      `The code of the landing page does not compile. Correct each line below and build again.\n` +
        found.join('\n'),
    );
  }
}

async function readErrors(server: Compiler, name: string) {
  return (await server.diagnostics(name)).filter(({ severity, code }) =>
    severity === 1 && !ISOLATED_DECLARATIONS.test(`${code}`)
  );
}

async function readTypes(
  server: Compiler,
  { name, source }: Sample,
  { text, offset }: Region,
  cards: Cards,
): Promise<LineName[]> {
  const found: LineName[] = [];
  for (const { line, column, text: word } of readNames(text)) {
    const place = { line: line + offset, column, length: word.length };
    const hover = await server.hover(name, { line: place.line, character: column });
    const { signature, docs } = readHover(hover ?? '');
    // An import has no type of its own.
    if (!signature || signature.startsWith('import ')) continue;
    // The compiler adds the import below the type of an imported name.
    const type = signature.replace(/\nimport .*$/s, '');
    const from = type.startsWith('(alias)') ? importOf(source, word) : undefined;
    const card = cards.add({
      signature: colourLines(formatSignature(type).text, 'ts'),
      ...(docs ? { text: docs } : {}),
      ...(from && !from.startsWith('.') ? { from: from.replace(/^(?:npm|jsr):/, '') } : {}),
    });
    found.push({ ...place, card });
  }
  return found;
}

/** Rename `email` in the contract only, and read where the compiler reports the old name. */
async function renameField(
  server: LanguageServer,
  samples: readonly Sample[],
): Promise<RenameError[]> {
  const rename = (source: string) =>
    source.replaceAll('z.object({ email: z.email() })', 'z.object({ address: z.email() })');
  for (const { name, source } of samples) {
    if (name === CONTRACT || RENAMED.includes(name)) server.write(name, rename(source));
  }
  const errors: RenameError[] = [];
  for (const name of RENAMED) {
    const { region } = samples.find((sample) => sample.name === name)!;
    for (const { range: { start, end }, code, message } of await readErrors(server, name)) {
      if (end.line !== start.line) throw new Error(`An error in ${name} has more than one line.`);
      errors.push({
        sample: name,
        line: start.line - region!.offset,
        column: start.character,
        length: end.character - start.character,
        code: `TS${code}`,
        // The last line of a long message names the reason.
        message: message.split('\n').at(-1)!.trim(),
      });
    }
  }
  if (errors.length === 0) throw new Error('The compiler accepts the old name of the field.');
  return errors;
}

if (import.meta.main) {
  const started = performance.now();
  const landing = await buildLanding(await readRecords());
  await Deno.writeTextFile(join(APP_ROOT, '.generated/landing.json'), JSON.stringify(landing));
  console.log(landing.renameErrors, `${((performance.now() - started) / 1000).toFixed(1)} s`);
}
