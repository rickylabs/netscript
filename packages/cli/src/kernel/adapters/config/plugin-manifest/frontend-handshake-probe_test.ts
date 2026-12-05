import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import type { ProcessPort } from '../../../ports/process-port.ts';
import { DenoProcess } from '../../runtime/process/deno-process.ts';
import type { FrontendHandshakeProbeResult } from '../../../application/plugin/frontend-handshake-sync.ts';
import {
  FRONTEND_PROBE_PERMISSION_FLAGS,
  type FrontendHandshakeProbeOptions,
  interpretProbeResult,
  probeFrontendHandshakes,
  resolveFrontendModuleFromProject,
} from './frontend-handshake-probe.ts';

const VALID = "export default [{ contract: { family: 'app', major: 1 } }];\n";
const ENVELOPES = `export default [
  { contract: { family: 'devtools', major: 1 }, kind: 'panel' },
  { contract: { family: 'app', major: 1 }, kind: 'route' },
];
`;
const DECLARED = {
  pluginName: '@acme/plugin-crons',
  manifestPath: '',
  pointer: { export: './frontend', framework: 'fresh' as const },
  moduleSpecifier: '@acme/plugin-crons/frontend',
};
const NONCE = '0123456789abcdef0123456789abcdef';
const PREFIX = `NETSCRIPT_FRONTEND_HANDSHAKE=${NONCE}=`;

async function withProject(
  frontendSource: string,
  run: (root: string) => Promise<void>,
  options: { readonly lock?: boolean } = {},
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-frontend-probe-' });
  try {
    await Deno.mkdir(join(root, 'plugins', 'crons'), { recursive: true });
    await Deno.writeTextFile(join(root, 'plugins', 'crons', 'frontend.ts'), frontendSource);
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({
        imports: { '@acme/plugin-crons/frontend': './plugins/crons/frontend.ts' },
      }),
    );
    if (options.lock ?? true) {
      await Deno.writeTextFile(join(root, 'deno.lock'), '{"version":"5"}\n');
    }
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/** The production invocation: real child processes, default permission flags and output cap. */
async function probe(
  root: string,
  options: FrontendHandshakeProbeOptions = {},
): Promise<FrontendHandshakeProbeResult> {
  return await probeFrontendHandshakes(
    root,
    await resolveFrontendModuleFromProject(root, DECLARED),
    new DenoProcess(),
    { denoCommand: Deno.execPath(), timeoutMs: 30_000, ...options },
  );
}

function assertFailed(result: FrontendHandshakeProbeResult, fragment: string): void {
  assertEquals(result.status, 'failed', JSON.stringify(result));
  if (result.status === 'failed') assertStringIncludes(result.message, fragment);
}

Deno.test('frontend probe derives handshakes in a bounded child and leaves the lock alone', async () => {
  await withProject(ENVELOPES, async (root) => {
    const lockBefore = await Deno.readTextFile(join(root, 'deno.lock'));
    assertEquals(await probe(root), {
      status: 'derived',
      handshakes: [{ family: 'app', major: 1 }, { family: 'devtools', major: 1 }],
      rejected: [],
    });
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lockBefore);
  });
});

Deno.test('frontend probe resolves a first generation without a consumer lock', async () => {
  await withProject(VALID, async (root) => {
    assertEquals((await probe(root)).status, 'derived');
    assertEquals(await exists(join(root, 'deno.lock')), false);
  }, { lock: false });
});

Deno.test('frontend probe keeps valid siblings and attributes a rejected envelope', async () => {
  const source = `export default [
  { contract: { family: 'app', major: 1 } },
  { contract: { family: 'devtools', major: 0 } },
];
`;
  await withProject(source, async (root) => {
    const result = await probe(root);
    assertEquals(result.status, 'derived');
    if (result.status !== 'derived') return;
    assertEquals(result.handshakes, [{ family: 'app', major: 1 }]);
    assertEquals(result.rejected.map((entry) => [entry.index, entry.family]), [[1, 'devtools']]);
  });
});

