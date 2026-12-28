/**
 * CI change classifier — the single decision point for every expensive job.
 *
 * Emits a capability vector, consumed by `.github/workflows/e2e-cli.yml`,
 * `.github/workflows/ci.yml`, and `.github/workflows/surface-diff.yml`
 * (#1152; paths are the mechanism, labels are the override):
 *
 *   - `run_static`         -> scaffold-static (any scaffold-impacting change)
 *   - `run_runtime_sqlite` -> scaffold-runtime-sqlite (the cheap runtime tier,
 *                             reached when static runs unless e2e is skipped)
 *   - `run_runtime`        -> scaffold-runtime; docker is the exception tier,
 *                             reached on the docker signal (v1: deliberately wide)
 *   - `needs_deno`    -> check-test / quality: any change the Deno toolchain
 *                        checks or tests (root `deno test` discovers
 *                        `.llm/tools` and `.github/scripts` tests, so code
 *                        files there count even though the dirs are docs-ish)
 *   - `needs_docker`  -> the path-pure docker signal behind `run_runtime`
 *   - `needs_desktop` -> desktop-native-linux: the `.deb`/updater surface
 *                        lives entirely under `packages/cli/`
 *   - `needs_docs`    -> quality's docs lane: `docs/**` or Markdown outside
 *                        the agent-context prefixes (`.llm/`, `.agents/`,
 *                        `.claude/`)
 *   - `needs_surface` -> surface-diff (mirrors its old `paths: packages/**`)
 *   - `needs_pages`   -> generated docs inputs (site sources, package/plugin
 *                        implementation/public metadata excluding tests,
 *                        docs tooling, root toolchain)
 *   - `needs_pages_ui` -> docs UI, layouts, CSS, templates, landing page,
 *                         theme builder, live Fresh UI/theme/chart previews,
 *                         or browser tests (gates heavy Playwright/parity jobs;
 *                         ordinary Markdown & CLI/package edits skip them)
 *   - `needs_fresh_ui` -> Fresh UI sources and its dedicated quality tooling
 *   - `needs_fresh_browser` -> Playwright coverage under `packages/fresh/**`
 *                              (managed forms, and the fresh-ui overlay
 *                              fixture, so `packages/fresh-ui/**` too)
 *
 * Precision rules (#1122): only the tier-defining workflows (`e2e-cli.yml`,
 * `ci.yml`) escalate the scaffold tiers — `release-canary.yml`, `pages.yml`
 * and peers cannot affect scaffold behaviour by construction and set only
 * `needs_deno`. A root `deno.json` edit that changes ONLY the `tasks` key is
 * a script alias, not a toolchain change: it sets `needs_deno` only. Any
 * other root config change — and any unparseable or unavailable content —
 * escalates everything.
 *
 * Label precedence (highest first) — the set is frozen at four:
 *   1. `ci:full`          -> force EVERY output true.
 *   2. `ci:docs-browser`  -> force `needs_pages` and `needs_pages_ui` true
 *                            so full docs browser/parity suites run on demand.
 *   3. `ci:skip-scaffold` -> skip `scaffold-static` and its derived
 *                            `scaffold-runtime-sqlite` tier.
 *      `ci:skip-e2e`      -> skip both runtime tiers.
 *      (Skip labels keep their scaffold-tier-only semantics; they never
 *      widen to the required trio or desktop.)
 *   4. otherwise          -> paths decide.
 *
 * SAFETY PROPERTY (unit-tested): an unrecognised path forces EVERY output
 * true. The classifier NEVER skips because it failed to classify. Non-PR
 * events without an explicitly supplied Pages push diff and empty diffs also force everything.
 *
 * This module is pure (`decide`) plus a thin CLI. The CLI reads small inputs
 * from env, reads the potentially large rename-aware diff from a file, and
 * appends job outputs to `$GITHUB_OUTPUT`. It is exercised by
 * `ci-classify-changes.test.ts` in the required `ci.yml` test shards.
 */

/** Workflows that DEFINE the scaffold tiers; editing them escalates them. */
const TIER_DEFINING_WORKFLOWS = new Set([
  '.github/workflows/e2e-cli.yml',
  '.github/workflows/ci.yml',
]);

/** Prefixes whose non-Markdown contents are shipping code. */
const CODE_PREFIXES = [
  'packages/',
  'plugins/',
  'apps/',
] as const;

/** Directory prefixes whose contents are docs / agent-context only. */
const DOCS_PREFIXES = [
  'docs/',
  '.llm/',
  '.agents/',
  '.claude/',
] as const;

