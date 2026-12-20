/**
 * Build the checked-in, independently compressed pages shipped by the CLI.
 *
 * Normal repository generation reads the rendered Markdown twins in `docs/site/_site`. The legacy
 * external-bundle input remains supported for release tooling. API docs are deliberately excluded:
 * `agent init --with-docs` regenerates them from the exact packages in the initialized project.
 */

import { dirname, fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';
import {
  AGENT_DOCS_PAGE_CARRIER,
  isSiteGeneratedAgentDocsEntry,
  readAgentDocsPages,
  renderAgentDocsPages,
} from './agent-docs-page-carrier.ts';
import { DOCS_ROOT_HELP, type DocsRoot, takeDocsRoot } from './docs-root.ts';

const REPO_ROOT = resolve(dirname(fromFileUrl(import.meta.url)), '../../..');
const OUTPUT_ROOT = join(REPO_ROOT, '.llm', 'assets', 'agent-docs');
const PROSE_PATH = join(REPO_ROOT, AGENT_DOCS_PAGE_CARRIER);
const PROVENANCE_PATH = join(OUTPUT_ROOT, 'provenance.json');
const SITE_POLICY = 'docs/site/_plugins/llms-policy.ts';
const PUBLISHED_POLICY = 'packages/mcp/src/infrastructure/docs/llms-policy.generated.ts';

/** The order and the text of the full corpus. The module has no imports of its own. */
interface LlmsPolicy {
  readonly DOCS_SITE_LOCATION: string;
  readonly buildLlmsFull: (
    pages: readonly { readonly url: string; readonly markdown: string }[],
    origin: URL,
    version: string,
  ) => string;
}

/** The MCP package has a copy of the policy, so the new pages need no file of the old site. */
function loadPolicy(docsRoot: DocsRoot = 'docs/site'): Promise<LlmsPolicy> {
  const path = docsRoot === 'docs/site' ? SITE_POLICY : PUBLISHED_POLICY;
  return import(new URL(`../../../${path}`, import.meta.url).href);
}

interface AgentDocsProseCorpus {
  readonly schemaVersion: 1;
  readonly files: Readonly<Record<string, string>>;
}

/** Stable metadata supplied when rebuilding the site-derived portion of the corpus. */
export interface AgentDocsSiteMetadata {
  readonly version: string;
  readonly sourceCommit?: string;
  readonly extractionTimestamp?: string;
  readonly preservedCorpusPath?: string;
  /** Folder of the pages that the site was built from. The default is `docs/site`. */
  readonly docsRoot?: DocsRoot;
}

/** Generation report; only schema and version are written to the deterministic sidecar. */
export interface AgentDocsProseProvenance {
  readonly schemaVersion: 1;
  readonly version: string;
  readonly sourceCommit?: string;
  readonly extractionTimestamp?: string;
  readonly files: readonly string[];
  readonly uncompressedBytes: number;
  readonly compressedBytes: number;
  readonly sha256: string;
}

/** Semantic freshness result for a checked-in agent-docs prose corpus. */
export interface AgentDocsProseFreshness {
  readonly fresh: boolean;
  readonly stalePaths: readonly string[];
  readonly provenance: AgentDocsProseProvenance;
}

async function collectFiles(root: string, directory = root): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(directory)) {
    const path = join(directory, entry.name);
    if (entry.isDirectory) files.push(...await collectFiles(root, path));
    else if (entry.isFile) files.push(relative(root, path).replaceAll('\\', '/'));
  }
  return files;
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const copied = new Uint8Array(bytes.byteLength);
  copied.set(bytes);
  const stream = new Blob([copied.buffer]).stream().pipeThrough(
    new DecompressionStream('gzip'),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readCorpus(path: string, version: string): Promise<AgentDocsProseCorpus> {
  if (!path.endsWith('.gz')) {
    return { schemaVersion: 1, files: await readAgentDocsPages(path, version) };
  }
  const decoded = new TextDecoder().decode(await gunzip(await Deno.readFile(path)));
  return JSON.parse(decoded) as AgentDocsProseCorpus;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  return hex(await crypto.subtle.digest('SHA-256', copy.buffer));
}

function canonicalCorpus(contents: Readonly<Record<string, string>>): {
  readonly files: readonly string[];
  readonly encoded: Uint8Array;
} {
  const files = Object.keys(contents).sort();
  const orderedContents: Record<string, string> = {};
  for (const path of files) orderedContents[path] = contents[path];
  return {
    files,
    encoded: new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, files: orderedContents })),
  };
}

function carrierPath(outputRoot: string): string {
  return outputRoot === OUTPUT_ROOT
    ? PROSE_PATH
    : join(outputRoot, 'agent-docs-prose.generated.ts');
}

