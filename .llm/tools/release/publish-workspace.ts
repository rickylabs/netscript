type JsonObject = Record<string, unknown>;

export type PublishMode = 'dry-run' | 'publish' | 'preflight';

// A deliberately invalid bearer token. The preflight runs the REAL `deno publish`
// (not `--dry-run`) so it exercises the real publish module-graph build, but this
// token guarantees the run fails at the auth boundary BEFORE any upload — so
// nothing is ever published by a preflight.
const PREFLIGHT_INVALID_TOKEN = 'jsr-preflight-no-upload-invalid-token';

export interface PublishableMember {
  readonly path: string;
  readonly name: string;
}

export interface PublishWorkspaceOptions {
  readonly mode: PublishMode;
  readonly root?: string;
  readonly commandRunner?: PublishCommandRunner;
}

export interface PublishWorkspaceResult {
  readonly members: readonly PublishableMember[];
}

export interface PublishCommandRequest {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly captureOutput: boolean;
}

export interface PublishCommandResult {
  readonly code: number;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
}

export type PublishCommandRunner = (
  request: PublishCommandRequest,
) => Promise<PublishCommandResult>;

const PUBLISH_PARENT_DIRS = ['packages', 'plugins'];
const JSR_SCOPE = '@netscript/';
const JSR_LINK_BLOCK_START = '<!-- jsr-links:start -->';
const JSR_LINK_BLOCK_END = '<!-- jsr-links:end -->';
const THROWAWAY_PREFIX = 'netscript-publish-dry-run-';
const PUBLISH_WORKTREE_PREFIX = 'netscript-publish-worktree-';
const THROWAWAY_EXCLUDED_DIRECTORIES = new Set(['.git', 'node_modules']);
const THROWAWAY_EXCLUDED_PATHS = new Set(['.llm/tmp']);

export async function publishWorkspace(
  options: PublishWorkspaceOptions,
): Promise<PublishWorkspaceResult> {
  const sourceRoot = options.root ?? Deno.cwd();
  const commandRunner = options.commandRunner ?? runPublishCommand;

  if (options.mode === 'dry-run') {
    return await withThrowawayWorkspace(sourceRoot, async (throwawayRoot) => {
      return await publishWorkspaceInPlace(options.mode, throwawayRoot, commandRunner);
    });
  }

  return await withDetachedPublishWorktree(sourceRoot, async (worktreeRoot) => {
    return await publishWorkspaceInPlace(options.mode, worktreeRoot, commandRunner);
  });
}

export async function publishMemberDryRun(
  root: string,
  memberPath: string,
  commandRunner: PublishCommandRunner = runPublishCommand,
): Promise<void> {
  await withThrowawayWorkspace(root, async (throwawayRoot) => {
    await preparePublishRoot(throwawayRoot);
    const result = await commandRunner({
      args: ['publish', '--allow-dirty', '--dry-run'],
      cwd: `${throwawayRoot}/${memberPath}`,
      captureOutput: false,
    });
    if (result.code !== 0) {
      throw new Error(`Publish dry-run failed (deno publish exit ${result.code}).`);
    }
  });
}

async function publishWorkspaceInPlace(
  mode: PublishMode,
  root: string,
  commandRunner: PublishCommandRunner,
): Promise<PublishWorkspaceResult> {
  const members = await discoverWorkspaceMembers(root);
  const { catalog } = await preparePublishRoot(root, members);
  if (!isStringRecord(catalog)) {
    throw new Error('Root deno.json is missing a string-valued catalog block.');
  }

  for (const member of members) {
    const configPath = `${root}/${member.path}/deno.json`;
    await assertRegularManifest(configPath);
    const source = await Deno.readTextFile(configPath);
    const config = parseJsonObject(source, configPath);
    const packageDependencies = await readMemberPackageDependencies(root, member.path);
    const materializedImports = materializeCatalogImports(
      config.imports,
      catalog,
      member.path,
      packageDependencies,
    );
    if (materializedImports !== undefined) {
      config.imports = materializedImports;
    }
    await Deno.writeTextFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  }

  // Atomic whole-workspace publish from the repo root. Deno publishes every
  // workspace member in a single transaction and rewrites inter-member
  // @netscript/* imports to jsr: specifiers. Publishing members individually
  // (cd per member) breaks that resolution: a sibling's source files fall
  // outside the member's own publish tarball, so the module graph fails with
  // "Module not found". deno publish skips versions already on the registry,
  // so re-running after a partial publish is safe and idempotent. Every
  // workspace member must satisfy the normal no-slow-types publish bar.
  //
  // Bundled assets are inlined as plain string constants in the *.generated.ts
  // barrels (see .llm/tools/generate-cli-assets-barrel.ts), NOT imported via
  // `with { type: 'text' }`. `deno publish`'s module-graph build never enables
  // `unstable_text_imports`, so text-attribute imports fail at real publish
  // ("The import attribute type of 'text' is unsupported") even though they
  // type-check, run, and pass `publish --dry-run`. No `--unstable-*` flag fixes
  // this: text imports are stable (no flag exists) and `--unstable-raw-imports`
  // only toggles `bytes` imports, which this workspace does not use. Plain
  // string constants publish cleanly with no flag.
  const baseArgs = ['publish', '--allow-dirty'];

  if (mode === 'preflight') {
    await runPublishPreflight(baseArgs, root, commandRunner);
    return { members };
  }

  const args = mode === 'dry-run' ? [...baseArgs, '--dry-run'] : baseArgs;
  const result = await commandRunner({
    args,
    cwd: root,
    captureOutput: false,
  });
  if (result.code !== 0) {
    const action = mode === 'dry-run' ? 'Publish dry-run' : 'Publish';
    throw new Error(`${action} failed (deno publish exit ${result.code}).`);
  }

  return { members };
}

