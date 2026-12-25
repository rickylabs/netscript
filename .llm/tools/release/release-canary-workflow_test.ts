import { assert, assertEquals, assertStringIncludes } from '@std/assert';

const root = new URL('../../../', import.meta.url);

type YamlScalar = boolean | null | string;

interface ParsedYamlDocument {
  mappings: Set<string>;
  scalars: Map<string, YamlScalar>;
}

interface ConcurrencyBlock {
  workflow: string;
  scope: string;
  group: string;
  classification: string;
  cancelInProgress: boolean | string;
  queue?: string;
}

/** Parses the mapping/scalar subset used by GitHub workflow concurrency declarations. */
function parseWorkflowYaml(source: string, label: string): ParsedYamlDocument {
  const mappings = new Set<string>();
  const scalars = new Map<string, YamlScalar>();
  const parents: Array<{ indent: number; key: string }> = [];
  let blockScalarIndent: number | undefined;

  for (const [index, raw] of source.split('\n').entries()) {
    if (raw.includes('\t')) {
      throw new Error(`${label}:${index + 1}: tabs are not valid indentation`);
    }
    const text = raw.trim();
    if (text === '' || text.startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;

    if (blockScalarIndent !== undefined) {
      if (indent > blockScalarIndent) continue;
      blockScalarIndent = undefined;
    }

    const entry = text.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/);
    if (!entry) continue;
    while (parents.at(-1)?.indent !== undefined && parents.at(-1)!.indent >= indent) {
      parents.pop();
    }

    const key = entry[1];
    const rawValue = entry[2] ?? '';
    const path = [...parents.map((parent) => parent.key), key].join('.');
    if (rawValue === '') {
      mappings.add(path);
      parents.push({ indent, key });
      continue;
    }
    if (/^[>|][+-]?$/.test(rawValue)) {
      blockScalarIndent = indent;
      continue;
    }

    let value: YamlScalar = rawValue;
    if (rawValue === 'true') value = true;
    else if (rawValue === 'false') value = false;
    else if (rawValue === 'null' || rawValue === '~') value = null;
    else if (
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
    ) value = rawValue.slice(1, -1);
    scalars.set(path, value);
  }

  return { mappings, scalars };
}

function classifyConcurrencyGroup(group: string): string {
  if (
    group === 'pages-deploy' ||
    group === 'generated-carriers-main' ||
    group === 'e2e-scaffold-runtime-global-v2' ||
    group === 'e2e-scaffold-runtime-sqlite-global-v2'
  ) {
    return 'repo-wide literal';
  }
  if (
    group.includes('inputs.republish-version') ||
    group.includes('inputs.target-version') ||
    group.includes('github.event.pull_request.number')
  ) {
    return 'entity-keyed';
  }
  if (group.includes('github.ref')) return 'ref-templated';
  throw new Error(`unclassified concurrency group: ${group}`);
}

function readConcurrencyBlocks(
  workflow: string,
  document: ParsedYamlDocument,
): ConcurrencyBlock[] {
  const scalarConcurrency = [...document.scalars.keys()].filter((path) =>
    path === 'concurrency' || path.endsWith('.concurrency')
  );
  assertEquals(
    scalarConcurrency,
    [],
    `${workflow}: scalar concurrency declarations must be added to the parsed contract`,
  );

  return [...document.mappings]
    .filter((path) => path === 'concurrency' || path.endsWith('.concurrency'))
    .map((path) => {
      const group = document.scalars.get(`${path}.group`);
      const cancelInProgress = document.scalars.get(`${path}.cancel-in-progress`);
      const queue = document.scalars.get(`${path}.queue`);
      assert(typeof group === 'string', `${workflow}:${path} must declare a scalar group`);
      assert(
        typeof cancelInProgress === 'boolean' ||
          (typeof cancelInProgress === 'string' && cancelInProgress.startsWith('${{')),
        `${workflow}:${path} must declare boolean or expression cancel-in-progress`,
      );
      assert(
        queue === undefined || typeof queue === 'string',
        `${workflow}:${path} queue must be a scalar string`,
      );
      const block: ConcurrencyBlock = {
        workflow,
        scope: path === 'concurrency' ? 'workflow' : path.slice(0, -'.concurrency'.length),
        group,
        classification: classifyConcurrencyGroup(group),
        cancelInProgress,
      };
      if (queue !== undefined) block.queue = queue;
      return block;
    });
}