async function writeCorpus(
  contents: Readonly<Record<string, string>>,
  metadata: AgentDocsSiteMetadata,
  outputRoot: string,
): Promise<AgentDocsProseProvenance> {
  const existing = await Deno.readTextFile(carrierPath(outputRoot)).catch(() => '');
  const source = await renderAgentDocsPages(contents, existing);
  const provenance = { schemaVersion: 1 as const, version: metadata.version };
  await Deno.mkdir(outputRoot, { recursive: true });
  await Deno.writeTextFile(carrierPath(outputRoot), source);
  await Deno.writeTextFile(
    join(outputRoot, 'provenance.json'),
    `${JSON.stringify(provenance, null, 2)}\n`,
  );
  const { files, encoded } = canonicalCorpus(contents);
  return {
    ...provenance,
    files,
    uncompressedBytes: encoded.byteLength,
    compressedBytes: new TextEncoder().encode(source).byteLength,
    sha256: await sha256(encoded),
  };
}

async function checkCorpus(
  contents: Readonly<Record<string, string>>,
  metadata: AgentDocsSiteMetadata,
  outputRoot: string,
): Promise<AgentDocsProseFreshness> {
  const existing = await Deno.readTextFile(carrierPath(outputRoot)).catch(() => '');
  const source = await renderAgentDocsPages(contents, existing);
  const stalePaths: string[] = [];
  if (await Deno.readTextFile(carrierPath(outputRoot)).catch(() => '') !== source) {
    stalePaths.push('agent-docs-prose.generated.ts');
  }
  const sidecar = `${JSON.stringify({ schemaVersion: 1, version: metadata.version }, null, 2)}\n`;
  if (await Deno.readTextFile(join(outputRoot, 'provenance.json')).catch(() => '') !== sidecar) {
    stalePaths.push('provenance.json');
  }
  const { files, encoded } = canonicalCorpus(contents);
  const provenance = {
    schemaVersion: 1 as const,
    version: metadata.version,
    files,
    uncompressedBytes: encoded.byteLength,
    compressedBytes: new TextEncoder().encode(source).byteLength,
    sha256: await sha256(encoded),
  };
  return { fresh: stalePaths.length === 0, stalePaths, provenance };
}

function manifestValue(manifest: string, label: string): string {
  const row = manifest.split(/\r?\n/).find((line) => line.startsWith(`| ${label} |`));
  const value = row?.split('|')[2]?.trim();
  if (!value) throw new Error(`External docs MANIFEST.md is missing ${label}`);
  return value.replaceAll('`', '').split(/\s+/)[0];
}

async function siteFullCorpus(
  contents: Readonly<Record<string, string>>,
  { version, docsRoot }: AgentDocsSiteMetadata,
): Promise<string> {
  const { buildLlmsFull, DOCS_SITE_LOCATION } = await loadPolicy(docsRoot);
  return buildLlmsFull(
    Object.keys(contents).filter((path) => path.startsWith('pages/')).map((path) => ({
      url: '/' + path.slice('pages/'.length).replace(/index\.md$/, ''),
      markdown: contents[path],
    })),
    new URL(DOCS_SITE_LOCATION),
    version,
  );
}

/** Publish the site's pure composition source without a runtime dependency on the site tree. */
async function syncCompositionPolicy(check: boolean): Promise<void> {
  const source = await Deno.readTextFile(join(REPO_ROOT, SITE_POLICY));
  const expected = `// @generated from ${SITE_POLICY} by gen:agent-docs-prose.\n` + source;
  const output = join(REPO_ROOT, PUBLISHED_POLICY);
  if (check) {
    if (await Deno.readTextFile(output).catch(() => '') !== expected) {
      throw new Error('CLI llms composition policy is stale; run deno task gen:agent-docs-prose');
    }
  } else await Deno.writeTextFile(output, expected);
}

/** Refresh the checked-in compressed prose source from an external docs bundle. */
export async function buildAgentDocsProse(
  bundleRoot: string,
  outputRoot: string = OUTPUT_ROOT,
): Promise<AgentDocsProseProvenance> {
  const root = resolve(bundleRoot);
  const allFiles = await collectFiles(root);
  const files = allFiles.filter((path) =>
    isSiteGeneratedAgentDocsEntry(path) ||
    path.startsWith('context/')
  ).sort();
  if (!files.includes('llms.txt') || !files.includes('llms-full.txt')) {
    throw new Error('External docs bundle must contain llms.txt and llms-full.txt');
  }
  const contents: Record<string, string> = {};
  for (const path of files) contents[path] = await Deno.readTextFile(join(root, path));
  if (!/^## Task router$/m.test(contents['llms.txt'])) {
    throw new Error('External docs bundle does not contain the #1068 task router in llms.txt');
  }

  const externalManifest = await Deno.readTextFile(join(root, 'MANIFEST.md'));
  const version = manifestValue(externalManifest, 'Framework version');
  const sourceCommit = manifestValue(externalManifest, 'Extracted from commit');
  const extractionTimestamp = manifestValue(externalManifest, 'Extraction timestamp');
  return await writeCorpus(contents, {
    version,
    sourceCommit,
    extractionTimestamp,
  }, outputRoot);
}