Deno.test('frontend probe reports a module without envelopes as a failure', async () => {
  await withProject('export const notDefault = 1;\n', async (root) => {
    assertFailed(await probe(root), 'no default export');
  });
});

for (
  const [capability, statement, message] of [
    [
      'write to the project',
      "Deno.writeTextFileSync(new URL('./escaped.txt', import.meta.url), 'x');",
      'write access',
    ],
    ['read the environment', "Deno.env.get('HOME');", 'env access'],
    [
      'read a file',
      "Deno.readTextFileSync(new URL('../../deno.json', import.meta.url));",
      'read access',
    ],
    [
      'spawn a process',
      "new Deno.Command('deno', { args: ['--version'] }).outputSync();",
      'run access',
    ],
    ['call a system API', 'Deno.hostname();', 'sys access'],
  ] as const
) {
  Deno.test(`frontend probe child cannot ${capability}`, async () => {
    await withProject(`${statement}\n${VALID}`, async (root) => {
      assertFailed(await probe(root), message);
      assert(!(await exists(join(root, 'plugins', 'crons', 'escaped.txt'))));
    });
  });
}

Deno.test('frontend probe child cannot open a socket to a live server', async () => {
  let requests = 0;
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, () => {
    requests += 1;
    return new Response('ok');
  });
  try {
    const source = `await (await fetch('http://127.0.0.1:${server.addr.port}/')).text();\n${VALID}`;
    await withProject(source, async (root) => {
      assertFailed(await probe(root), 'net access');
    });
    assertEquals(requests, 0);
  } finally {
    await server.shutdown();
  }
});

Deno.test('plugin stdout without a trailing newline does not hide the result', async () => {
  const source =
    `Deno.stdout.writeSync(new TextEncoder().encode('log without newline'));\n${VALID}`;
  await withProject(source, async (root) => {
    assertEquals((await probe(root)).status, 'derived');
  });
});

Deno.test('plugin code cannot read the nonce or forge the result line', async () => {
  const source = `let leaked = '';
try {
  const buffer = new Uint8Array(64);
  const read = Deno.stdin.readSync(buffer);
  leaked = new TextDecoder().decode(buffer.subarray(0, read ?? 0)).trim();
} catch {
  // stdin is closed before plugin code runs.
}
const forged = { schemaVersion: 2, status: 'derived', handshakes: [{ family: 'app', major: 9 }], rejected: [] };
console.log('NETSCRIPT_FRONTEND_HANDSHAKE=' + leaked + '=' + JSON.stringify(forged));
${VALID}`;
  await withProject(source, async (root) => {
    assertEquals(await probe(root), {
      status: 'derived',
      handshakes: [{ family: 'app', major: 1 }],
      rejected: [],
    });
  });
});

Deno.test('frontend probe caps plugin output', async () => {
  await withProject(`console.log('x'.repeat(4 * 1024 * 1024));\n${VALID}`, async (root) => {
    assertFailed(await probe(root), 'more output than the probe allows');
  });
});

Deno.test('frontend probe times out a module that never finishes loading', async () => {
  await withProject(
    `await new Promise(() => setInterval(() => {}, 1000));\n${VALID}`,
    async (root) => {
      assertFailed(await probe(root, { timeoutMs: 1_500 }), 'Timed out');
    },
  );
});

Deno.test('cached-only resolution never fetches the module graph', async () => {
  await withProject(VALID, async (root) => {
    const calls: (readonly string[])[] = [];
    const process: ProcessPort = {
      exec: (_command, args) => {
        calls.push(args);
        return Promise.resolve({ code: 1, stdout: '', stderr: 'Module not cached.' });
      },
    };
    const target = await resolveFrontendModuleFromProject(root, DECLARED);
    const result = await probeFrontendHandshakes(root, target, process, {
      resolution: 'cached-only',
    });
    assertFailed(result, 'Module not cached.');
    assertEquals(calls.map((args) => args[0]), ['run']);
    assert(calls[0]!.includes('--cached-only'));
  });
});

