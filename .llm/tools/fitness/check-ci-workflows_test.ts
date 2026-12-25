import { assert, assertEquals } from '@std/assert';
import {
  auditWorkflowCollection,
  checkCiWorkflows,
  type CiWorkflowPolicy,
} from './check-ci-workflows.ts';

const ROOT = new URL('../../../', import.meta.url).pathname;

async function loadLiveInputs(): Promise<{
  workflows: Map<string, string>;
  policy: CiWorkflowPolicy;
}> {
  const policy = JSON.parse(
    await Deno.readTextFile(new URL('./ci-workflow-policy.json', import.meta.url)),
  ) as CiWorkflowPolicy;
  const workflows = new Map<string, string>();
  for await (const entry of Deno.readDir(new URL('../../../.github/workflows', import.meta.url))) {
    if (entry.isFile && (entry.name.endsWith('.yml') || entry.name.endsWith('.yaml'))) {
      workflows.set(
        entry.name,
        await Deno.readTextFile(
          new URL(`../../../.github/workflows/${entry.name}`, import.meta.url),
        ),
      );
    }
  }
  return { workflows, policy };
}

Deno.test('F-23: live repository workflows satisfy ci-workflow-policy.json', async () => {
  const report = await checkCiWorkflows(ROOT);
  assertEquals(report.findings, [], JSON.stringify(report.findings, null, 2));
  assertEquals(report.ok, true);
  assertEquals(report.workflowsChecked, 22);
});

Deno.test('F-23: pages.yml utility-browser schemes match docs.playwright.config.ts projects', async () => {
  const pages = await Deno.readTextFile(
    new URL('../../../.github/workflows/pages.yml', import.meta.url),
  );
  const config = await Deno.readTextFile(
    new URL('../../../tools/fresh-ui-browser/docs.playwright.config.ts', import.meta.url),
  );
  const jobSchemes = /^ +scheme: \[(.+)\]$/m.exec(pages)![1].split(', ').map((s) => s.trim());
  const configSchemes = /projects: \(\[(.+)\] as const\)/.exec(config)![1]
    .replaceAll("'", '')
    .split(', ')
    .map((s) => s.trim());
  assertEquals(jobSchemes, configSchemes);
});

Deno.test('F-23 negative control: unlisted workflow and unguarded new PR job fail closed', async () => {
  const { workflows, policy } = await loadLiveInputs();
  workflows.set('rogue-unregistered.yml', 'name: rogue\non: push\njobs: {}\n');
  workflows.set(
    'ci.yml',
    workflows.get('ci.yml')! + '\n  sneaky-job:\n    runs-on: ubuntu-latest\n    steps: []\n',
  );
  const findings = auditWorkflowCollection(workflows, policy);
  assert(
    findings.some((f) =>
      f.workflow === 'rogue-unregistered.yml' && f.rule === 'F-23:unlisted-workflow'
    ),
  );
  assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:unguarded-pr-job'));
});

Deno.test('F-23 negative control: missing concurrency or repo-wide literal without queue: max fails', async () => {
  const { workflows, policy } = await loadLiveInputs();
  workflows.set(
    'charts-quality.yml',
    workflows.get('charts-quality.yml')!.replace(/concurrency:\n(?: {2}.*\n)+/, ''),
  );
  workflows.set(
    'pages.yml',
    workflows.get('pages.yml')!.replace('      queue: max\n', ''),
  );
  const findings = auditWorkflowCollection(workflows, policy);
  assert(
    findings.some((f) =>
      f.workflow === 'charts-quality.yml' && f.rule === 'F-23:concurrency-missing'
    ),
  );
  assert(
    findings.some((f) =>
      f.workflow === 'pages.yml' && f.rule === 'F-23:concurrency-repo-wide-queue'
    ),
  );
});