/** Read the rendered pages, and keep the corpus members that another tool owns. */
async function readSiteContents(
  siteRoot: string,
  metadata: AgentDocsSiteMetadata,
): Promise<Record<string, string>> {
  const root = resolve(siteRoot);
  const allFiles = await collectFiles(root);
  // The build of docs/content/ writes no llms-full.txt, because the corpus derives it.
  const required = metadata.docsRoot === 'docs/content' ? ['llms.txt'] : [
    'llms.txt',
    'llms-full.txt',
  ];
  if (!required.every((file) => allFiles.includes(file))) {
    throw new Error(`Rendered docs site must contain ${required.join(' and ')}`);
  }
  const preserved = await readCorpus(metadata.preservedCorpusPath ?? PROSE_PATH, metadata.version);
  const contents: Record<string, string> = {};
  for (const [path, content] of Object.entries(preserved.files)) {
    if (!isSiteGeneratedAgentDocsEntry(path)) {
      contents[path] = content;
    }
  }
  for (const file of required) contents[file] = await Deno.readTextFile(join(root, file));
  for (const path of allFiles.filter((path) => path === 'index.md' || path.endsWith('/index.md'))) {
    contents[`pages/${path}`] = await Deno.readTextFile(join(root, path));
  }
  if (!/^## Task router$/m.test(contents['llms.txt'])) {
    throw new Error('Rendered docs site does not contain the #1068 task router in llms.txt');
  }
  const full = await siteFullCorpus(contents, metadata);
  contents['llms-full.txt'] ??= full;
  if (full !== contents['llms-full.txt']) {
    throw new Error(
      'Derived full corpus does not match the rendered site; update the page composition policy',
    );
  }
  return contents;
}

/** Rebuild site-owned entries while retaining corpus members owned outside the site. */
export async function buildAgentDocsProseFromSite(
  siteRoot: string,
  metadata: AgentDocsSiteMetadata,
  outputRoot: string = OUTPUT_ROOT,
): Promise<AgentDocsProseProvenance> {
  return await writeCorpus(await readSiteContents(siteRoot, metadata), metadata, outputRoot);
}

/** Check site-derived corpus freshness by canonical content without mutating checked-in assets. */
export async function checkAgentDocsProseFromSite(
  siteRoot: string,
  metadata: AgentDocsSiteMetadata,
  outputRoot: string = OUTPUT_ROOT,
): Promise<AgentDocsProseFreshness> {
  return await checkCorpus(await readSiteContents(siteRoot, metadata), metadata, outputRoot);
}

if (import.meta.main) {
  const { docsRoot, rest: args } = takeDocsRoot(Deno.args);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      'Usage: build-agent-docs-bundle.ts (--bundle-dir <path> | --site-dir <path>) [--check]\n' +
        `${DOCS_ROOT_HELP}\n` +
        '  --out <folder>        Write the pages there and leave the packages unchanged',
    );
    Deno.exit(0);
  }
  const bundleIndex = args.indexOf('--bundle-dir');
  const siteIndex = args.indexOf('--site-dir');
  const bundleRoot = bundleIndex >= 0 ? args[bundleIndex + 1] : undefined;
  const siteRoot = siteIndex >= 0 ? args[siteIndex + 1] : undefined;
  if ((bundleRoot ? 1 : 0) + (siteRoot ? 1 : 0) !== 1) {
    throw new Error('exactly one of --bundle-dir <path> or --site-dir <path> is required');
  }
  const outIndex = args.indexOf('--out');
  const outputRoot = outIndex >= 0 ? resolve(args[outIndex + 1]) : OUTPUT_ROOT;
  const check = args.includes('--check');
  if (bundleRoot && check) {
    throw new Error('--check is only supported with --site-dir, not --bundle-dir.');
  }
  if (docsRoot === 'docs/content' && (!check || bundleRoot) && outputRoot === OUTPUT_ROOT) {
    throw new Error(
      '--docs-root docs/content requires an explicit --out <dir> separate from the production ' +
        'embedded package carrier until step 11.',
    );
  }
  if (docsRoot === 'docs/site') await syncCompositionPolicy(check);
  if (bundleRoot) {
    console.log(JSON.stringify(await buildAgentDocsProse(bundleRoot, outputRoot)));
  } else {
    const previous = JSON.parse(
      await Deno.readTextFile(PROVENANCE_PATH),
    ) as AgentDocsProseProvenance;
    const rootConfig = JSON.parse(
      await Deno.readTextFile(join(REPO_ROOT, 'deno.json')),
    ) as { readonly version?: string };
    const metadata = {
      version: check ? previous.version : (rootConfig.version ?? previous.version),
      docsRoot,
    };
    if (check) {
      const freshness = await checkAgentDocsProseFromSite(siteRoot!, metadata, outputRoot);
      console.log(JSON.stringify(freshness));
      if (!freshness.fresh) {
        throw new Error(`Agent docs prose is stale: ${freshness.stalePaths.join(', ')}`);
      }
    } else {
      console.log(
        JSON.stringify(await buildAgentDocsProseFromSite(siteRoot!, metadata, outputRoot)),
      );
    }
  }
}
