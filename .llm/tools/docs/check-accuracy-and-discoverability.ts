import { takeDocsRoot } from './docs-root.ts';
import { type CliCommand, loadPublicCommandTree } from './cli-command-tree.ts';
import { checkResolvedPluginCaveats } from './plugin-caveat-policy.ts';
import { AGENT_DOCS_PAGE_CARRIER, readAgentDocsPages } from './agent-docs-page-carrier.ts';
import { SCAFFOLD_ASPIRE_INTEGRATIONS } from '../../../packages/cli/src/kernel/constants/scaffold/scaffold-aspire.ts';
import { SCAFFOLD_VERSIONS } from '../../../packages/cli/src/kernel/constants/scaffold/scaffold-versions.ts';
import { deriveDefaultAppName } from '../../../packages/cli/src/kernel/domain/scaffold/app-name.ts';
import {
  CACHE_FIRST_LOADER_DOC_PATHS,
  checkCacheFirstLoaderDocs,
} from './cache-first-loader-docs.ts';

/** Guards genuinely textual documentation policy against surface drift. */

const root = new URL('../../../', import.meta.url);

async function read(path: string, base: URL = root): Promise<string> {
  return await Deno.readTextFile(new URL(path, base));
}

function requireText(text: string, needle: string, location: string): void {
  if (!text.includes(needle)) {
    throw new Error(`${location}: missing required accuracy marker ${JSON.stringify(needle)}`);
  }
}

function forbidText(text: string, needle: string, location: string): void {
  if (text.includes(needle)) {
    throw new Error(`${location}: contains forbidden stale claim ${JSON.stringify(needle)}`);
  }
}

export const FORBIDDEN_GOLDEN_PATH_TERMS: readonly string[] = [
  'lib/api-clients.ts',
  '@contracts',
  '@/lib/',
];

const ASPIRE_SCAFFOLD_DOC_PINS = {
  sdk: SCAFFOLD_VERSIONS.ASPIRE_SDK,
  postgres: SCAFFOLD_ASPIRE_INTEGRATIONS.POSTGRES,
  javascript: SCAFFOLD_ASPIRE_INTEGRATIONS.JAVASCRIPT,
  browsers: SCAFFOLD_ASPIRE_INTEGRATIONS.BROWSERS,
} as const;

/** Keep the literal public scaffold sample and prose aligned with the live CLI pins. */
export function checkAspireScaffoldVersionDocs(
  explanation: string,
  deployLocal: string,
): void {
  const renderedSample = explanation.replaceAll('\\n', '\n').replaceAll('\\"', '"');
  const normalizedExplanation = explanation.replace(/\s+/g, ' ');
  const normalizedDeployLocal = deployLocal.replace(/\s+/g, ' ');

  requireText(
    renderedSample,
    `"sdk": {\n    "version": "${ASPIRE_SCAFFOLD_DOC_PINS.sdk}"\n  }`,
    'docs/site/explanation/aspire.md',
  );
  for (
    const integration of [
      ASPIRE_SCAFFOLD_DOC_PINS.postgres,
      ASPIRE_SCAFFOLD_DOC_PINS.javascript,
      ASPIRE_SCAFFOLD_DOC_PINS.browsers,
    ]
  ) {
    requireText(
      renderedSample,
      `"${integration.PACKAGE_ID}": "${integration.VERSION}"`,
      'docs/site/explanation/aspire.md',
    );
  }
  requireText(
    normalizedExplanation,
    `The current <code>netscript init</code> scaffold emits <code>${ASPIRE_SCAFFOLD_DOC_PINS.sdk}</code>`,
    'docs/site/explanation/aspire.md',
  );
  requireText(
    normalizedDeployLocal,
    `The default scaffold pins the Aspire SDK to <code>${ASPIRE_SCAFFOLD_DOC_PINS.sdk}</code>`,
    'docs/site/orchestration-runtime/how-to/deploy-local-aspire.md',
  );
  forbidText(explanation, '13.4.6', 'docs/site/explanation/aspire.md');
  forbidText(explanation, '13.5.3', 'docs/site/explanation/aspire.md');
  forbidText(
    deployLocal,
    '13.4.6',
    'docs/site/orchestration-runtime/how-to/deploy-local-aspire.md',
  );
  forbidText(
    deployLocal,
    '13.5.3',
    'docs/site/orchestration-runtime/how-to/deploy-local-aspire.md',
  );
}