Deno.test('F-23 negative control: missing ready_for_review, draft guard, next parity, or push paths parity fails', async () => {
  const { workflows, policy } = await loadLiveInputs();
  workflows.set(
    'ci.yml',
    workflows.get('ci.yml')!.replace(', ready_for_review', ''),
  );
  workflows.set(
    'command-postgres.yml',
    workflows.get('command-postgres.yml')!.replace(
      "    if: github.event_name != 'pull_request' || github.event.pull_request.draft == false\n",
      '',
    ),
  );
  workflows.set(
    'pages.yml',
    workflows.get('pages.yml')!
      .replace('branches: [main, next]', 'branches: [main]')
      .replace(
        '  push:\n    branches: [main, next]\n    paths:\n      - apps/docs/**\n',
        '  push:\n    branches: [main, next]\n    paths:\n',
      ),
  );
  const findings = auditWorkflowCollection(workflows, policy);
  assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:ready-for-review'));
  assert(
    findings.some((f) => f.workflow === 'command-postgres.yml' && f.rule === 'F-23:draft-guard'),
  );
  assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:pr-branch-parity'));
  assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:push-paths-parity'));
});

Deno.test('F-23 negative control: fail-open classify guards, condition bypasses (|| true / && false), and job continue-on-error fail', async () => {
  const { workflows, policy } = await loadLiveInputs();
  workflows.set(
    'ci.yml',
    workflows.get('ci.yml')!
      .replace(
        "needs.classify.outputs.needs_deno != 'false'",
        "needs.classify.outputs.needs_deno == 'true'",
      )
      .replace(
        '  check-test-shard:\n',
        '  check-test-shard:\n    continue-on-error: ${{ true }}\n',
      ),
  );
  workflows.set(
    'pages.yml',
    workflows.get('pages.yml')!.replace(
      "  deploy:\n    if: github.event_name != 'pull_request'",
      "  deploy:\n    if: true || github.event_name != 'pull_request'",
    ),
  );
  workflows.set(
    'fresh-ui-quality.yml',
    workflows.get('fresh-ui-quality.yml')!.replace(
      "      !cancelled() && needs.classify.result != 'skipped'",
      "      !cancelled() && needs.classify.result != 'skipped' && false",
    ),
  );
  const findings = auditWorkflowCollection(workflows, policy);
  assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:fail-closed-classify'));
  assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:job-continue-on-error'));
  assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:job-if-bypass'));
  assert(
    findings.some((f) =>
      f.workflow === 'fresh-ui-quality.yml' && f.rule === 'F-23:classify-draft-delegation'
    ),
  );
});

Deno.test('F-23 negative control: step || true, shell comments, expression continue-on-error, and moved deploy steps fail', async () => {
  const { workflows, policy } = await loadLiveInputs();
  workflows.set(
    'pages.yml',
    workflows.get('pages.yml')!
      .replace('run: deno task docs:snippets', 'run: deno task docs:snippets || true')
      .replace('run: deno task verify', 'run: "# deno task verify"')
      .replace('scheme: [light, dark]', 'scheme: [light]')
      .replace(
        '  live-versions:\n    name: Compare the live pages with JSR\n',
        '  live-versions:\n    name: Compare the live pages with JSR\n    if: always()\n',
      )
      .replace('tools/docs-site/assemble-channels.ts', 'tools/docs-site/moved.ts'),
  );
  workflows.set(
    'fresh-ui-quality.yml',
    workflows.get('fresh-ui-quality.yml')!.replace(
      "      - name: Exact axe baseline contract\n        if: env.RUN == 'true'\n",
      "      - name: Exact axe baseline contract\n        if: env.RUN == 'true'\n        continue-on-error: ${{ true }}\n",
    ),
  );
  const findings = auditWorkflowCollection(workflows, policy);
  assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:step-ordering'));
  assert(
    findings.some((f) =>
      f.workflow === 'pages.yml' && f.rule === 'F-23:required-step' && f.message.includes('verify')
    ),
  );
  assert(
    findings.some((f) =>
      f.workflow === 'pages.yml' && f.rule === 'F-23:required-step' &&
      f.message.includes('Assemble multi-channel')
    ),
  );
  assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:job-matrix'));
  assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:forbid-job-if'));
  assert(
    findings.some((f) => f.workflow === 'fresh-ui-quality.yml' && f.rule === 'F-23:step-ordering'),
  );
});