/**
 * Real-publish-equivalent preflight: run the actual `deno publish` (NOT
 * `--dry-run`) with an invalid token so it builds every member's publish module
 * graph in the real code path, then fails at the auth boundary before any
 * upload. This closes the `deno publish --dry-run` blind spot — dry-run can pass
 * while the real publish-graph build rejects a module, which is how the alpha.5
 * release produced a partial/half publish (23 of 31 members) before this gate
 * existed.
 *
 * Classification (the run never uploads, because the token is invalid):
 *  - reached the auth boundary (invalid-bearer-token) => the full graph built
 *    for every member => PASS.
 *  - exited 0 => every member is already published at this version (registry
 *    skip), so there is nothing to build => PASS (no-op).
 *  - failed before the auth boundary => a graph/check error the real publish
 *    would also hit => FAIL, so the release stops before uploading anything.
 */
async function runPublishPreflight(
  baseArgs: readonly string[],
  root: string,
  commandRunner: PublishCommandRunner,
): Promise<void> {
  const args = [...baseArgs, '--no-provenance', '--token', PREFLIGHT_INVALID_TOKEN];
  const result = await commandRunner({
    args,
    cwd: root,
    captureOutput: true,
  });
  // Surface the real publish output in the CI log.
  await Deno.stdout.write(result.stdout);
  await Deno.stderr.write(result.stderr);
  const decoder = new TextDecoder();
  const combined = `${decoder.decode(result.stdout)}\n${decoder.decode(result.stderr)}`;

  if (reachedAuthBoundary(combined)) {
    console.log(
      '\n[preflight] PASS: real `deno publish` graph built for every member; ' +
        'stopped at the auth boundary with no upload.',
    );
    return;
  }
  if (result.code === 0) {
    console.log(
      '\n[preflight] PASS: every member already published at this version ' +
        '(registry skip); nothing to build.',
    );
    return;
  }
  throw new Error(
    'Publish preflight FAILED: the real `deno publish` graph build errored before ' +
      'the auth boundary, so a real publish would fail and could half-publish. ' +
      `deno publish exit ${result.code}. See the output above for the failing module.`,
  );
}

async function runPublishCommand(
  request: PublishCommandRequest,
): Promise<PublishCommandResult> {
  const command = new Deno.Command('deno', {
    args: [...request.args],
    cwd: request.cwd,
    stdout: request.captureOutput ? 'piped' : 'inherit',
    stderr: request.captureOutput ? 'piped' : 'inherit',
  });
  return await command.output();
}

async function withThrowawayWorkspace<T>(
  sourceRoot: string,
  operation: (throwawayRoot: string) => Promise<T>,
): Promise<T> {
  const throwawayRoot = await Deno.makeTempDir({ prefix: THROWAWAY_PREFIX });
  try {
    await copyWorkspace(sourceRoot, throwawayRoot);
    return await operation(throwawayRoot);
  } finally {
    await Deno.remove(throwawayRoot, { recursive: true });
  }
}

