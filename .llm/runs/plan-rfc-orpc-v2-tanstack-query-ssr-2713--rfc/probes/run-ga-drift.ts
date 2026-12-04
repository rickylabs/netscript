/**
 * Version-selectable GA drift runner for Issue #2713 oRPC v2 TanStack Query SSR probes.
 *
 * Generates a temporary import map targeting the requested `@orpc/*` version (default:
 * `2.0.0-beta.54`; pass `--orpc-version 2.0.0` once oRPC v2 GA releases) and executes:
 *   1. `probes/publish-fixture` standalone `deno doc --lint`, strict+isolatedDeclarations `deno check`,
 *      and `deno publish --dry-run --allow-dirty`;
 *   2. `probes/check-doc-lint-identities.ts --self-test` (same-file declaration swap & line-shift controls);
 *   3. `probes/ssr-query-client-contract-check.ts` (`deno check` against target `@orpc/*`);
 *   4. `probes/v2-tanstack-query-ssr-probes.ts` (16 tests under `--sanitize-ops --sanitize-resources`).
 *
 * Usage:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts \
 *     [--orpc-version 2.0.0-beta.54]
 */

function parseOrpcVersion(args: readonly string[]): string {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--orpc-version') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--orpc-version requires a version string (e.g. 2.0.0-beta.53 or 2.0.0)');
      }
      return next;
    }
    if (arg.startsWith('--orpc-version=')) {
      const value = arg.slice('--orpc-version='.length);
      if (!value) throw new Error('--orpc-version= requires a non-empty version string');
      return value;
    }
  }
  return '2.0.0-beta.54';
}

async function runStep(args: readonly string[], cwd?: string): Promise<number> {
  const status = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    cwd,
    stdout: 'inherit',
    stderr: 'inherit',
  }).output();
  return status.code;
}

const version = parseOrpcVersion(Deno.args);
const probeFile = new URL('./v2-tanstack-query-ssr-probes.ts', import.meta.url).pathname;
const contractCheckFile = new URL('./ssr-query-client-contract-check.ts', import.meta.url).pathname;
const docLintCheckerFile = new URL('./check-doc-lint-identities.ts', import.meta.url).pathname;
const publishFixtureDir = new URL('./publish-fixture/', import.meta.url).pathname;
const importMap = {
  imports: {
    '@orpc/client': `npm:@orpc/client@${version}`,
    '@orpc/client/fetch': `npm:@orpc/client@${version}/fetch`,
    '@orpc/contract': `npm:@orpc/contract@${version}`,
    '@orpc/server': `npm:@orpc/server@${version}`,
    '@orpc/server/fetch': `npm:@orpc/server@${version}/fetch`,
    '@orpc/tanstack-query': `npm:@orpc/tanstack-query@${version}`,
    '@tanstack/query-core': 'npm:@tanstack/query-core@5.108.4',
  },
};

const tmpMapPath = await Deno.makeTempFile({ prefix: 'orpc-v2-drift-', suffix: '.json' });
let exitCode = 1;
try {
  await Deno.writeTextFile(tmpMapPath, JSON.stringify(importMap, null, 2));

  const steps: ReadonlyArray<{ readonly args: readonly string[]; readonly cwd?: string }> = [
    { args: ['doc', '--lint', './mod.ts'], cwd: publishFixtureDir },
    {
      args: [
        'check',
        '--no-lock',
        './mod.ts',
        './ssr-query-client.ts',
        './query-guards.ts',
        './mutation-guards.ts',
      ],
      cwd: publishFixtureDir,
    },
    { args: ['publish', '--dry-run', '--allow-dirty'], cwd: publishFixtureDir },
    {
      args: [
        'run',
        '--allow-read',
        '--allow-write',
        '--allow-run',
        docLintCheckerFile,
        '--self-test',
      ],
    },
    {
      args: ['check', '--no-lock', '--no-config', '--import-map', tmpMapPath, contractCheckFile],
    },
    {
      args: [
        'test',
        '--no-lock',
        '--no-config',
        '--import-map',
        tmpMapPath,
        '--sanitize-ops',
        '--sanitize-resources',
        '-A',
        probeFile,
      ],
    },
  ];

  exitCode = 0;
  for (const step of steps) {
    const code = await runStep(step.args, step.cwd);
    if (code !== 0) {
      exitCode = code;
      break;
    }
  }
} finally {
  await Deno.remove(tmpMapPath).catch(() => undefined);
}
Deno.exit(exitCode);