Deno.test('F-23 negative control: docs-checks.yml security confinement catches scalar/array on:, secrets[...], workflow env, write-all, missing ref: main, reusable workflows, and pages rename', async () => {
  // 1. Scalar `on: pull_request_target`
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!.replace(
        /^on:\n(?: {2}.*\n)+/m,
        'on: pull_request_target\n',
      ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:forbidden-event'),
    );
  }
  // 2. Array `on: [push, workflow_dispatch]`
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!.replace(
        /^on:\n(?: {2}.*\n)+/m,
        'on: [push, workflow_dispatch]\n',
      ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:forbidden-event'),
    );
  }
  // 3. secrets['X'], workflow-level env secret, permissions: write-all, missing ref: main, missing refs/heads/main, pages rename
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'pages.yml',
      workflows.get('pages.yml')!.replace('name: Deploy docs site to Pages', 'name: Renamed Pages'),
    );
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!
        .replace(
          'permissions:\n  contents: read',
          'permissions: write-all\nenv:\n  LEAK: ${{ secrets.TOP }}',
        )
        .replace("github.ref == 'refs/heads/main'", "github.ref != ''")
        .replace('          ref: main\n', '')
        .replace('run: deno task ${{ matrix.task }}', "run: echo ${{ secrets['SNEAKY'] }}"),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-permissions'
      ),
    );
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-workflow-env-secrets'
      ),
    );
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-workflow-run-target'
      ),
    );
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-main-ref'),
    );
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-env'),
    );
  }
  // 4. Unpinned reusable workflow with secrets: inherit
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')! +
        '\n  reusable:\n    uses: evil/repo/.github/workflows/x.yml@main\n    secrets: inherit\n',
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-sha-pin'),
    );
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-secrets-inherit'
      ),
    );
  }
});

Deno.test('F-23 negative control: release start-docs-build, daily cron, forbidden events, and comment-immune tokens fail', async () => {
  const { workflows, policy } = await loadLiveInputs();
  workflows.set(
    'e2e-cli-prod-local.yml',
    workflows.get('e2e-cli-prod-local.yml')!.replace(
      'on:\n  workflow_dispatch:',
      'on:\n  workflow_run:\n    workflows: ["publish"]\n    types: [completed]\n  workflow_dispatch:',
    ),
  );
  workflows.set(
    'publish.yml',
    workflows.get('publish.yml')!
      .replace('on:\n', 'on:\n  pull_request:\n')
      .replace('  start-docs-build:\n', '  removed-docs-build:\n'),
  );
  workflows.set(
    'docs-live-versions.yml',
    workflows.get('docs-live-versions.yml')!.replace("    - cron: '43 5 * * *'\n", ''),
  );
  workflows.set(
    'e2e-cli.yml',
    workflows.get('e2e-cli.yml')!.replaceAll('desktop-native-gate', 'removed-label') +
      '\n# desktop-native-gate\n',
  );
  const findings = auditWorkflowCollection(workflows, policy);
  assert(
    findings.some((f) =>
      f.workflow === 'e2e-cli-prod-local.yml' && f.rule === 'F-23:forbidden-event'
    ),
  );
  assert(findings.some((f) => f.workflow === 'publish.yml' && f.rule === 'F-23:forbidden-event'));
  assert(findings.some((f) => f.workflow === 'publish.yml' && f.rule === 'F-23:missing-job'));
  assert(
    findings.some((f) =>
      f.workflow === 'docs-live-versions.yml' && f.rule === 'F-23:schedule-cron'
    ),
  );
  assert(findings.some((f) => f.workflow === 'e2e-cli.yml' && f.rule === 'F-23:job-token'));
});