/** Agent-context prefixes: Markdown here is invisible to the docs surface. */
const AGENT_CONTEXT_PREFIXES = [
  '.llm/',
  '.agents/',
  '.claude/',
] as const;

/** Extensions that are docs-only wherever they live (subject to critical paths). */
const DOCS_EXTENSIONS = ['.md', '.mdx'] as const;

/**
 * Extensions the Deno toolchain checks/tests even under docs prefixes
 * (root `deno test` discovers `.llm/tools/**` and `.github/scripts/**`).
 */
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'] as const;

/** One capability contribution per changed path; OR-ed across the diff. */
export interface Capabilities {
  scaffold: boolean;
  docker: boolean;
  desktop: boolean;
  deno: boolean;
  appsDocs: boolean;
  docs: boolean;
  surface: boolean;
  pages: boolean;
  pagesUi: boolean;
  freshUi: boolean;
  freshUiTheme: boolean;
  freshBrowser: boolean;
}

const NONE: Capabilities = {
  scaffold: false,
  docker: false,
  desktop: false,
  deno: false,
  appsDocs: false,
  docs: false,
  surface: false,
  pages: false,
  pagesUi: false,
  freshUi: false,
  freshUiTheme: false,
  freshBrowser: false,
};

const ALL: Capabilities = {
  scaffold: true,
  docker: true,
  desktop: true,
  deno: true,
  appsDocs: true,
  docs: true,
  surface: true,
  pages: true,
  pagesUi: true,
  freshUi: true,
  freshUiTheme: true,
  freshBrowser: true,
};

/** Normalise a git path: strip a leading `./`, collapse backslashes. */
function normalise(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function hasExtension(path: string, extensions: readonly string[]): boolean {
  return extensions.some((ext) => path.endsWith(ext));
}

function isDenoConfigBase(path: string): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base === 'deno.json' || base === 'deno.jsonc' || base === 'deno.lock';
}

function isPackageTestOnly(path: string): boolean {
  return path.includes('/tests/') || path.startsWith('packages/cli/e2e/') ||
    /(?:^|\/)[^/]+(?:_test|\.test)\.(?:ts|tsx|js|jsx)$/.test(path);
}

export type DenoConfigChange = 'tasks-only' | 'toolchain';

/**
 * Structural discrimination for the ROOT `deno.json`/`deno.jsonc` (#1122):
 * a diff that touches ONLY the `tasks` key is a script alias, not a
 * toolchain change. Anything else — a differing top-level key, missing or
 * unparseable content, a non-object document — is `toolchain`. Fails toward
 * running.
 */