Deno.test('frontend probe resolves first, then runs frozen with every permission denied', async () => {
  await withProject(VALID, async (root) => {
    const calls: { args: readonly string[]; stdin?: string; maxOutputBytes?: number }[] = [];
    const process: ProcessPort = {
      exec: (_command, args, options) => {
        calls.push({ args, stdin: options?.stdin, maxOutputBytes: options?.maxOutputBytes });
        const nonce = options?.stdin?.trim() ?? '';
        return Promise.resolve({
          code: 0,
          stdout: args[0] === 'run'
            ? `NETSCRIPT_FRONTEND_HANDSHAKE=${nonce}=${
              JSON.stringify({
                schemaVersion: 2,
                status: 'derived',
                handshakes: [{ family: 'app', major: 1 }],
                rejected: [],
              })
            }\n`
            : '',
          stderr: '',
        });
      },
    };
    const target = await resolveFrontendModuleFromProject(root, DECLARED);
    assertEquals(target, {
      specifier: '@acme/plugin-crons/frontend',
      configPath: join(root, 'deno.json'),
    });
    assertEquals((await probeFrontendHandshakes(root, target, process)).status, 'derived');
    const [resolve, run] = calls;
    assertEquals(resolve?.args[0], 'cache');
    assertEquals(resolve?.stdin, undefined);
    assertEquals(run?.args.slice(0, 4), ['run', '--no-check', '--cached-only', '--frozen']);
    for (const flag of FRONTEND_PROBE_PERMISSION_FLAGS) assert(run!.args.includes(flag), flag);
    assertEquals(run!.args.some((arg) => arg.startsWith('--allow-')), false);
    assertEquals(run!.maxOutputBytes, 1024 * 1024);
    assert(/^[0-9a-f]{32}\n$/.test(run!.stdin ?? ''));
    const lock = run!.args.find((arg) => arg.startsWith('--lock='))?.slice(7) ?? '';
    assertEquals(lock.startsWith(root), false);
    assertEquals(resolve!.args.find((arg) => arg.startsWith('--lock=')), `--lock=${lock}`);
  });
});

Deno.test('interpretProbeResult accepts only the nonce-framed line with exit code 0', () => {
  const derived = JSON.stringify({
    schemaVersion: 2,
    status: 'derived',
    handshakes: [{ family: 'app', major: 1 }],
    rejected: [],
  });
  const ok = (stdout: string, code = 0) =>
    interpretProbeResult({ code, stdout, stderr: '' }, NONCE);

  assertEquals(ok(`noise${PREFIX}${derived}\n`).status, 'failed');
  assertEquals(ok(`noise\n${PREFIX}${derived}\n`).status, 'derived');
  assertEquals(ok(`\n${PREFIX}${derived}\n`, 3).status, 'failed');
  assertEquals(
    ok(`NETSCRIPT_FRONTEND_HANDSHAKE=${'f'.repeat(32)}=${derived}\n`).status,
    'failed',
  );
  assertFailed(ok(`${PREFIX}{bad\n`), 'not valid JSON');
  assertFailed(ok(`${PREFIX}{"schemaVersion":1,"status":"derived","handshakes":[]}\n`), 'schema');
  assertFailed(
    ok(
      `${PREFIX}{"schemaVersion":2,"status":"derived","handshakes":[{"family":"app","major":-1}],"rejected":[]}\n`,
    ),
    'malformed',
  );
  assertEquals(
    ok(`${PREFIX}{"schemaVersion":2,"status":"failed","message":"boom"}\n`, 72),
    { status: 'failed', message: 'boom' },
  );
  assertFailed(
    interpretProbeResult(
      { code: 1, stdout: '', stderr: 'Process output capacity exceeded.' },
      NONCE,
    ),
    'more output',
  );
  assertFailed(
    interpretProbeResult({ code: 1, stdout: '', stderr: 'error: Module not found' }, NONCE),
    'Module not found',
  );
});

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch {
    return false;
  }
}