Deno.test('canary workflow reuses the publisher and records only an awaited green pair', async () => {
  const source = await Deno.readTextFile(new URL('.github/workflows/release-canary.yml', root));
  const concurrency = readConcurrencyBlocks(
    'release-canary.yml',
    parseWorkflowYaml(source, 'release-canary.yml'),
  );
  assertEquals(concurrency, [{
    workflow: 'release-canary.yml',
    scope: 'workflow',
    group: 'release-canary-${{ inputs.republish-version || inputs.target-version }}',
    classification: 'entity-keyed',
    cancelInProgress: false,
    queue: 'max',
  }]);
  const ordered = [
    'check-jsr-publish-budget.ts',
    'deno task release:canary -- "$TARGET_VERSION"',
    'deno task publish:readiness',
    '.llm/tools/release/jsr-provision-packages.ts',
    '.llm/tools/release/run-publish.ts --dry-run',
    '.llm/tools/release/run-publish.ts --preflight',
    '.llm/tools/release/run-publish.ts\n',
    'return_run_details=true',
    'bash .llm/tools/release/watch-canary-e2e.sh "$E2E_RUN_ID"',
    'deno task release:canary-label',
    '-f state=success',
  ];
  let previous = -1;
  for (const needle of ordered) {
    const index = source.indexOf(needle, previous + 1);
    assert(index > previous, `${needle} must appear in mandatory execution order`);
    previous = index;
  }

  for (
    const permission of [
      'actions: write',
      'contents: write',
      'id-token: write',
      'issues: write',
      'pull-requests: write',
      'statuses: write',
    ]
  ) {
    assertStringIncludes(source, permission);
  }
  assertStringIncludes(source, 'inputs[published-version]=$CANARY_VERSION');
  assertStringIncludes(source, 'context=release/canary-pair');
  assertStringIncludes(source, "if: inputs.republish-version == ''");
  assertStringIncludes(source, 'Canary partial publish:');
  assertStringIncludes(source, 'bash .llm/tools/release/canary-failure-description.sh');
  assertStringIncludes(source, 'E2E_STATE: ${{ steps.e2e.outputs.state }}');
  assertStringIncludes(source, 'E2E_CONCLUSION: ${{ steps.e2e.outputs.conclusion }}');
  assertStringIncludes(source, 'report-jsr-publish-outcome.ts');
  assertStringIncludes(source, 'git push origin --delete "$CANARY_BRANCH"');
  assertStringIncludes(source, 'republish-version:');
  assertStringIncludes(source, "if: inputs.republish-version == ''");
  assertStringIncludes(source, "if: inputs.republish-version != ''");
  assertStringIncludes(
    source,
    'deno task release:canary -- "$TARGET_VERSION" --republish-version "$REPUBLISH_VERSION"',
  );
  assertStringIncludes(
    source,
    'deno task release:canary -- "$TARGET_VERSION" --output "$CANARY_RESULT"',
  );
  assertStringIncludes(source, 'version="$(jq -er \'.version\' "$CANARY_RESULT")"');
  assertStringIncludes(source, 'test "$version" != "null"');
  assertStringIncludes(source, '--published-version "$CANARY_VERSION"');
  assertStringIncludes(source, '--head "$SOURCE_SHA"');
  const notesStep = source.slice(
    source.indexOf('- name: Label published canary'),
    source.indexOf('- name: Delete ephemeral'),
  );
  assertStringIncludes(notesStep, "if: always() && needs.publish-canary.result == 'success'");
  assertStringIncludes(notesStep, '--production-e2e-outcome "$E2E_OUTCOME"');

  const cutStep = source.slice(
    source.indexOf('- name: Cut ephemeral canary branch and tag'),
    source.indexOf('- name: Verify same-semver canary republish'),
  );
  assertEquals(cutStep.includes('deno.json'), false);
  assertStringIncludes(source, 'echo "version=$version" >> "$GITHUB_OUTPUT"');
  assertStringIncludes(source, 'echo "tag=$tag" >> "$GITHUB_OUTPUT"');
  assertStringIncludes(source, 'echo "branch=${CUT_BRANCH:-}" >> "$GITHUB_OUTPUT"');
  assertStringIncludes(
    source,
    "if: always() && inputs.republish-version == '' && needs.prepare-and-tag.outputs.branch != ''",
  );
  const guard = source.indexOf('Verify same-semver canary republish');
  const readiness = source.indexOf('deno task publish:readiness');
  assert(
    guard >= 0 && guard < readiness,
    'republish identity guard must precede every publish step',
  );
  assertEquals(source.includes('make_latest'), false);
  assertEquals(source.includes('gh release'), false);
});