export function classifyDenoConfigChange(
  oldText: string | undefined,
  newText: string | undefined,
): DenoConfigChange {
  if (oldText === undefined || newText === undefined) return 'toolchain';
  if (oldText.trim().length === 0 || newText.trim().length === 0) return 'toolchain';
  let oldValue: unknown;
  let newValue: unknown;
  try {
    oldValue = JSON.parse(oldText);
    newValue = JSON.parse(newText);
  } catch {
    return 'toolchain';
  }
  if (!isPlainObject(oldValue) || !isPlainObject(newValue)) return 'toolchain';
  const keys = new Set([...Object.keys(oldValue), ...Object.keys(newValue)]);
  for (const key of keys) {
    if (key === 'tasks') continue;
    if (JSON.stringify(oldValue[key]) !== JSON.stringify(newValue[key])) return 'toolchain';
  }
  return 'tasks-only';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Capability contribution of a single changed path. `rootDenoConfig` is the
 * verdict for the root `deno.json`/`deno.jsonc`, when that file is in the
 * diff. Precedence: root config -> nested config/lock -> tier workflow ->
 * other workflow -> Markdown -> code prefixes -> docs prefixes ->
 * unrecognised (which forces EVERYTHING).
 */
/**
 * Paths whose behaviour the `packages/fresh` and `packages/fresh-runtime` Playwright lanes
 * exercise in a real browser. `packages/fresh-ui-themes` ships the theme bytes that fresh-ui's
 * registry merges.
 */
function isFreshBrowserSurface(path: string): boolean {
  return path.startsWith('packages/fresh/') || path.startsWith('packages/fresh-runtime/') ||
    path.startsWith('packages/fresh-ui/') || path.startsWith('packages/fresh-ui-themes/');
}

/** Inputs that can change the scaffold design gallery or its browser evidence. */
function isFreshUiGallerySurface(path: string): boolean {
  return isFreshBrowserSurface(path) ||
    path.startsWith('packages/cli/src/kernel/assets/app/') ||
    path === 'packages/cli/src/kernel/assets/embedded.generated.ts' ||
    path === 'packages/cli/src/kernel/assets/publish-assets.generated.ts';
}

/** Exact registry UI components rendered by `tools/fresh-ui-browser/theme-fixture.tsx`. */
const FRESH_UI_THEME_FIXTURE_COMPONENTS = new Set([
  'packages/fresh-ui/registry/components/ui/alert-dialog.tsx',
  'packages/fresh-ui/registry/components/ui/badge.tsx',
  'packages/fresh-ui/registry/components/ui/button-group.tsx',
  'packages/fresh-ui/registry/components/ui/button.tsx',
  'packages/fresh-ui/registry/components/ui/card.tsx',
  'packages/fresh-ui/registry/components/ui/checkbox.tsx',
  'packages/fresh-ui/registry/components/ui/form-field.tsx',
  'packages/fresh-ui/registry/components/ui/icon-button.tsx',
  'packages/fresh-ui/registry/components/ui/input.tsx',
  'packages/fresh-ui/registry/components/ui/label.tsx',
  'packages/fresh-ui/registry/components/ui/menu-items.tsx',
  'packages/fresh-ui/registry/components/ui/radio-group.tsx',
  'packages/fresh-ui/registry/components/ui/select.tsx',
  'packages/fresh-ui/registry/components/ui/switch.tsx',
  'packages/fresh-ui/registry/components/ui/textarea.tsx',
]);

/** CSS, registry, token, and component/runtime inputs rendered by `theme-build.ts` + `theme-fixture.tsx`. */
function isFreshUiThemeSurface(path: string): boolean {
  return path.startsWith('packages/fresh-ui/registry/styles/netscript/') ||
    path === 'packages/fresh-ui/registry/theme/presets/netscript.css' ||
    path === 'packages/fresh-ui/registry.json' ||
    path === 'packages/fresh-ui/registry.docs.json' ||
    (path.startsWith('packages/fresh-ui/registry/') && path.endsWith('.css')) ||
    path.startsWith('packages/fresh-ui/tokens/') ||
    path.startsWith('packages/fresh-ui/registry/lib/') ||
    FRESH_UI_THEME_FIXTURE_COMPONENTS.has(path) ||
    path === 'packages/fresh-ui/interactive.ts' ||
    path === 'packages/fresh-ui/primitives.tsx' ||
    path.startsWith('packages/fresh-ui/src/');
}

/** Packages whose non-test source renders inside live docs previews, app runtime, themes, or charts. */
function isPagesUiPackageSurface(path: string): boolean {
  return path.startsWith('packages/fresh/') ||
    path.startsWith('packages/fresh-runtime/') ||
    path.startsWith('packages/fresh-ui/') ||
    path.startsWith('packages/fresh-ui-themes/') ||
    path.startsWith('packages/charts/') ||
    path === 'packages/cli/src/kernel/domain/ui/ui-preset.ts';
}

export function classifyPath(
  rawPath: string,
  rootDenoConfig: DenoConfigChange = 'toolchain',
): Capabilities {
  const path = normalise(rawPath);
  // The site renders canonical design sources outside its own source directory.
  const docsSiteSource = path.startsWith('docs/site/') || path.startsWith('docs/design-system/');
  if (path.startsWith('apps/docs/') || path.startsWith('docs/content/')) {
    // The documentation app and its shared content inputs. Required `ci.yml:apps-docs-test`
    // runs `apps/docs/tests/**` whenever `appsDocs` is set and `deno` shards are skipped.
    // Pure Markdown prose skips heavy browser/visual UI suites; app code, styles, and
    // templates run them. `apps/docs/content/*.ts` is checked by `docs:copy` (`COPY_GLOBS`),
    // so edits there also set `docs: true`.
    const markdown = hasExtension(path, DOCS_EXTENSIONS);
    const docsCopyContent = path.startsWith('apps/docs/content/');
    return {
      ...NONE,
      appsDocs: true,
      docs: markdown || docsCopyContent,
      pages: true,
      pagesUi: !markdown,
    };
  }
  if (path === 'deno.json' || path === 'deno.jsonc') {
    return rootDenoConfig === 'tasks-only' ? { ...NONE, deno: true } : {
      ...NONE,
      scaffold: true,
      docker: true,
      desktop: true,
      deno: true,
      appsDocs: true,
      pages: true,
      pagesUi: true,
      freshUi: true,
      freshUiTheme: true,
      freshBrowser: true,
    };
  }
  if (isDenoConfigBase(path)) {
    // Any other deno.json*/deno.lock (root lock, nested workspace roots):
    // toolchain surface, always escalates.
    return {
      ...NONE,
      scaffold: true,
      docker: true,
      desktop: true,
      deno: true,
      appsDocs: path === 'deno.lock',
      surface: path.startsWith('packages/'),
      pages: docsSiteSource ||
        ((path === 'deno.lock' || /^(packages|plugins)\/[^/]+\/deno\.jsonc?$/.test(path)) &&
          !isPackageTestOnly(path)),
      pagesUi: docsSiteSource || path === 'deno.lock' ||
        (isPagesUiPackageSurface(path) && !isPackageTestOnly(path)),
      freshUi: path.startsWith('packages/fresh-ui/') || path === 'deno.lock' ||
        /^(?:packages\/[^/]+|packages\/cli\/e2e|plugins\/[^/]+)\/deno\.jsonc?$/.test(path),
      freshUiTheme: path === 'deno.lock' || path === 'packages/fresh-ui/deno.json' ||
        path === 'packages/fresh-ui/deno.lock',
      freshBrowser: path === 'deno.lock' || isFreshBrowserSurface(path),
    };
  }
  if (TIER_DEFINING_WORKFLOWS.has(path)) {
    return {
      ...NONE,
      scaffold: true,
      docker: true,
      desktop: true,
      deno: true,
      appsDocs: path === '.github/workflows/ci.yml',
      freshBrowser: path === '.github/workflows/ci.yml',
    };
  }
  if (path.startsWith('.github/workflows/')) {
    // Non-tier workflows cannot affect scaffold behaviour by construction
    // (#1122), but workflow content is exercised by F-23 and release-confinement tests.
    return {
      ...NONE,
      deno: true,
      pages: path === '.github/workflows/pages.yml',
      pagesUi: path === '.github/workflows/pages.yml',
      freshUi: path === '.github/workflows/fresh-ui-quality.yml',
      freshUiTheme: path === '.github/workflows/fresh-ui-quality.yml',
    };
  }
  if (path.startsWith('.llm/runs/') || path.startsWith('resources/design/')) {
    // Historical receipts and design-reference records are evidence, not
    // executable inputs. Their contents must not fan out into runtime lanes.
    return { ...NONE };
  }
  // AP-33: Gate-owned JSON baselines and policy manifests must route directly to their owning gate.
  if (
    path === '.llm/tools/quality/cli-quality-baseline.json' ||
    path === '.github/scripts/ci-test-shards.json' ||
    path === '.llm/tools/fitness/ci-workflow-policy.json' ||
    path === 'jsr-package-settings.json' ||
    path === '.llm/tools/release/surface-major-declarations.json' ||
    path === '.llm/tools/release/baselines/public-surfaces.json'
  ) {
    return { ...NONE, deno: true };
  }
  if (path === '.llm/tools/docs/copy-baseline.json') {
    return { ...NONE, docs: true, pages: true };
  }
  if (path.startsWith('docs/site/_plan/') && hasExtension(path, DOCS_EXTENSIONS)) {
    // Lume excludes this historical planning directory; it is not rendered content.
    return { ...NONE, docs: true };
  }
  if (path.startsWith('tools/docs-site/')) {
    const documentation = hasExtension(path, DOCS_EXTENSIONS);
    return {
      ...NONE,
      deno: hasExtension(path, CODE_EXTENSIONS),
      appsDocs: !documentation,
      docs: documentation,
      pages: !documentation,
      pagesUi: !documentation,
    };
  }
  if (path.startsWith('tools/fresh-ui-browser/')) {
    const sharedBrowserManifest = /\/package(?:-lock)?\.json$/.test(path);
    const docsBrowserOnly = path.startsWith('tools/fresh-ui-browser/docs-tests/') ||
      /\/docs\.(?:playwright\.config\.ts|deno\.json)$/.test(path);
    const chartsBrowserOnly = path.startsWith('tools/fresh-ui-browser/charts-tests/') ||
      path.endsWith('/charts.playwright.config.ts');
    const docsBrowser = sharedBrowserManifest || docsBrowserOnly;
    const themeBrowser = sharedBrowserManifest ||
      path.startsWith('tools/fresh-ui-browser/theme-tests/') ||
      /^tools\/fresh-ui-browser\/(?:theme-build\.ts|theme-ssr\.tsx|theme-fixture\.tsx|theme\.playwright\.config\.ts|fixture-config\.ts|gap\.deno\.json)$/
        .test(
          path,
        );
    return {
      ...NONE,
      docs: hasExtension(path, DOCS_EXTENSIONS),
      freshUi: !docsBrowserOnly && !chartsBrowserOnly,
      freshUiTheme: themeBrowser,
      pages: docsBrowser,
      pagesUi: docsBrowser,
    };
  }
  if (path.startsWith('.llm/tools/css/')) {
    return { ...NONE, freshUi: true, deno: hasExtension(path, CODE_EXTENSIONS) };
  }
  if (path.startsWith('tools/design-sync/')) {
    return {
      ...NONE,
      deno: hasExtension(path, CODE_EXTENSIONS),
      docs: hasExtension(path, DOCS_EXTENSIONS),
    };
  }
  if (path.startsWith('.github/scripts/')) {
    if (path.startsWith('.github/scripts/ci-classify-changes.')) return { ...ALL };
    return {
      ...NONE,
      deno: hasExtension(path, CODE_EXTENSIONS),
      desktop: path.startsWith('.github/scripts/desktop-native-exception.'),
    };
  }
  if (hasExtension(path, DOCS_EXTENSIONS)) {
    return {
      ...NONE,
      appsDocs: docsSiteSource,
      docs: !AGENT_CONTEXT_PREFIXES.some((prefix) => path.startsWith(prefix)),
      surface: path.startsWith('packages/'),
      pages: docsSiteSource ||
        ((path.startsWith('packages/') || path.startsWith('plugins/')) &&
          !isPackageTestOnly(path)),
    };
  }
  if (CODE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return {
      ...NONE,
      scaffold: true,
      docker: true,
      deno: true,
      desktop: path.startsWith('packages/cli/'),
      surface: path.startsWith('packages/'),
      pages: (path.startsWith('packages/') || path.startsWith('plugins/')) &&
        !isPackageTestOnly(path),
      pagesUi: isPagesUiPackageSurface(path) && !isPackageTestOnly(path),
      freshUi: isFreshUiGallerySurface(path),
      freshUiTheme: isFreshUiThemeSurface(path),
      freshBrowser: isFreshBrowserSurface(path),
    };
  }
  if (DOCS_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return {
      ...NONE,
      appsDocs: docsSiteSource,
      docs: path.startsWith('docs/'),
      // Root `deno test`/task gates execute code under `.llm/tools` etc.
      deno: hasExtension(path, CODE_EXTENSIONS),
      pages: docsSiteSource || path.startsWith('.llm/tools/docs/'),
      pagesUi: docsSiteSource,
      freshUi: [
        '.llm/tools/run-deno-check.ts',
        '.llm/tools/run-deno-lint.ts',
        '.llm/tools/run-deno-test.ts',
        '.llm/tools/gates/catalog.ts',
        '.llm/tools/validation/fresh-ui-quality_test.ts',
        // `css:test` runs the static comparator suite in the Fresh UI browser lane.
        '.llm/tools/fitness/compare-css-parity.ts',
        '.llm/tools/fitness/compare-css-parity_test.ts',
      ].includes(path),
      freshBrowser: path === '.llm/tools/gates/catalog.ts',
    };
  }
  // Unrecognised path: force EVERY gate. NEVER skip on a failed classification.
  return { ...ALL };
}

/** Does this path force the scaffold tiers (back-compat helper for tests)? */
export function isImpacting(rawPath: string, rootDenoConfig?: DenoConfigChange): boolean {
  return classifyPath(rawPath, rootDenoConfig).scaffold;
}

/**
 * True iff `path` contributes to neither the scaffold tiers nor the Deno
 * toolchain lane — the informational docs-only notion behind `docs_only`.
 */
export function isDocsOnlyPath(path: string, rootDenoConfig?: DenoConfigChange): boolean {
  const caps = classifyPath(path, rootDenoConfig);
  return !caps.scaffold && !caps.deno;
}

export interface DecisionInput {
  /** GitHub event name (e.g. `pull_request`, `workflow_dispatch`). */
  eventName: string;
  /** Pages may classify an explicitly computed complete push diff; other non-PR callers run fully. */
  classifyPush?: boolean;
  /** Changed file paths (relative to repo root). */
  files: readonly string[];
  /** PR label names. */
  labels: readonly string[];
  /**
   * Root `deno.json` contents at base/head, for the tasks-only
   * discrimination. Missing content classifies as `toolchain`.
   */
  rootDenoConfig?: { base?: string; head?: string };
}

export interface Decision {
  runStatic: boolean;
  runRuntimeSqlite: boolean;
  runRuntime: boolean;
  docsOnly: boolean;
  needsDeno: boolean;
  needsAppsDocs: boolean;
  needsDocker: boolean;
  needsDesktop: boolean;
  needsDocs: boolean;
  needsSurface: boolean;
  needsPages: boolean;
  needsPagesUi: boolean;
  needsFreshUi: boolean;
  needsFreshUiTheme: boolean;
  needsFreshBrowser: boolean;
  reason: string;
}

function fullDecision(docsOnly: boolean, reason: string, sqliteReason: string): Decision {
  return {
    runStatic: true,
    runRuntimeSqlite: true,
    runRuntime: true,
    docsOnly,
    needsDeno: true,
    needsAppsDocs: true,
    needsDocker: true,
    needsDesktop: true,
    needsDocs: true,
    needsSurface: true,
    needsPages: true,
    needsPagesUi: true,
    needsFreshUi: true,
    needsFreshUiTheme: true,
    needsFreshBrowser: true,
    reason: `${reason}. ${sqliteReason}`,
  };
}

/**
 * Pure decision function. Non-PR events run everything unless Pages explicitly
 * supplies a complete push diff. Empty/unavailable diffs still run everything.
 */
export function decide(input: DecisionInput): Decision {
  const labels = new Set(input.labels);
  const forceFull = labels.has('ci:full');
  const forceDocsBrowser = labels.has('ci:docs-browser');
  const skipScaffold = labels.has('ci:skip-scaffold');
  const skipE2e = labels.has('ci:skip-e2e');

  // No diff to classify (manual dispatch, push, etc.) -> run everything
  // unless an explicit skip label is present. `ci:full` still wins.
  if (input.eventName !== 'pull_request' && !(input.eventName === 'push' && input.classifyPush)) {
    if (forceFull) {
      return fullDecision(
        false,
        `${input.eventName}: ci:full -> run everything`,
        'scaffold-runtime-sqlite forced by ci:full',
      );
    }
    const runStatic = !skipScaffold;
    const runRuntimeSqlite = !skipScaffold && !skipE2e;
    const sqliteReason = skipE2e
      ? 'scaffold-runtime-sqlite skipped by ci:skip-e2e'
      : !runStatic
      ? 'scaffold-runtime-sqlite skipped: scaffold-static signal is off'
      : 'scaffold-runtime-sqlite: scaffold-static signal is on';
    return {
      ...fullDecision(
        false,
        `${input.eventName}: no diff to classify -> run (skip labels honoured)`,
        sqliteReason,
      ),
      runStatic,
      runRuntimeSqlite,
      runRuntime: !skipE2e,
    };
  }

  const changed = input.files.map(normalise).filter((p) => p.length > 0);
  if (changed.length === 0) {
    return fullDecision(
      false,
      'empty diff: nothing to classify -> run everything',
      'scaffold-runtime-sqlite: scaffold-static signal is on',
    );
  }

  const rootConfigChanged = changed.some((p) => p === 'deno.json' || p === 'deno.jsonc');
  const rootDenoConfig: DenoConfigChange = rootConfigChanged
    ? classifyDenoConfigChange(input.rootDenoConfig?.base, input.rootDenoConfig?.head)
    : 'toolchain';

  const caps = { ...NONE };
  for (const path of changed) {
    const contribution = classifyPath(path, rootDenoConfig);
    caps.scaffold ||= contribution.scaffold;
    caps.docker ||= contribution.docker;
    caps.desktop ||= contribution.desktop;
    caps.deno ||= contribution.deno;
    caps.appsDocs ||= contribution.appsDocs;
    caps.docs ||= contribution.docs;
    caps.surface ||= contribution.surface;
    caps.pages ||= contribution.pages;
    caps.pagesUi ||= contribution.pagesUi;
    caps.freshUi ||= contribution.freshUi;
    caps.freshUiTheme ||= contribution.freshUiTheme;
    caps.freshBrowser ||= contribution.freshBrowser;
  }

  const impacting = changed.filter((p) => !isDocsOnlyPath(p, rootDenoConfig));
  const docsOnly = impacting.length === 0;

  if (forceFull) {
    return fullDecision(
      docsOnly,
      'ci:full label present -> force everything',
      'scaffold-runtime-sqlite forced by ci:full',
    );
  }

  // scaffold-static
  let runStatic: boolean;
  let staticReason: string;
  if (skipScaffold) {
    runStatic = false;
    staticReason = 'scaffold-static skipped by ci:skip-scaffold';
  } else if (!caps.scaffold) {
    runStatic = false;
    staticReason = 'scaffold-static skipped: no scaffold-impacting change';
  } else {
    runStatic = true;
    staticReason = 'scaffold-static: scaffold-impacting change detected';
  }

  // scaffold-runtime (the docker tier: docker is the exception, not the default)
  let runRuntime: boolean;
  let runtimeReason: string;
  if (skipE2e) {
    runRuntime = false;
    runtimeReason = 'scaffold-runtime skipped by ci:skip-e2e';
  } else if (!caps.docker) {
    runRuntime = false;
    runtimeReason = 'scaffold-runtime skipped: no docker-tier change';
  } else {
    runRuntime = true;
    runtimeReason = 'scaffold-runtime: docker-tier change detected';
  }

  // scaffold-runtime-sqlite (the cheap runtime tier follows the static
  // scaffold signal; ci:skip-e2e remains authoritative over both runtimes).
  const runRuntimeSqlite = runStatic && !skipE2e;
  const sqliteReason = skipE2e
    ? 'scaffold-runtime-sqlite skipped by ci:skip-e2e'
    : !runStatic
    ? 'scaffold-runtime-sqlite skipped: scaffold-static signal is off'
    : 'scaffold-runtime-sqlite: scaffold-static signal is on';

  const impactingNote = docsOnly
    ? `${changed.length} file(s), all docs-only`
    : `${impacting.length}/${changed.length} impacting file(s), e.g. ${
      impacting.slice(0, 3).join(', ') || '(none)'
    }`;
  const vectorNote = `vector deno=${caps.deno} docker=${caps.docker} desktop=${caps.desktop} ` +
    `docs=${caps.docs} surface=${caps.surface}`;

  return {
    runStatic,
    runRuntimeSqlite,
    runRuntime,
    docsOnly,
    needsDeno: caps.deno,
    needsAppsDocs: caps.appsDocs,
    needsDocker: caps.docker,
    needsDesktop: caps.desktop,
    needsDocs: caps.docs,
    needsSurface: caps.surface,
    needsPages: caps.pages || forceDocsBrowser,
    needsPagesUi: caps.pagesUi || forceDocsBrowser,
    needsFreshUi: caps.freshUi,
    needsFreshUiTheme: caps.freshUiTheme,
    needsFreshBrowser: caps.freshBrowser,
    reason: `${impactingNote}. ${staticReason}; ${sqliteReason}; ${runtimeReason}. ${vectorNote}`,
  };
}

/** Parse a labels input that may be a JSON array or a comma-separated string. */
export function parseLabels(raw: string | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter((v) => v.length > 0);
      }
    } catch {
      // fall through to comma split
    }
  }
  return trimmed.split(',').map((v) => v.trim()).filter((v) => v.length > 0);
}