async function withDetachedPublishWorktree<T>(
  sourceRoot: string,
  operation: (worktreeRoot: string) => Promise<T>,
): Promise<T> {
  const worktreeRoot = await Deno.makeTempDir({ prefix: PUBLISH_WORKTREE_PREFIX });
  await Deno.remove(worktreeRoot);
  let worktreeAdded = false;
  try {
    await runGit(sourceRoot, ['worktree', 'add', '--detach', worktreeRoot, 'HEAD']);
    worktreeAdded = true;
    return await operation(worktreeRoot);
  } finally {
    if (worktreeAdded) {
      await runGit(sourceRoot, ['worktree', 'remove', '--force', worktreeRoot]);
      await runGit(sourceRoot, ['worktree', 'prune']);
    } else {
      await removeIfPresent(worktreeRoot);
    }
  }
}

async function assertRegularManifest(path: string): Promise<void> {
  const info = await Deno.lstat(path);
  if (!info.isFile || info.isSymlink) {
    throw new Error(`Publish manifest must be a regular file: ${path}`);
  }
}

async function runGit(root: string, args: readonly string[]): Promise<void> {
  const result = await new Deno.Command('git', {
    args: ['-C', root, ...args],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!result.success) {
    const stderr = new TextDecoder().decode(result.stderr).trim();
    throw new Error(`git ${args.join(' ')} failed (exit ${result.code}): ${stderr}`);
  }
}

async function removeIfPresent(path: string): Promise<void> {
  try {
    await Deno.remove(path, { recursive: true });
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) {
      throw error;
    }
  }
}

async function copyWorkspace(
  sourceRoot: string,
  destinationRoot: string,
  relativePath = '',
): Promise<void> {
  const sourceDirectory = relativePath.length > 0 ? `${sourceRoot}/${relativePath}` : sourceRoot;

  for await (const entry of Deno.readDir(sourceDirectory)) {
    const entryPath = relativePath.length > 0 ? `${relativePath}/${entry.name}` : entry.name;
    if (entry.isDirectory && shouldExcludeFromThrowaway(entryPath, entry.name)) {
      continue;
    }

    const sourcePath = `${sourceRoot}/${entryPath}`;
    const destinationPath = `${destinationRoot}/${entryPath}`;
    if (entry.isDirectory) {
      await Deno.mkdir(destinationPath, { recursive: true });
      await copyWorkspace(sourceRoot, destinationRoot, entryPath);
    } else if (entry.isSymlink) {
      await Deno.symlink(await Deno.readLink(sourcePath), destinationPath);
    } else if (entry.isFile) {
      await Deno.copyFile(sourcePath, destinationPath);
    }
  }
}

function shouldExcludeFromThrowaway(relativePath: string, name: string): boolean {
  return THROWAWAY_EXCLUDED_DIRECTORIES.has(name) ||
    THROWAWAY_EXCLUDED_PATHS.has(relativePath);
}

function reachedAuthBoundary(output: string): boolean {
  return /invalidBearerToken|provided bearer token is invalid|unauthorized|HTTP 401/i
    .test(output);
}

export async function discoverWorkspaceMembers(
  repoRoot: string = Deno.cwd(),
): Promise<PublishableMember[]> {
  const members: PublishableMember[] = [];
  for (const parent of PUBLISH_PARENT_DIRS) {
    for await (const entry of Deno.readDir(`${repoRoot}/${parent}`)) {
      if (!entry.isDirectory) {
        continue;
      }
      const memberPath = `${parent}/${entry.name}`;
      const member = await readPublishableMember(repoRoot, memberPath);
      if (member) {
        members.push(member);
      }
    }
  }
  members.sort((left, right) => left.path.localeCompare(right.path));
  return members;
}

export function formatJsrLinks(
  members: readonly PublishableMember[],
  version: string,
): string {
  const lines = members.map((member) => {
    const packageName = member.name.startsWith(JSR_SCOPE)
      ? member.name.slice(JSR_SCOPE.length)
      : member.name;
    return `- https://jsr.io/@netscript/${packageName}@${version}`;
  });
  return `${lines.join('\n')}\n`;
}

export function formatJsrLinksBlock(
  members: readonly PublishableMember[],
  version: string,
): string {
  return [
    JSR_LINK_BLOCK_START,
    '## JSR Packages',
    '',
    ...formatJsrLinks(members, version).trimEnd().split('\n'),
    JSR_LINK_BLOCK_END,
  ].join('\n');
}