Deno.test('all workflow concurrency mappings are classified and repo-wide literals are bounded', async () => {
  const workflowDirectory = new URL('.github/workflows/', root);
  const workflowNames: string[] = [];
  for await (const entry of Deno.readDir(workflowDirectory)) {
    if (entry.isFile && entry.name.endsWith('.yml')) workflowNames.push(entry.name);
  }
  workflowNames.sort();
  assertEquals(workflowNames, [
    'charts-quality.yml',
    'ci.yml',
    'code-quality.yml',
    'command-postgres.yml',
    'deploy-container.yml',
    'docs-checks.yml',
    'docs-live-versions.yml',
    'e2e-cli-prod-local.yml',
    'e2e-cli-prod.yml',
    'e2e-cli.yml',
    'figma-component-library.yml',
    'fresh-ui-quality.yml',
    'generated-carriers.yml',
    'jsr-settings.yml',
    'pages.yml',
    'pr-metadata-gates.yml',
    'publish.yml',
    'release-canary.yml',
    'release-preview-controller.yml',
    'release-preview-publish.yml',
    'surface-diff.yml',
  ]);

  const blocks: ConcurrencyBlock[] = [];
  for (const workflow of workflowNames) {
    const source = await Deno.readTextFile(new URL(workflow, workflowDirectory));
    blocks.push(...readConcurrencyBlocks(workflow, parseWorkflowYaml(source, workflow)));
  }
  blocks.sort((left, right) =>
    `${left.workflow}:${left.scope}`.localeCompare(`${right.workflow}:${right.scope}`)
  );

  assertEquals(blocks, [
    {
      workflow: 'ci.yml',
      scope: 'workflow',
      group: 'ci-${{ github.workflow }}-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: true,
    },
    {
      workflow: 'command-postgres.yml',
      scope: 'workflow',
      group: 'command-postgres-${{ github.workflow }}-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: true,
    },
    {
      workflow: 'deploy-container.yml',
      scope: 'workflow',
      group: 'deploy-container-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: true,
    },
    {
      workflow: 'e2e-cli-prod-local.yml',
      scope: 'workflow',
      group: 'e2e-cli-prod-local-${{ github.workflow }}-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: false,
    },
    {
      workflow: 'e2e-cli-prod.yml',
      scope: 'workflow',
      group: 'e2e-cli-prod-${{ github.workflow }}-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: false,
    },
    {
      workflow: 'e2e-cli.yml',
      scope: 'jobs.scaffold-runtime',
      group: 'e2e-scaffold-runtime-v3-${{ github.event.pull_request.number || github.ref }}',
      classification: 'entity-keyed',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'e2e-cli.yml',
      scope: 'jobs.scaffold-runtime-drizzle',
      group:
        'e2e-scaffold-runtime-drizzle-v3-${{ github.event.pull_request.number || github.ref }}',
      classification: 'entity-keyed',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'e2e-cli.yml',
      scope: 'jobs.scaffold-runtime-sqlite',
      group: 'e2e-scaffold-runtime-sqlite-v3-${{ github.event.pull_request.number || github.ref }}',
      classification: 'entity-keyed',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'e2e-cli.yml',
      scope: 'workflow',
      group: 'e2e-cli-${{ github.workflow }}-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: true,
    },
    {
      workflow: 'generated-carriers.yml',
      scope: 'workflow',
      group: 'generated-carriers-main',
      classification: 'repo-wide literal',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'pages.yml',
      scope: 'jobs.deploy',
      group: 'pages-deploy',
      classification: 'repo-wide literal',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'pages.yml',
      scope: 'workflow',
      group:
        "pages-${{ github.ref == 'refs/heads/main' && format('main-{0}', github.run_id) || github.ref }}",
      classification: 'ref-templated',
      cancelInProgress: "${{ github.event_name == 'pull_request' }}",
    },
    {
      workflow: 'pr-metadata-gates.yml',
      scope: 'workflow',
      group: 'pr-metadata-gates-${{ github.event.pull_request.number }}',
      classification: 'entity-keyed',
      cancelInProgress: true,
    },
    {
      workflow: 'release-canary.yml',
      scope: 'workflow',
      group: 'release-canary-${{ inputs.republish-version || inputs.target-version }}',
      classification: 'entity-keyed',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'release-preview-controller.yml',
      scope: 'workflow',
      group: 'release-preview-controller-${{ inputs.target-version }}-${{ inputs.stage }}',
      classification: 'entity-keyed',
      cancelInProgress: false,
      queue: 'max',
    },
    {
      workflow: 'release-preview-publish.yml',
      scope: 'workflow',
      group: 'release-preview-publish-${{ github.ref }}',
      classification: 'ref-templated',
      cancelInProgress: false,
      queue: 'max',
    },
  ]);

  for (const block of blocks) {
    if (block.classification.includes('repo-wide literal')) {
      assertEquals(
        block.queue,
        'max',
        `${block.workflow}:${block.scope} leaves a repo-wide literal group unbounded`,
      );
    }
  }
});

Deno.test('stable publisher uses composed readiness before provisioning and real publish', async () => {
  const source = await Deno.readTextFile(new URL('.github/workflows/publish.yml', root));
  const readiness = source.indexOf('deno task publish:readiness');
  const canaryPair = source.indexOf('.llm/tools/release/verify-canary-pair.ts');
  const provisioning = source.indexOf('.llm/tools/release/jsr-provision-packages.ts');
  const preflight = source.indexOf('.llm/tools/release/run-publish.ts --preflight');
  const publish = source.indexOf('.llm/tools/release/run-publish.ts\n', preflight + 1);
  const versionGuard = source.indexOf('.llm/tools/release/assert-release-version.ts');
  const registryGuard = source.indexOf(
    '.llm/tools/release/report-jsr-publish-outcome.ts',
    publish + 1,
  );
  assert(canaryPair >= 0 && canaryPair < readiness);
  assertStringIncludes(source, 'fetch-depth: 0');
  assert(versionGuard >= 0 && versionGuard < canaryPair);
  const versionGuardStep = source.slice(
    source.lastIndexOf('- name:', versionGuard),
    source.indexOf('- name:', versionGuard),
  );
  assertStringIncludes(versionGuardStep, "if: steps.release.outputs.dry_run != 'true'");
  assert(readiness < provisioning);
  assert(provisioning < preflight && preflight < publish);
  assert(publish < registryGuard);
  const publishJob = source.slice(
    source.indexOf('  publish:'),
    source.indexOf('  sync-jsr-settings:'),
  );
  assertStringIncludes(
    publishJob,
    "if: needs.verify-and-readiness.outputs.dry_run != 'true' && startsWith(github.ref, 'refs/tags/v')",
  );
  const registryGuardStep = source.slice(
    source.lastIndexOf('- name:', registryGuard),
    source.indexOf('- name: Write published version'),
  );
  assertStringIncludes(registryGuardStep, '--require-complete');
  assertEquals(registryGuardStep.includes('failure()'), false);
});