const DETACHED_START_PAGE = 'docs/site/orchestration-runtime/how-to/detached-start-agents-ci.md';

/**
 * #1642: headless automation must discover the dashboard endpoint from the canonical Aspire
 * inventory JSON, and must be told to treat it as a secret. Both halves are load-bearing — naming
 * the field without the redaction rule documents a way to leak a token into CI logs.
 */
export async function checkDetachedStartAccuracy(): Promise<void> {
  const page = await read(DETACHED_START_PAGE);
  for (
    const marker of [
      'aspire ps --format Json',
      'dashboardUrl',
      'Discovering the dashboard endpoint without printing its token',
      'Treat the value as a **secret**',
      'Never `echo` or `cat` the raw `aspire ps --format Json` output in CI.',
      'Never pass the URL as a command-line argument',
      "Disable shell tracing for the value's whole lifetime, not just its assignment.",
      'set +x                      # no-op when tracing is already off',
      'unset DASHBOARD_URL',
      'xtrace_was_on=; case $- in *x*) xtrace_was_on=1 ;; esac',
      'if [ -n "${xtrace_was_on:-}" ]; then set -x; fi',
      '${DASHBOARD_URL%%\\?*}',
    ]
  ) {
    requireText(page, marker, DETACHED_START_PAGE);
  }
  forbidText(page, '13.4.6', DETACHED_START_PAGE);
}

/** Apply the golden-path vocabulary policy to one source or shipped-corpus document. */
export function checkForbiddenGoldenPathTerms(text: string, location: string): void {
  for (const forbidden of FORBIDDEN_GOLDEN_PATH_TERMS) {
    forbidText(text, forbidden, location);
  }
}

export const ALLOWED_FRESH_ROOT_SYMBOLS: Set<string> = new Set([
  'CachedListEntryLike',
  'CacheEntryLike',
  'hasAllCacheEntries',
  'minCachedAt',
  'projectCachedItemFromList',
]);

const GOLDEN_PATH_QUERY_UTILS_PAGE = 'docs/site/reference/sdk/index.md';

/** The complete Markdown corpus accepted as public command documentation. */
export const COMMAND_REFERENCE_PATHS: readonly string[] = [
  'docs/site/reference/cli/commands.md',
  'docs/site/cli-reference.md',
];

/** Ratified roots and direct subcommands, including `ui:migrate charts` and Drizzle DB verbs. */
export const EXPECTED_PUBLIC_DIRECT_COMMAND_COUNT = 131;
/** Ratified UI preset flags are checked against the live tree as well as the reference prose. */
export const RATIFIED_UI_PRESET_OPTIONS = [
  { command: 'init', flag: '--preset' },
  { command: 'ui:apply', flag: '--preset' },
] as const;

export interface GoldenPathDocsResult {
  readonly pageCount: number;
  readonly queryUtilsPageCount: number;
}

export interface CommandReferenceResult {
  readonly auditedCount: number;
  readonly documentedCount: number;
  readonly recursiveCount: number;
  readonly missing: readonly string[];
}

/** Audit root/direct-child command coverage against the locked Markdown corpus. */
export function auditPublicCommandReference(
  recursiveCommandPaths: readonly string[],
  markdownSources: readonly string[],
): CommandReferenceResult {
  const catalogPaths = [
    ...new Set(recursiveCommandPaths.map((path) => path.trim()).filter(Boolean)),
  ]
    .sort();
  const rootPaths = catalogPaths.filter((path) => commandDepth(path) === 1);
  const directPaths = catalogPaths.filter((path) => commandDepth(path) === 2);
  const auditedPaths = [...rootPaths, ...directPaths].sort();
  const resolvedInvocations = markdownSources.flatMap((source) =>
    resolveDocumentedInvocations(source, catalogPaths)
  );
  const documented = new Set<string>();

  for (const rootPath of rootPaths) {
    if (
      markdownSources.some((source) => hasStructuralRootDeclaration(source, rootPath)) ||
      resolvedInvocations.includes(rootPath)
    ) {
      documented.add(rootPath);
    }
  }
  for (const directPath of directPaths) {
    if (
      resolvedInvocations.some((resolvedPath) =>
        resolvedPath === directPath || resolvedPath.startsWith(`${directPath} `)
      )
    ) {
      documented.add(directPath);
    }
  }

  const missing = auditedPaths
    .filter((path) => !documented.has(path))
    .map(renderCommandPath);
  return {
    auditedCount: auditedPaths.length,
    documentedCount: auditedPaths.length - missing.length,
    recursiveCount: catalogPaths.length,
    missing,
  };
}