Deno.test('F-23 negative control: Pass 2 bypasses (|| exit 0, || echo, multiline ||, set +e, toJSON(secrets), mapping permissions, dispatch if drop/||, && vs || swap, upload artifact_name, apps-docs-test & wait-jsr-propagation)', async () => {
  // 1. Shell exit bypasses: || exit 0, || echo ok, multiline ||\n true, set +e
  for (
    const replacement of [
      'run: deno task docs:snippets || exit 0',
      'run: deno task docs:snippets || echo ok',
      'run: |\n          deno task docs:snippets ||\n            true',
      'run: |\n          set +e\n          deno task docs:snippets\n          exit 0',
    ]
  ) {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'pages.yml',
      workflows.get('pages.yml')!.replace('run: deno task docs:snippets', replacement),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:step-ordering'),
      `expected shell exit bypass to fail: ${replacement}`,
    );
  }

  // 2. docs-checks.yml: toJSON(secrets), mapping permissions { contents: write }, dropping workflow_dispatch/refs/heads/main, adding || github.ref != ''
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!
        .replace(
          'permissions:\n  contents: read',
          'permissions:\n  contents: write\nenv:\n  DUMP: ${{ toJSON(secrets) }}',
        )
        .replace(
          "github.repository == 'rickylabs/netscript' && github.event_name == 'workflow_dispatch' &&\n      github.ref == 'refs/heads/main'",
          "github.repository == 'rickylabs/netscript'",
        ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-permissions'
      ),
    );
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-workflow-env-secrets'
      ),
    );
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-main-ref'),
    );
  }
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!.replace(
        "github.ref == 'refs/heads/main'",
        "(github.ref == 'refs/heads/main' || github.ref != '')",
      ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-main-ref'),
    );
  }

  // 3. && vs || swap in RUN_FRESH_BROWSER and Documentation theme without pictures; stubbed apps-docs-test; upload-pages-artifact name mismatch; removed wait-jsr-propagation
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'ci.yml',
      workflows.get('ci.yml')!
        .replace(
          "RUN_FRESH_BROWSER: ${{ needs.classify.result != 'success' || needs.classify.outputs.needs_fresh_browser != 'false' }}",
          "RUN_FRESH_BROWSER: ${{ needs.classify.result != 'success' && needs.classify.outputs.needs_fresh_browser != 'false' }}",
        )
        .replace('deno task --cwd apps/docs test', 'echo skipped'),
    );
    workflows.set(
      'fresh-ui-quality.yml',
      workflows.get('fresh-ui-quality.yml')!.replace(
        "needs.classify.result != 'success' || needs.classify.outputs.needs_fresh_ui_theme != 'false'",
        "needs.classify.result != 'success' && needs.classify.outputs.needs_fresh_ui_theme != 'false'",
      ),
    );
    workflows.set(
      'pages.yml',
      workflows.get('pages.yml')!.replace(
        '          name: github-pages-${{ github.run_attempt }}\n',
        '          name: github-pages\n',
      ),
    );
    workflows.set(
      'e2e-cli-prod.yml',
      workflows.get('e2e-cli-prod.yml')!.replace(
        '.llm/tools/release/wait-jsr-propagation.ts',
        'echo skipped',
      ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:fail-closed-classify'));
    assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:required-step'));
    assert(
      findings.some((f) =>
        f.workflow === 'fresh-ui-quality.yml' && f.rule === 'F-23:required-step'
      ),
    );
    assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:required-step'));
    assert(
      findings.some((f) => f.workflow === 'e2e-cli-prod.yml' && f.rule === 'F-23:required-step'),
    );
  }
});

