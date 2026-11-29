/**
 * Version-selectable GA drift runner for Issue #2713 oRPC v2 TanStack Query SSR probes.
 *
 * Generates a temporary import map targeting the requested `@orpc/*` version (default:
 * `2.0.0-beta.53`; pass `--orpc-version 2.0.0` once oRPC v2 GA releases) and executes
 * `v2-tanstack-query-ssr-probes.ts` with `--no-lock --no-config --sanitize-ops --sanitize-resources`.
 *
 * Usage:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts \
 *     [--orpc-version 2.0.0-beta.53]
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
  return '2.0.0-beta.53';
}

const version = parseOrpcVersion(Deno.args);
const probeFile = new URL('./v2-tanstack-query-ssr-probes.ts', import.meta.url).pathname;
const contractCheckFile = new URL('./ssr-query-client-contract-check.ts', import.meta.url).pathname;
const importMap = {
  imports: {
    '@orpc/client': `npm:@orpc/client@${version}`,
    '@orpc/client/fetch': `npm:@orpc/client@${version}/fetch`,
    '@orpc/contract': `npm:@orpc/contract@${version}`,
    '@orpc/server': `npm:@orpc/server@${version}`,
    '@orpc/server/fetch': `npm:@orpc/server@${version}/fetch`,
    '@orpc/tanstack-query': `npm:@orpc/tanstack-query@${version}`,
  },
};

const tmpMapPath = await Deno.makeTempFile({ prefix: 'orpc-v2-drift-', suffix: '.json' });
let exitCode = 1;
try {
  await Deno.writeTextFile(tmpMapPath, JSON.stringify(importMap, null, 2));
  const checkCmd = new Deno.Command(Deno.execPath(), {
    args: [
      'check',
      '--no-lock',
      '--no-config',
      '--import-map',
      tmpMapPath,
      contractCheckFile,
    ],
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const checkStatus = await checkCmd.output();
  if (checkStatus.code !== 0) {
    exitCode = checkStatus.code;
  } else {
    const child = new Deno.Command(Deno.execPath(), {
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
      stdout: 'inherit',
      stderr: 'inherit',
    });
    const status = await child.output();
    exitCode = status.code;
  }
} finally {
  await Deno.remove(tmpMapPath).catch(() => undefined);
}
Deno.exit(exitCode);