/** Fail when the live command census or locked-corpus coverage drifts. */
export function checkPublicCommandReference(
  recursiveCommandPaths: readonly string[],
  markdownSources: readonly string[],
  expectedCount: number = EXPECTED_PUBLIC_DIRECT_COMMAND_COUNT,
): CommandReferenceResult {
  const result = auditPublicCommandReference(recursiveCommandPaths, markdownSources);
  if (result.auditedCount !== expectedCount) {
    const lead = result.missing.length > 0
      ? `; unratified command path(s): ${result.missing.join(', ')}`
      : `; audited paths: ${
        deriveAuditedPaths(recursiveCommandPaths).map(renderCommandPath).join(', ')
      }`;
    throw new Error(
      `public command census expected ${expectedCount}, got ${result.auditedCount}${lead}`,
    );
  }
  if (result.missing.length > 0) {
    throw new Error(
      `public command reference covers ${result.documentedCount}/${result.auditedCount}; missing ${
        result.missing.join(', ')
      }`,
    );
  }
  return result;
}

interface DocsPage {
  readonly path: string;
  readonly content: string;
}

/** Pages below a folder, without the folders whose name starts with `_`. */
async function readPages(dirPath: string, rootUrl: URL): Promise<readonly DocsPage[]> {
  const pages: DocsPage[] = [];
  async function walk(path: string): Promise<void> {
    for await (const entry of Deno.readDir(new URL(path, rootUrl))) {
      const fullPath = `${path}/${entry.name}`;
      if (entry.isDirectory) {
        if (!entry.name.startsWith('_')) await walk(fullPath);
      } else if (entry.isFile && /\.(?:md|vto)$/.test(entry.name)) {
        pages.push({ path: fullPath, content: await read(fullPath, rootUrl) });
      }
    }
  }
  await walk(dirPath);
  return pages;
}