Deno.test('F-23 negative control: Pass 3 bypasses (unquoted YAML if: false, format("{0}", toJSON(secrets)), ; : / if ! cmd, negated event/ref guards, unanchored step if)', async () => {
  // 1. Unquoted YAML boolean `if: false` on required step ordering and required job step
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'pages.yml',
      workflows.get('pages.yml')!.replace(
        "      - name: Check documentation snippets\n        if: env.RUN == 'true'",
        '      - name: Check documentation snippets\n        if: false',
      ),
    );
    workflows.set(
      'e2e-cli-prod.yml',
      workflows.get('e2e-cli-prod.yml')!.replace(
        '      - name: Wait for JSR propagation\n',
        '      - name: Wait for JSR propagation\n        if: false\n',
      ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:step-ordering'));
    assert(
      findings.some((f) => f.workflow === 'e2e-cli-prod.yml' && f.rule === 'F-23:required-step'),
    );
  }

  // 2. `format('{0}', toJSON(secrets))` (braces inside `${{ ... }}`) at workflow and job level
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!
        .replace(
          'permissions:\n  contents: read',
          'permissions:\n  contents: read\nenv:\n  X: "${{ format(\'{0}\', toJSON(secrets)) }}"',
        )
        .replace(
          '  faults-and-tasks:\n',
          '  faults-and-tasks:\n    env:\n      LEAK: "${{ format(\'{0}\', toJSON(secrets)) }}"\n',
        ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) =>
        f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-workflow-env-secrets'
      ),
    );
    assert(
      findings.some((f) => f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-env'),
    );
  }

  // 3. `; :` and `if ! cmd; then :; fi` shell exit suppression
  for (
    const replacement of [
      "run: 'deno task docs:snippets; :'",
      'run: if ! deno task docs:snippets; then :; fi',
    ]
  ) {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'pages.yml',
      workflows.get('pages.yml')!.replace('run: deno task docs:snippets', replacement),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) => f.workflow === 'pages.yml' && f.rule === 'F-23:step-ordering'),
      `expected shell suppression to fail: ${replacement}`,
    );
  }

  // 4. Negated main ref `!(github.ref == 'refs/heads/main')` and negated schedule `(github.event_name == 'schedule') == false`
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'docs-checks.yml',
      workflows.get('docs-checks.yml')!
        .replace("github.ref == 'refs/heads/main'", "!(github.ref == 'refs/heads/main')")
        .replace("github.event_name == 'schedule'", "(github.event_name == 'schedule') == false"),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    const mainRefFindings = findings.filter((f) =>
      f.workflow === 'docs-checks.yml' && f.rule === 'F-23:security-main-ref'
    );
    assert(mainRefFindings.length >= 2, 'both negated ref and negated schedule must fail');
  }

  // 5. Trailing `&& env.NO == '1'` on theme step and dropped classify fallback on apps-docs-test
  {
    const { workflows, policy } = await loadLiveInputs();
    workflows.set(
      'fresh-ui-quality.yml',
      workflows.get('fresh-ui-quality.yml')!.replace(
        "if: env.RUN == 'true' && (needs.classify.result != 'success' || needs.classify.outputs.needs_fresh_ui_theme != 'false' || github.event_name == 'push')",
        "if: env.RUN == 'true' && (needs.classify.result != 'success' || needs.classify.outputs.needs_fresh_ui_theme != 'false' || github.event_name == 'push') && env.NO == '1'",
      ),
    );
    workflows.set(
      'ci.yml',
      workflows.get('ci.yml')!.replace(
        "      - name: Run apps/docs and docs-site unit tests\n        if: env.RUN == 'true' && (needs.classify.result != 'success' || env.NEEDS_DENO == 'false')",
        "      - name: Run apps/docs and docs-site unit tests\n        if: env.RUN == 'true' && env.NEEDS_DENO == 'false'",
      ),
    );
    const findings = auditWorkflowCollection(workflows, policy);
    assert(
      findings.some((f) =>
        f.workflow === 'fresh-ui-quality.yml' && f.rule === 'F-23:required-step'
      ),
    );
    assert(findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:required-step'));
  }
});

Deno.test('F-23 negative control: adding an if condition (including empty or whitespace-only) to unconditional F-22, F-23, F-24, or F-25 quality gates fails closed', async () => {
  for (
    const marker of [
      '      - name: CI workflow hygiene (F-23)\n',
      '      - name: Run-artifact hygiene (F-24)\n',
      '      - name: Test hygiene (F-22)\n',
      '      - name: README standard (F-25)\n',
    ]
  ) {
    for (const badIf of ["env.RUN == 'true'", '""', '"   "', 'false', 'null']) {
      const { workflows, policy } = await loadLiveInputs();
      const ci = workflows.get('ci.yml')!;
      assert(ci.includes(marker), `missing step marker ${marker.trim()}`);
      workflows.set('ci.yml', ci.replace(marker, `${marker}        if: ${badIf}\n`));
      const findings = auditWorkflowCollection(workflows, policy);
      assert(
        findings.some((f) => f.workflow === 'ci.yml' && f.rule === 'F-23:required-step'),
        `expected F-23:required-step failure when conditioning ${marker.trim()} with if: ${badIf}`,
      );
    }
  }
});