Deno.test('stable canary-pair verifier has one exact executable grant', async () => {
  const denoConfig = JSON.parse(await Deno.readTextFile(new URL('deno.json', root))) as {
    tasks: Record<string, string>;
  };
  const workflow = await Deno.readTextFile(new URL('.github/workflows/publish.yml', root));
  const taskCommand = denoConfig.tasks['release:verify-canary-pair'];
  const workflowCommand = workflow.match(
    /^\s*run: (deno run .*verify-canary-pair\.ts.*)$/m,
  )?.[1];
  const taskGrant = taskCommand.match(/--allow-run=([^\s]+)/)?.[1]?.split(',').sort();
  const workflowGrant = workflowCommand?.match(/--allow-run=([^\s]+)/)?.[1]?.split(',').sort();

  assertEquals(taskGrant, ['deno', 'git']);
  assertEquals(workflowGrant, ['deno', 'git']);
  assertStringIncludes(workflowCommand ?? '', '--repo "$GITHUB_REPOSITORY"');
  assertEquals(workflow.includes('deno task release:verify-canary-pair'), false);
});

Deno.test('stable workflow recovery bypasses an immutable tag task and reaches a content verdict', async () => {
  const workflow = await Deno.readTextFile(new URL('.github/workflows/publish.yml', root));
  const workflowCommand = workflow.match(
    /^\s*run: (deno run .*verify-canary-pair\.ts.*)$/m,
  )?.[1];
  assert(workflowCommand, 'trusted workflow verifier command must exist');

  const fixture = await Deno.makeTempDir({ prefix: 'netscript-publish-recovery-' });
  try {
    await Deno.mkdir(`${fixture}/.llm/tools/release`, { recursive: true });
    const tagConfig = JSON.parse(await Deno.readTextFile(new URL('deno.json', root))) as {
      tasks: Record<string, string>;
      imports?: Record<string, string>;
      catalog?: Record<string, string>;
    };
    tagConfig.tasks['release:verify-canary-pair'] =
      'deno run --allow-net=api.github.com --allow-env=GH_TOKEN ' +
      '--allow-run=git --allow-read .llm/tools/release/verify-canary-pair.ts';
    await Deno.writeTextFile(
      `${fixture}/deno.json`,
      // Catalog-backed imports need their declarations even in the isolated historical-task fixture.
      JSON.stringify({
        tasks: tagConfig.tasks,
        imports: tagConfig.imports,
        catalog: tagConfig.catalog,
      }),
    );
    const verifierModule = new URL('./verify-canary-pair.ts', import.meta.url).href;
    const releaseModule = new URL('./github-release.ts', import.meta.url).href;
    await Deno.writeTextFile(
      `${fixture}/.llm/tools/release/verify-canary-pair.ts`,
      `import { parseRepo } from ${JSON.stringify(verifierModule)};
import { verifyGreenCanaryPair } from ${JSON.stringify(releaseModule)};
for (const [command, args] of [['git', ['--version']], ['deno', ['eval', '']]]) {
  const result = await new Deno.Command(command, { args }).output();
  if (!result.success) throw new Error(command + ' subprocess failed');
}
const repo = parseRepo(Deno.args);
await verifyGreenCanaryPair(repo, 'fixture-token', Deno.cwd(), {
  revParse: () => Promise.resolve('immutable-tag-sha'),
  changedFiles: () => Promise.resolve(['source.ts']),
  releaseFiles: () => Promise.resolve(['deno.json']),
  fileAtRevision: () => Promise.resolve(''),
  request: () => Promise.resolve({ status: 200, ok: true, body: { statuses: [] } }),
});
`,
    );

    const oldConfig = JSON.parse(await Deno.readTextFile(`${fixture}/deno.json`)) as {
      tasks: Record<string, string>;
    };
    const oldTaskArgv = oldConfig.tasks['release:verify-canary-pair'].split(/\s+/);
    const oldTaskResult = await new Deno.Command(oldTaskArgv[0], {
      args: [...oldTaskArgv.slice(1), '--repo', 'rickylabs/netscript'],
      cwd: fixture,
      env: { GH_TOKEN: 'immutable-tag-recovery-fixture' },
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const oldTaskStderr = new TextDecoder().decode(oldTaskResult.stderr);
    assertEquals(oldTaskResult.success, false, 'the immutable tag task must reproduce the defect');
    assertStringIncludes(oldTaskStderr, 'Requires run access to "deno"');

    const workflowArgv = workflowCommand.split(/\s+/).map((arg) =>
      arg === '"$GITHUB_REPOSITORY"' ? 'rickylabs/netscript' : arg
    );
    const result = await new Deno.Command(workflowArgv[0], {
      args: workflowArgv.slice(1),
      cwd: fixture,
      env: { GH_TOKEN: 'immutable-tag-recovery-fixture' },
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const stderr = new TextDecoder().decode(result.stderr);

    assertEquals(result.success, false, 'the simulated content verdict must fail closed');
    assertStringIncludes(
      stderr,
      'Stable publication blocked: immutable-tag-sha has no green release/canary-pair status',
    );
    assertStringIncludes(stderr, 'current commit contains non-version changes');
    assertEquals(stderr.includes('Requires run access'), false);
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

Deno.test('production E2E waits for JSR propagation for explicit canary dispatches', async () => {
  const source = await Deno.readTextFile(new URL('.github/workflows/e2e-cli-prod.yml', root));
  const waitStep = source.slice(
    source.indexOf('- name: Wait for JSR propagation'),
    source.indexOf('- name: Install published CLI from JSR'),
  );
  assertStringIncludes(waitStep, 'sleep 120');
  assertEquals(waitStep.includes('if:'), false);
});

Deno.test('production README E2E uploads both durable cleanup receipts', async () => {
  const source = await Deno.readTextFile(new URL('.github/workflows/e2e-cli-prod.yml', root));
  assertStringIncludes(
    source,
    '.llm/tmp/gate-receipts/readme.quickstart/cleanup.aspire-stop.receipt.json',
  );
  assertStringIncludes(
    source,
    '.llm/tmp/gate-receipts/readme.quickstart/cleanup.aspire-stop.json',
  );
});

Deno.test('production README starts with fresh application state and permits image caches', async () => {
  const source = await Deno.readTextFile(new URL('.github/workflows/e2e-cli-prod.yml', root));
  const readme = source.indexOf('- name: Root README Quickstart E2E');
  assert(readme > 0);
  const before = source.slice(0, readme);
  assertStringIncludes(before, 'path: ~/.nuget/packages');
  assertStringIncludes(before, 'key: nuget-aspire-${{ runner.os }}-17.0.2-v1');
  assertEquals(
    before.includes('path: ~/.aspire'),
    false,
    'generated AppHost state must stay fresh',
  );
  assertEquals(
    before.includes('deno task e2e:cli run'),
    false,
    'no runtime suite may warm the runner',
  );
  assertEquals(before.includes('- name: Install published CLI from JSR'), false);
  assertEquals(before.includes('- name: Public init smoke from JSR CLI'), false);
  assertStringIncludes(before, '- name: Verify cold README baseline');
  assertStringIncludes(before, '[.appHosts, .containers, .volumes, .networks] | all(. == 0)');
  assertEquals(
    before.includes("jq -e 'all(.[]; . == 0)'"),
    false,
    'cached images must not gate readiness',
  );
  for (const field of ['appHosts', 'containers', 'images', 'volumes', 'networks']) {
    assertStringIncludes(before, `--argjson ${field} `);
  }
  const upload = source.slice(source.indexOf('- name: Upload production E2E artifacts'));
  assertStringIncludes(upload, '.llm/tmp/readme-cold-baseline.json');
});

Deno.test('RFC 0025 workflow-confinement gate: all publish, canary, and preview workflows enforce ref allowlists, job-scoped OIDC, deployment environments, and fail-closed verification', async () => {
  const controllerSource = await Deno.readTextFile(
    new URL('.github/workflows/release-preview-controller.yml', root),
  );
  const publisherSource = await Deno.readTextFile(
    new URL('.github/workflows/release-preview-publish.yml', root),
  );
  const canarySource = await Deno.readTextFile(
    new URL('.github/workflows/release-canary.yml', root),
  );
  const stableSource = await Deno.readTextFile(
    new URL('.github/workflows/publish.yml', root),
  );

  // NONE of the four release workflows may ever grant workflow-level OIDC or write permissions.
  for (
    const [name, source] of [
      ['release-preview-controller.yml', controllerSource],
      ['release-preview-publish.yml', publisherSource],
      ['release-canary.yml', canarySource],
      ['publish.yml', stableSource],
    ] as const
  ) {
    const parsed = parseWorkflowYaml(source, name);
    assertEquals(
      parsed.scalars.get('permissions'),
      '{}',
      `${name} must declare least-privilege workflow-level permissions: {}`,
    );
    assertEquals(
      parsed.scalars.get('permissions.id-token'),
      undefined,
      `${name} must never grant workflow-level id-token`,
    );
    assertEquals(
      parsed.scalars.get('permissions.contents'),
      undefined,
      `${name} must never grant workflow-level contents`,
    );
  }

  // Preview workflows must never touch GitHub Releases, release/canary-pair, or Latest badge.
  for (
    const [name, source] of [
      ['release-preview-controller.yml', controllerSource],
      ['release-preview-publish.yml', publisherSource],
    ] as const
  ) {
    assertEquals(source.includes('gh release'), false, `${name} must never manage GitHub Releases`);
    assertEquals(
      source.includes('release/canary-pair'),
      false,
      `${name} must never touch release/canary-pair status`,
    );
    assertEquals(source.includes('make_latest'), false, `${name} must never touch Latest badge`);
  }

  // Canary workflow confinement: ref/tag allowlist on every job, JSR_API_TOKEN isolated in
  // check-budget + provision-jsr, id-token: write granted ONLY in publish-canary under
  // release-canary-publish environment with zero JSR_API_TOKEN or contents: write.
  const canaryDoc = parseWorkflowYaml(canarySource, 'release-canary.yml');
  for (
    const job of [
      'check-budget',
      'prepare-and-tag',
      'provision-jsr',
      'publish-canary',
      'verify-and-finalize',
    ]
  ) {
    const jobIf = String(canaryDoc.scalars.get(`jobs.${job}.if`) ?? '');
    assertStringIncludes(
      jobIf,
      "github.ref == 'refs/heads/main'",
      `release-canary.yml job ${job} must enforce ref allowlist`,
    );
    assertStringIncludes(
      jobIf,
      "github.repository == 'rickylabs/netscript'",
      `release-canary.yml job ${job} must enforce repository allowlist`,
    );
  }
  assertEquals(canaryDoc.scalars.get('jobs.check-budget.environment'), 'release-canary-provision');
  assertEquals(canaryDoc.scalars.get('jobs.provision-jsr.environment'), 'release-canary-provision');
  assertEquals(canaryDoc.scalars.get('jobs.publish-canary.environment'), 'release-canary-publish');
  assertEquals(canaryDoc.scalars.get('jobs.publish-canary.permissions.id-token'), 'write');
  assertEquals(canaryDoc.scalars.get('jobs.publish-canary.permissions.contents'), 'read');
  assertEquals(
    [...canarySource.matchAll(/id-token\s*:\s*write/g)].length,
    1,
    'release-canary.yml must grant id-token: write in publish-canary only',
  );
  const canaryPublishSlice = canarySource.slice(
    canarySource.indexOf('  publish-canary:'),
    canarySource.indexOf('  verify-and-finalize:'),
  );
  assertEquals(
    canaryPublishSlice.includes('JSR_API_TOKEN'),
    false,
    'release-canary.yml OIDC publish-canary job must not receive JSR_API_TOKEN',
  );

  // Stable publish.yml confinement: v* tag allowlist for real OIDC publish under
  // release-stable-publish environment, JSR_API_TOKEN isolated in provision-jsr and
  // sync-jsr-settings, id-token: write granted ONLY in publish with zero JSR_API_TOKEN.
  const stableDoc = parseWorkflowYaml(stableSource, 'publish.yml');
  for (
    const job of [
      'verify-and-readiness',
      'provision-jsr',
      'publish-dry-run',
      'publish',
      'sync-jsr-settings',
      'update-github-release',
    ]
  ) {
    const jobIf = String(stableDoc.scalars.get(`jobs.${job}.if`) ?? '');
    assertStringIncludes(
      jobIf,
      "startsWith(github.ref, 'refs/tags/v')",
      `publish.yml job ${job} must enforce v* tag allowlist`,
    );
    assertStringIncludes(
      jobIf,
      "github.repository == 'rickylabs/netscript'",
      `publish.yml job ${job} must enforce repository allowlist`,
    );
  }
  assertEquals(stableDoc.scalars.get('jobs.provision-jsr.environment'), 'release-stable-provision');
  assertEquals(stableDoc.scalars.get('jobs.publish.environment'), 'release-stable-publish');
  assertEquals(stableDoc.scalars.get('jobs.publish.permissions.id-token'), 'write');
  assertEquals(stableDoc.scalars.get('jobs.publish.permissions.contents'), 'read');
  assertEquals(
    [...stableSource.matchAll(/id-token\s*:\s*write/g)].length,
    1,
    'publish.yml must grant id-token: write in publish job only',
  );
  const stablePublishSlice = stableSource.slice(
    stableSource.indexOf('  publish:'),
    stableSource.indexOf('  sync-jsr-settings:'),
  );
  assertEquals(
    stablePublishSlice.includes('JSR_API_TOKEN'),
    false,
    'publish.yml OIDC publish job must not receive JSR_API_TOKEN',
  );
  // F1 & F2: real publish from non-tag ref (e.g. main with inputs.tag) and mismatched inputs.tag fail closed.
  assertStringIncludes(
    stableSource,
    'if [ "$dry_run" != "true" ] && [[ "${GITHUB_REF:-}" != refs/tags/v* ]]; then',
  );
  assertStringIncludes(
    stableSource,
    'inputs.tag ($INPUT_TAG) does not match dispatched tag ref ($GITHUB_REF_NAME)',
  );
  assertEquals(
    canaryDoc.scalars.get('jobs.prepare-and-tag.environment'),
    'release-canary-provision',
  );

  // Controller dispatch-publish must default to false so a human JSR scope member dispatches
  // release-preview-publish.yml (preventing JSR actorNotScopeMember failures on github-actions[bot]).
  assertEquals(
    parseWorkflowYaml(controllerSource, 'release-preview-controller.yml').scalars.get(
      'on.workflow_dispatch.inputs.dispatch-publish.default',
    ),
    false,
    'release-preview-controller.yml dispatch-publish must default to false',
  );

  // Controller confinement: main-only ref allowlist on all 3 jobs, zero OIDC anywhere,
  // JSR_API_TOKEN isolated to reviewed-main `allocate-and-check-budget` (never checks out S!),
  // candidate-tree prep isolated to unprivileged `prepare-release-tree` (`contents: read` only,
  // zero secrets), and `contents: write` + `actions: write` isolated to reviewed-main `verify-and-tag`.
  const controllerDoc = parseWorkflowYaml(controllerSource, 'release-preview-controller.yml');
  assertEquals(
    /id-token\s*:\s*write/.test(controllerSource),
    false,
    'preview controller must never request id-token: write (block or flow style)',
  );
  for (const job of ['allocate-and-check-budget', 'prepare-release-tree', 'verify-and-tag']) {
    assertEquals(
      controllerDoc.scalars.get(`jobs.${job}.if`),
      "github.ref == 'refs/heads/main' && github.repository == 'rickylabs/netscript'",
      `controller job ${job} must confine execution to refs/heads/main`,
    );
  }
  for (const envJob of ['allocate-and-check-budget', 'verify-and-tag']) {
    assertEquals(
      controllerDoc.scalars.get(`jobs.${envJob}.environment`),
      'preview-controller',
      `controller job ${envJob} must require preview-controller environment`,
    );
  }
  assertEquals(
    controllerDoc.scalars.get('jobs.allocate-and-check-budget.permissions.contents'),
    'read',
  );
  assertEquals(
    controllerDoc.scalars.get('jobs.prepare-release-tree.permissions.contents'),
    'read',
  );
  assertEquals(
    controllerDoc.scalars.get('jobs.prepare-release-tree.permissions.actions'),
    undefined,
  );
  assertEquals(
    controllerDoc.scalars.get('jobs.verify-and-tag.permissions.contents'),
    'write',
  );

  const allocateJobSlice = controllerSource.slice(
    controllerSource.indexOf('  allocate-and-check-budget:'),
    controllerSource.indexOf('  prepare-release-tree:'),
  );
  assertEquals(
    allocateJobSlice.includes('git checkout'),
    false,
    'allocate-and-check-budget (holding JSR_API_TOKEN) must never check out candidate S',
  );
  assertStringIncludes(allocateJobSlice, '--candidate-sha "$SOURCE_SHA"');

  const prepareTreeSlice = controllerSource.slice(
    controllerSource.indexOf('  prepare-release-tree:'),
    controllerSource.indexOf('  verify-and-tag:'),
  );
  assertEquals(
    prepareTreeSlice.includes('JSR_API_TOKEN'),
    false,
    'prepare-release-tree must not receive JSR_API_TOKEN',
  );

  const verifyTagSlice = controllerSource.slice(controllerSource.indexOf('  verify-and-tag:'));
  assertEquals(
    verifyTagSlice.includes('JSR_API_TOKEN'),
    false,
    'verify-and-tag must not receive JSR_API_TOKEN',
  );
  assertEquals(
    verifyTagSlice.includes('git checkout'),
    false,
    'verify-and-tag (holding contents:write) must never check out candidate S or R',
  );

  assertStringIncludes(controllerSource, 'verify-trusted-workflow');
  assertStringIncludes(controllerSource, '--include-remote-tags');
  assertStringIncludes(controllerSource, '.llm/tools/release/cut-preview.ts');
  assertStringIncludes(controllerSource, '.llm/tools/release/tag-preview-bundle.ts');
  assertStringIncludes(controllerSource, 'release-preview-publish.yml/dispatches');
  // F3: all RFC manifest table operator fields must be exposed and threaded through verify-and-tag.
  for (
    const inputFlag of [
      '--stable-base',
      '--included-prs',
      '--excluded-features',
      '--reversions',
      '--migration-notes',
      '--source-test-evidence',
      '--external-pins',
    ]
  ) {
    assertStringIncludes(verifyTagSlice, inputFlag);
  }

  // Publisher confinement: preview-* tag allowlist on every job, JSR_API_TOKEN isolated in
  // provision-jsr (with strictly scoped Deno permissions), id-token: write granted ONLY in
  // publish-preview under preview-publish environment, and mandatory verify-tag-identity ->
  // provision-jsr -> publish-preview -> dispatch-pinned-e2e -> archive-receipt chain.
  const publisherDoc = parseWorkflowYaml(publisherSource, 'release-preview-publish.yml');
  for (
    const job of [
      'verify-tag-identity',
      'provision-jsr',
      'publish-preview',
      'dispatch-pinned-e2e',
      'archive-receipt',
    ]
  ) {
    const jobIf = String(publisherDoc.scalars.get(`jobs.${job}.if`) ?? '');
    assertStringIncludes(
      jobIf,
      "startsWith(github.ref, 'refs/tags/preview-')",
      `publisher job ${job} must enforce preview-* tag allowlist`,
    );
    assertStringIncludes(
      jobIf,
      "github.repository == 'rickylabs/netscript'",
      `publisher job ${job} must enforce repository allowlist`,
    );
  }

  assertEquals(publisherDoc.scalars.get('jobs.provision-jsr.environment'), 'preview-provision');
  assertEquals(publisherDoc.scalars.get('jobs.publish-preview.environment'), 'preview-publish');
  assertEquals(
    publisherDoc.scalars.get('jobs.publish-preview.permissions.id-token'),
    'write',
  );
  assertEquals(
    publisherDoc.scalars.get('jobs.publish-preview.permissions.contents'),
    'read',
  );
  for (
    const nonOidcJob of [
      'verify-tag-identity',
      'provision-jsr',
      'dispatch-pinned-e2e',
      'archive-receipt',
    ]
  ) {
    assertEquals(
      publisherDoc.scalars.get(`jobs.${nonOidcJob}.permissions.id-token`),
      undefined,
      `publisher job ${nonOidcJob} must not receive id-token: write`,
    );
  }

  // F6: Raw-source check defeats flow-style permissions bypasses — `id-token: write` may appear
  // once and ONLY inside `publish-preview`.
  const idTokenMatches = [...publisherSource.matchAll(/id-token\s*:\s*write/g)];
  assertEquals(idTokenMatches.length, 1, 'id-token: write must appear exactly once in publisher');

  const provisionJobSlice = publisherSource.slice(
    publisherSource.indexOf('  provision-jsr:'),
    publisherSource.indexOf('  publish-preview:'),
  );
  assertStringIncludes(provisionJobSlice, '--allow-net=api.jsr.io');
  assertStringIncludes(provisionJobSlice, '--allow-env=JSR_API_TOKEN');
  assertEquals(
    /deno run[^\n]*--allow-net\s/.test(provisionJobSlice),
    false,
    'provision-jsr must not grant unscoped --allow-net',
  );

  const publishJobSlice = publisherSource.slice(
    publisherSource.indexOf('  publish-preview:'),
    publisherSource.indexOf('  dispatch-pinned-e2e:'),
  );
  assertEquals(
    publishJobSlice.includes('JSR_API_TOKEN'),
    false,
    'OIDC publish-preview job must not receive JSR_API_TOKEN',
  );
  assertEquals(
    publishJobSlice.includes('publish:readiness'),
    false,
    'publish:readiness must run in unprivileged verify-tag-identity, not under id-token: write',
  );

  // F4: E2E head_sha === R binding and fail-closed always() receipt archiving are explicitly guarded.
  const e2eJobSlice = publisherSource.slice(
    publisherSource.indexOf('  dispatch-pinned-e2e:'),
    publisherSource.indexOf('  archive-receipt:'),
  );
  assertStringIncludes(
    e2eJobSlice,
    'e2e_head_sha="$(gh api "/repos/${GITHUB_REPOSITORY}/actions/runs/${run_id}" --jq \'.head_sha\')"',
  );
  assertStringIncludes(e2eJobSlice, 'if [[ "$e2e_head_sha" != "$EXPECTED_R" ]]; then');

  const archiveJobIf = String(publisherDoc.scalars.get('jobs.archive-receipt.if') ?? '');
  assertStringIncludes(archiveJobIf, 'always()');
  assertStringIncludes(archiveJobIf, "needs.verify-tag-identity.result == 'success'");

  // F7 & F8a: Strip YAML comment lines first so comments cannot mask real commands, then verify
  // EVERY `deno run` invocation in `release-preview-publish.yml` and privileged controller jobs
  // passes `--no-config` and `--no-lock`.
  for (
    const [label, slice] of [
      ['controller allocate-and-check-budget', allocateJobSlice],
      ['controller verify-and-tag', verifyTagSlice],
      ['publisher (all jobs)', publisherSource],
    ] as const
  ) {
    const uncommented = slice
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n')
      .replace(/\\\n\s*/g, ' ');
    const denoRunLines = uncommented
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /\bdeno run\b/.test(line));
    assert(denoRunLines.length > 0, `Expected deno run invocations in ${label}`);
    for (const invocation of denoRunLines) {
      assertStringIncludes(
        invocation,
        '--no-config',
        `${label} deno run missing --no-config: ${invocation}`,
      );
      assertStringIncludes(
        invocation,
        '--no-lock',
        `${label} deno run missing --no-lock: ${invocation}`,
      );
    }
  }

  const orderedPublisherSteps = [
    '.llm/tools/release/preview.ts verify-tag',
    '--expected-commit "$GITHUB_SHA"',
    '--verify-trusted-workflow',
    'deno task publish:readiness',
    '.llm/tools/release/check-jsr-publish-budget.ts',
    '.llm/tools/release/jsr-provision-packages.ts',
    '.llm/tools/release/run-publish.ts --dry-run',
    '.llm/tools/release/run-publish.ts --preflight',
    '.llm/tools/release/run-publish.ts\n',
    '.llm/tools/release/report-jsr-publish-outcome.ts',
    '--require-complete',
    '.llm/tools/release/verify-jsr-provenance.ts',
    '--workflow-path .github/workflows/release-preview-publish.yml',
    '--require-pass',
    'e2e-cli-prod.yml/dispatches',
    'bash .llm/tools/release/watch-canary-e2e.sh "$E2E_RUN_ID"',
    '.llm/tools/release/archive-release-receipt.ts',
  ];
  let cursor = -1;
  for (const needle of orderedPublisherSteps) {
    const idx = publisherSource.indexOf(needle, cursor + 1);
    assert(idx > cursor, `release-preview-publish.yml missing ordered step: ${needle}`);
    cursor = idx;
  }
});