export function updateReleaseBodyWithJsrLinks(
  body: string,
  members: readonly PublishableMember[],
  version: string,
): string {
  const block = formatJsrLinksBlock(members, version);
  const start = body.indexOf(JSR_LINK_BLOCK_START);
  const end = body.indexOf(JSR_LINK_BLOCK_END);
  if (start >= 0 && end >= start) {
    const afterEnd = end + JSR_LINK_BLOCK_END.length;
    return `${body.slice(0, start).trimEnd()}\n\n${block}\n${body.slice(afterEnd).trimStart()}`;
  }
  const trimmed = body.trimEnd();
  return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

/**
 * Deno 2.9 publishes bare workspace imports with a caret, which admits later
 * canaries. A package mapping in the unpublished root also covers its subpaths.
 * Let Deno resolve actual imports and order packages without adding dependencies
 * to every member or rewriting any source.
 */
async function preparePublishRoot(
  root: string,
  members?: readonly PublishableMember[],
): Promise<JsonObject> {
  const configPath = `${root}/deno.json`;
  const config = parseJsonObject(await Deno.readTextFile(configPath), configPath);
  if (typeof config.version !== 'string' || !/^\d+\.\d+\.\d+-/.test(config.version)) return config;

  await assertRegularManifest(configPath);
  if (config.imports !== undefined && !isStringRecord(config.imports)) {
    throw new Error('Root deno.json imports must be a string-valued object.');
  }
  const imports = { ...config.imports };
  for (const { name } of members ?? await discoverWorkspaceMembers(root)) {
    if (!name.startsWith(JSR_SCOPE)) continue;
    const exact = `jsr:${name}@${config.version}`;
    if (name in imports && imports[name] !== exact) {
      throw new Error(`Root deno.json imports "${name}" must resolve to ${exact}.`);
    }
    imports[name] = exact;
  }
  config.imports = imports;
  await Deno.writeTextFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

async function readMemberPackageDependencies(
  root: string,
  memberPath: string,
): Promise<Record<string, string> | undefined> {
  const packagePath = `${root}/${memberPath}/package.json`;
  let source: string;
  try {
    await assertRegularManifest(packagePath);
    source = await Deno.readTextFile(packagePath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return undefined;
    }
    throw error;
  }
  const pkg = parseJsonObject(source, packagePath);
  if (!isJsonObject(pkg.dependencies)) {
    return undefined;
  }
  const deps: Record<string, string> = {};
  for (const [specifier, value] of Object.entries(pkg.dependencies)) {
    if (typeof value === 'string') {
      deps[specifier] = value;
    }
  }
  return deps;
}

/**
 * Materialize workspace `catalog:` references from a member's `deno.json`
 * `imports` and `package.json` `dependencies` into explicit `npm:` specifiers
 * for standalone JSR publication.
 */
export function materializeCatalogImports(
  imports: unknown,
  catalogEntries: Record<string, string>,
  memberPath: string,
  packageDependencies?: Readonly<Record<string, string>>,
): unknown {
  const hasDenoImports = isJsonObject(imports);
  const catalogPackageDeps = Object.entries(packageDependencies ?? {}).filter(
    ([, value]) => value === 'catalog:',
  );
  if (!hasDenoImports && catalogPackageDeps.length === 0) {
    return imports;
  }

  const materialized: JsonObject = {};
  if (hasDenoImports) {
    for (const [specifier, value] of Object.entries(imports)) {
      if (value === 'catalog:') {
        const version = catalogEntries[specifier];
        if (!version) {
          throw new Error(
            `${memberPath}/deno.json imports "${specifier}" via catalog: with no root catalog entry.`,
          );
        }
        materialized[specifier] = `npm:${specifier}@${version}`;
      } else {
        materialized[specifier] = value;
      }
    }
  }
  for (const [specifier] of catalogPackageDeps) {
    if (specifier in materialized) {
      continue;
    }
    const version = catalogEntries[specifier];
    if (!version) {
      throw new Error(
        `${memberPath}/package.json declares "${specifier}" via catalog: with no root catalog entry.`,
      );
    }
    materialized[specifier] = `npm:${specifier}@${version}`;
  }
  return materialized;
}

async function readPublishableMember(
  repoRoot: string,
  memberPath: string,
): Promise<PublishableMember | null> {
  const configPath = `${repoRoot}/${memberPath}/deno.json`;
  let config: JsonObject;
  try {
    config = parseJsonObject(await Deno.readTextFile(configPath), configPath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return null;
    }
    throw error;
  }
  if (typeof config.name !== 'string' || config.publish === false) {
    return null;
  }
  return { path: memberPath, name: config.name };
}

function parseJsonObject(source: string, path: string): JsonObject {
  const parsed: unknown = JSON.parse(source);
  if (!isJsonObject(parsed)) {
    throw new Error(`${path} must contain a JSON object.`);
  }
  return parsed;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isJsonObject(value)) {
    return false;
  }
  return Object.values(value).every((entry) => typeof entry === 'string');
}