/** Parse a newline- or comma-separated file list. */
export function parseFiles(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .flatMap((line) => line.split(','))
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/**
 * Parse `git diff --name-status -M` output into the full set of touched paths.
 *
 * Renames/copies (`R<score>` / `C<score>`) report `STATUS\told\tnew` — BOTH
 * sides are returned, so a `packages/cli/a.ts -> docs/a.md` rename still
 * surfaces the impacting source path (the rename hole found in adversarial
 * review: `--name-only` emits only the destination). Deletions (`D`) keep the
 * deleted path. All other statuses (`A`/`M`/`T`/...) contribute their path.
 * Lines without a recognisable status column are treated as bare paths, so an
 * unclassifiable input can only ever FORCE the gate, never skip it.
 */
export function parseNameStatus(raw: string | undefined): string[] {
  if (!raw) return [];
  const paths: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    const parts = line.split('\t').map((v) => v.trim()).filter((v) => v.length > 0);
    if (parts.length === 0) continue;
    const status = parts[0];
    if (/^[RC]\d*$/.test(status) && parts.length >= 3) {
      // Rename/copy: include BOTH the old and the new path.
      paths.push(parts[1], parts[2]);
    } else if (/^[A-Z]\d*$/.test(status) && parts.length >= 2) {
      // Single-path statuses (A/M/D/T/U/...): everything after the status.
      paths.push(...parts.slice(1));
    } else {
      // No status column recognised — treat the fields as paths (conservative).
      paths.push(...parts);
    }
  }
  return paths;
}