function checkGoldenPathPage({ content, path }: DocsPage): void {
  checkForbiddenGoldenPathTerms(content, path);
  checkResolvedPluginCaveats(content, path);
  if (/apps\/[^/\s`]+\/client\.ts/.test(content)) {
    throw new Error(`${path}: apps/<app>/client.ts is the CSS entry, not a data client`);
  }
}

/** Check literal app-directory arguments on pages that scaffold named workspaces. */
export function checkScaffoldAppCommands(content: string, path: string): void {
  const appNames = new Set<string>();
  for (
    const [, project, options] of content.matchAll(
      /\bnetscript init ([a-z][a-z0-9-]*)(?=[\s<`"\\]|$)((?:--app-name[ \t=]+"[a-z][a-z0-9-]*"|[^\n<`"\\])*)/g,
    )
  ) {
    const explicitName = /--app-name[ \t=]+["']?([a-z][a-z0-9-]*)/.exec(options)?.[1];
    appNames.add(explicitName ?? deriveDefaultAppName(project));
  }
  if (appNames.size === 0) return;

  const appDirectories = content.matchAll(
    /--(?:cwd|project-root)[ \t=]+["']?(?:\.\/)?apps\/([a-z][a-z0-9-]*)/g,
  );
  // Deno Deploy's --app selects a remote project, not a Fresh workspace member.
  const appSelectors = content.matchAll(
    /\bnetscript\s+(?:ui:[a-z-]+|tokens\s+[a-z-]+|generate\s+(?:routes|resource)|plugin\s+(?:install|resource\s+add))\b[^\n`"\\]*?\s--app[ \t=]+["']?(?:apps\/)?([a-z][a-z0-9-]*)(?=[\s"'\x60<\\]|$)/g,
  );
  for (const [, app] of [...appDirectories, ...appSelectors]) {
    if (!appNames.has(app)) {
      throw new Error(
        `${path}: command uses apps/${app}; the page scaffolds ${
          [...appNames].map((name) => `apps/${name}`).join(', ')
        }`,
      );
    }
  }
}

/** Enforce the published golden-path module, alias, and query-dialect vocabulary. */
export async function checkGoldenPathDocs(
  dirPath = 'docs/site',
  rootUrl: URL = root,
): Promise<GoldenPathDocsResult> {
  const pages = await readPages(dirPath, rootUrl);
  const queryUtilsPages: string[] = [];
  for (const page of pages) {
    checkGoldenPathPage(page);
    checkScaffoldAppCommands(page.content, page.path);
    if (page.content.includes('createServiceQueryUtils')) queryUtilsPages.push(page.path);
  }
  if (
    queryUtilsPages.length !== 1 || queryUtilsPages[0] !== GOLDEN_PATH_QUERY_UTILS_PAGE
  ) {
    throw new Error(
      `createServiceQueryUtils must appear only in ${GOLDEN_PATH_QUERY_UTILS_PAGE}; found ${
        JSON.stringify(queryUtilsPages)
      }`,
    );
  }
  return { pageCount: pages.length, queryUtilsPageCount: queryUtilsPages.length };
}

export async function checkFreshRootImports(dirPath: string, rootUrl: URL = root): Promise<number> {
  let count = 0;
  for await (const entry of Deno.readDir(new URL(dirPath, rootUrl))) {
    const fullPath = `${dirPath}/${entry.name}`;
    if (entry.isDirectory) {
      count += await checkFreshRootImports(fullPath, rootUrl);
    } else if (entry.isFile && entry.name.endsWith('.md')) {
      const content = await read(fullPath, rootUrl);
      const importMatches = content.matchAll(
        /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']@netscript\/fresh["']/g,
      );
      for (const match of importMatches) {
        const lineNumber = content.slice(0, match.index ?? 0).split('\n').length;
        const symbols = match[1]
          .split(',')
          .map((s) => s.trim().replace(/^type\s+/, ''))
          .filter(Boolean);
        for (const sym of symbols) {
          const cleanSym = sym.split(/\s+as\s+/)[0].trim();
          if (cleanSym && !ALLOWED_FRESH_ROOT_SYMBOLS.has(cleanSym)) {
            throw new Error(
              `${fullPath}:${lineNumber}: symbol '${cleanSym}' is imported from '@netscript/fresh' root, but it is not a valid root export. Use the appropriate subpath export instead.`,
            );
          }
        }
        count++;
      }
    }
  }
  return count;
}

/** Keep forbidden saga vocabulary out of the public guides. */
export function checkSagaVocabulary(
  publicDocs: readonly string[],
  sagaPagePaths: readonly string[],
): void {
  for (const [index, page] of publicDocs.entries()) {
    if (/defineSaga\s*\(\s*\{/.test(page)) {
      throw new Error(
        `${sagaPagePaths[index]}: defineSaga must start with an id, not an object`,
      );
    }
  }

  const storefront = publicDocs[1];
  const durableSagas = publicDocs[0];
  for (
    const orphanSend of [
      "send('CheckoutPaymentRequested'",
      "send('reserve-inventory'",
      "send('create-shipment'",
      "send('OrderCancelled'",
    ]
  ) {
    forbidText(storefront, orphanSend, sagaPagePaths[1]);
  }
  forbidText(durableSagas, "{ kind: 'service', id: 'payments' }", sagaPagePaths[0]);
}

/** Require the mutation-map heading and policy columns, independent of table formatting. */
export function checkMutationMapColumns(cliReference: string): void {
  requireText(cliReference, '## Mutation and regeneration map', 'CLI reference');
  const mapHeader = cliReference
    .split('\n')
    .find((line) => /^\s*\|/.test(line) && /Command/.test(line));
  const mapColumns = mapHeader?.split('|').map((cell) => cell.trim()).filter(Boolean) ?? [];
  for (
    const column of [
      'Command',
      'Source of truth mutated',
      'Generated artifacts',
      'Runtime consumers',
      'Preview',
    ]
  ) {
    if (!mapColumns.includes(column)) {
      throw new Error(
        `CLI reference: mutation map is missing the ${JSON.stringify(column)} column`,
      );
    }
  }
}

/**
 * #863 gate 2 (#1880): the readiness contract must stay stated, not drift back to prose that
 * implies a container log is evidence of reachability.
 */
export async function checkAspireReadinessContract(): Promise<void> {
  const page = 'docs/site/reference/aspire/index.md';
  const text = await read(page);
  for (
    const needle of [
      '## Readiness contract',
      'is this resource reachable at the',
      'A container log is not the readiness authority',
      'not disproof',
      'aspire wait',
      'healthReports',
    ]
  ) {
    requireText(text, needle, page);
  }
}

export async function runAccuracyCheck(): Promise<void> {
  const sagaPagePaths = [
    'docs/site/durable-workflows/sagas.md',
    'docs/site/tutorials/storefront/04-checkout-saga.md',
    'docs/site/explanation/architecture.md',
    'docs/site/explanation/durability-model.md',
  ];
  const publicDocs = await Promise.all(sagaPagePaths.map((p) => read(p)));
  checkSagaVocabulary(publicDocs, sagaPagePaths);
  await checkAspireReadinessContract();
  const cacheFirstLoaderPages = checkCacheFirstLoaderDocs(
    Object.fromEntries(
      await Promise.all(
        CACHE_FIRST_LOADER_DOC_PATHS.map(async (path) => [path, await read(`docs/site/${path}`)]),
      ),
    ),
  );

  const [aspireExplanation, deployLocalAspire] = await Promise.all([
    read('docs/site/explanation/aspire.md'),
    read('docs/site/orchestration-runtime/how-to/deploy-local-aspire.md'),
  ]);
  checkAspireScaffoldVersionDocs(aspireExplanation, deployLocalAspire);
  await checkDetachedStartAccuracy();

  const cliReference = await read('docs/site/cli-reference.md');
  const commandReferenceSources = await Promise.all(
    COMMAND_REFERENCE_PATHS.map((path) => read(path)),
  );
  const commandReference = checkPublicCommandReference(
    await listPublicCommandPaths(),
    commandReferenceSources,
  );
  const goldenPathDocs = await checkGoldenPathDocs();
  const shippedCorpus = await readShippedAgentDocsCorpus();
  for (const [path, content] of Object.entries(shippedCorpus.files)) {
    checkForbiddenGoldenPathTerms(content, `${AGENT_DOCS_PAGE_CARRIER}:${path}`);
    // llms-full.txt is derived from these same checked pages by agentDocsFullCorpus.
    // Validate the originals so the migration exception retains its page identity.
    if (path !== 'llms-full.txt') {
      checkResolvedPluginCaveats(content, `${AGENT_DOCS_PAGE_CARRIER}:${path}`);
    }
  }
  checkMutationMapColumns(cliReference);

  const checkedFreshRootImports = await checkFreshRootImports('docs');

  // Run the named exports & symbols drift task as part of the accuracy verification.
  const checkExportsCmd = new Deno.Command('deno', {
    args: ['task', 'docs:exports-drift'],
  });
  const { code: driftCode, stderr: driftStderr, stdout: driftStdout } = await checkExportsCmd
    .output();
  if (driftCode !== 0) {
    console.error(new TextDecoder().decode(driftStdout));
    console.error(new TextDecoder().decode(driftStderr));
    throw new Error('Documentation exports/symbols drift check failed');
  }

  console.log(
    `docs accuracy: PASS (${publicDocs.length} saga pages checked for stale claims, live Aspire scaffold pins, ${goldenPathDocs.pageCount} published source pages, ${
      Object.keys(shippedCorpus.files).length
    } shipped corpus files, one query dialect exception page, ${cacheFirstLoaderPages} cache-first loader pages, mutation-map columns, ${commandReference.documentedCount}/${commandReference.auditedCount} root/direct public commands from ${commandReference.recursiveCount} recursive paths, ${checkedFreshRootImports} valid @netscript/fresh root imports checked)`,
  );
}

async function readShippedAgentDocsCorpus(): Promise<{
  readonly schemaVersion: 1;
  readonly files: Readonly<Record<string, string>>;
}> {
  const provenance = JSON.parse(await read('.llm/assets/agent-docs/provenance.json')) as {
    version: string;
  };
  return {
    schemaVersion: 1,
    files: await readAgentDocsPages(new URL(AGENT_DOCS_PAGE_CARRIER, root), provenance.version),
  };
}

/** Materialize the live public CLI registry through its recursive catalog adapter. */
export async function listPublicCommandPaths(): Promise<readonly string[]> {
  interface PublicCatalogModule {
    readonly PublicCliCommandCatalog: new (root: CliCommand) => {
      readonly listCommands: () => Promise<readonly { readonly path: string }[]>;
    };
  }

  const catalogUrl = new URL(
    '../../../packages/cli/src/public/features/agent/mcp/cli-mcp-adapters.ts',
    import.meta.url,
  ).href;
  const [rootCommand, catalogModule] = await Promise.all([
    loadPublicCommandTree(),
    import(catalogUrl) as Promise<PublicCatalogModule>,
  ]);
  for (const option of RATIFIED_UI_PRESET_OPTIONS) {
    const command = rootCommand.getCommands().find((entry) => entry.getName() === option.command);
    if (!command?.getOptions().some((entry) => entry.flags.includes(option.flag))) {
      throw new Error(`Ratified public CLI option missing: ${option.command} ${option.flag}`);
    }
  }
  requireText(
    await read('docs/site/reference/cli/commands.md'),
    '`--preset <code-or-url>`',
    'CLI init option reference',
  );
  return (await new catalogModule.PublicCliCommandCatalog(rootCommand).listCommands()).map(
    ({ path }) => path,
  );
}

function resolveDocumentedInvocations(
  markdown: string,
  catalogPaths: readonly string[],
): readonly string[] {
  const catalogTokens = catalogPaths
    .map((path) => ({ path, tokens: path.split(' ') }))
    .sort((left, right) => right.tokens.length - left.tokens.length);
  const resolved: string[] = [];
  for (
    const match of markdown.matchAll(
      /\bnetscript[ \t]+([a-z0-9][a-z0-9:-]*(?:[ \t]+[a-z0-9][a-z0-9:-]*)*)/gi,
    )
  ) {
    const tokens = match[1].toLowerCase().split(/[ \t]+/);
    const command = catalogTokens.find(({ tokens: commandTokens }) =>
      commandTokens.every((token, index) => tokens[index] === token)
    );
    if (command) resolved.push(command.path);
  }
  return resolved;
}

function hasStructuralRootDeclaration(markdown: string, rootPath: string): boolean {
  const escaped = escapeRegExp(rootPath);
  return new RegExp(
    `^#{1,6}[ \\t]+\\\`${escaped}\\\`(?:[ \\t]+—.*)?$`,
    'im',
  ).test(markdown);
}

function deriveAuditedPaths(recursiveCommandPaths: readonly string[]): readonly string[] {
  return [...new Set(recursiveCommandPaths.map((path) => path.trim()).filter(Boolean))]
    .filter((path) => commandDepth(path) <= 2)
    .sort();
}

function commandDepth(path: string): number {
  return path.split(' ').length;
}

function renderCommandPath(path: string): string {
  return `netscript ${path}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The rules that hold for every page, for the pages in `docs/content/`.
 *
 * The other rules read one old page each and move with the page that replaces it. The reference of
 * the commands comes from the CLI, so it needs no comparison.
 */
export async function runContentAccuracyCheck(rootUrl: URL = root): Promise<void> {
  const pages = await readPages('docs/content', rootUrl);
  for (const page of pages) checkGoldenPathPage(page);
  const imports = await checkFreshRootImports('docs/content', rootUrl);
  console.log(
    `docs accuracy: PASS (${pages.length} pages in docs/content, ${imports} valid @netscript/fresh root imports checked)`,
  );
}

if (import.meta.main) {
  if (takeDocsRoot(Deno.args).docsRoot === 'docs/content') await runContentAccuracyCheck();
  else await runAccuracyCheck();
}