/** Load a rename-aware diff without placing an unbounded payload in argv/env. */
export async function readNameStatusInput(
  filePath: string | undefined,
  inline: string | undefined,
  readTextFile: (path: string) => Promise<string> = Deno.readTextFile,
): Promise<string | undefined> {
  return filePath ? await readTextFile(filePath) : inline;
}

/**
 * Make the reason safe to transport through `$GITHUB_OUTPUT` and job outputs:
 * strip control characters (incl. newlines, which a crafted filename could use
 * to inject extra output assignments) and cap the length. Consumers must still
 * only print it via `printf '%s\n' "$REASON"` from an env var — never
 * interpolate it into shell source.
 */
export function sanitizeReason(reason: string): string {
  // deno-lint-ignore no-control-regex
  const flat = reason.replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  return flat.length > 500 ? `${flat.slice(0, 497)}...` : flat;
}

async function main(): Promise<void> {
  const eventName = Deno.env.get('EVENT_NAME') ?? 'pull_request';
  const classifyPush = eventName === 'push' && Deno.env.get('CLASSIFY_PUSH_DIFF') === 'true';
  // A single Linux argv/env entry is limited to 128 KiB. Large cleanup PRs
  // can exceed that even while remaining far below GitHub's diff limits, so
  // workflows pass the rename-aware diff by file instead of one env value.
  const nameStatusPath = eventName === 'pull_request' || classifyPush
    ? Deno.env.get('CHANGED_NAME_STATUS_FILE')
    : undefined;
  const nameStatus = await readNameStatusInput(
    nameStatusPath,
    Deno.env.get('CHANGED_NAME_STATUS'),
  );
  // Prefer the rename-aware name-status form; fall back to a plain file list.
  const files = nameStatus !== undefined && nameStatus.trim().length > 0
    ? parseNameStatus(nameStatus)
    : parseFiles(Deno.env.get('CHANGED_FILES'));
  const labels = parseLabels(Deno.env.get('PR_LABELS'));
  const rootBase = Deno.env.get('ROOT_DENO_JSON_BASE');
  const rootHead = Deno.env.get('ROOT_DENO_JSON_HEAD');

  const decision = decide({
    eventName,
    classifyPush,
    files,
    labels,
    rootDenoConfig: {
      base: rootBase && rootBase.trim().length > 0 ? rootBase : undefined,
      head: rootHead && rootHead.trim().length > 0 ? rootHead : undefined,
    },
  });
  const reason = sanitizeReason(decision.reason);

  const lines = [
    `run_static=${decision.runStatic}`,
    `run_runtime_sqlite=${decision.runRuntimeSqlite}`,
    `run_runtime=${decision.runRuntime}`,
    `docs_only=${decision.docsOnly}`,
    `needs_deno=${decision.needsDeno}`,
    `needs_apps_docs=${decision.needsAppsDocs}`,
    `needs_docker=${decision.needsDocker}`,
    `needs_desktop=${decision.needsDesktop}`,
    `needs_docs=${decision.needsDocs}`,
    `needs_surface=${decision.needsSurface}`,
    `needs_pages=${decision.needsPages}`,
    `needs_pages_ui=${decision.needsPagesUi}`,
    `needs_fresh_ui=${decision.needsFreshUi}`,
    `needs_fresh_ui_theme=${decision.needsFreshUiTheme}`,
    `needs_fresh_browser=${decision.needsFreshBrowser}`,
    `reason=${reason}`,
  ];

  // Human-readable log.
  console.log('[ci-classify-changes]');
  console.log(`  event:         ${eventName}`);
  console.log(`  labels:        ${labels.join(', ') || '(none)'}`);
  console.log(`  changed:       ${files.length} file(s)`);
  console.log(`  run_static:    ${decision.runStatic}`);
  console.log(`  run_runtime_sqlite: ${decision.runRuntimeSqlite}`);
  console.log(`  run_runtime:   ${decision.runRuntime}`);
  console.log(`  docs_only:     ${decision.docsOnly}`);
  console.log(`  needs_deno:    ${decision.needsDeno}`);
  console.log(`  needs_apps_docs: ${decision.needsAppsDocs}`);
  console.log(`  needs_docker:  ${decision.needsDocker}`);
  console.log(`  needs_desktop: ${decision.needsDesktop}`);
  console.log(`  needs_docs:    ${decision.needsDocs}`);
  console.log(`  needs_surface: ${decision.needsSurface}`);
  console.log(`  needs_pages:   ${decision.needsPages}`);
  console.log(`  needs_pages_ui: ${decision.needsPagesUi}`);
  console.log(`  needs_fresh_ui: ${decision.needsFreshUi}`);
  console.log(`  needs_fresh_ui_theme: ${decision.needsFreshUiTheme}`);
  console.log(`  needs_fresh_browser: ${decision.needsFreshBrowser}`);
  console.log(`  reason:        ${reason}`);

  const outPath = Deno.env.get('GITHUB_OUTPUT');
  if (outPath) {
    await Deno.writeTextFile(outPath, lines.join('\n') + '\n', { append: true });
  }
}

if (import.meta.main) {
  await main();
}
