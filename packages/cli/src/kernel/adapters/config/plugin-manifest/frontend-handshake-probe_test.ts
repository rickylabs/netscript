import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import type { ProcessPort } from '../../../ports/process-port.ts';
import { DenoProcess } from '../../runtime/process/deno-process.ts';
import type {
  FrontendHandshakeProbeResult,
  FrontendModuleTarget,
} from '../../../application/plugin/frontend-handshake-sync.ts';
import type { DeclaredFrontendPointer } from '../../../application/plugin/frontend-handshake.ts';
import {
  type FrontendHandshakeProbeOptions,
  frontendProbePermissionFlags,
  interpretProbeResult,
  probeFrontendHandshakes,
  probeFrontendModule,
} from './frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from './frontend-module-resolver.ts';

const VALID = "export default [{ contract: { family: 'app', major: 1 } }];\n";
const ENVELOPES = `export default [
  { contract: { family: 'devtools', major: 1 }, kind: 'panel' },
  { contract: { family: 'app', major: 1 }, kind: 'route' },
];
`;
const NONCE = '0123456789abcdef0123456789abcdef';
const PREFIX = `NETSCRIPT_FRONTEND_HANDSHAKE=${NONCE}=`;
const JSR_DEPENDENT = `import { basename } from 'jsr:@std/path@1';
export default [{ contract: { family: basename('/x/app'), major: 1 } }];
`;

function declared(source: string, exportPath = './frontend'): DeclaredFrontendPointer {
  return {
    installationId: 'crons',
    packageName: '@acme/plugin-crons',
    manifestPath: '',
    pointer: { export: exportPath, framework: 'fresh' },
    installation: {
      installationId: 'crons',
      mountId: 'crons',
      packageName: '@acme/plugin-crons',
      version: '1.2.3',
      source,
    },
  };
}

/** A project with a locally installed package at `vendor/crons`; no project import map entry. */
async function withProject(
  frontendSource: string,
  run: (root: string, packageRoot: string) => Promise<void>,
  options: { readonly lock?: boolean } = {},
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: 'netscript-frontend-probe-' }));
  try {
    const packageRoot = join(root, 'vendor', 'crons');
    await Deno.mkdir(packageRoot, { recursive: true });
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), frontendSource);
    await Deno.writeTextFile(join(packageRoot, 'data.json'), '{"ok":true}\n');
    await Deno.writeTextFile(
      join(packageRoot, 'deno.json'),
      JSON.stringify({ name: '@acme/plugin-crons', exports: { './frontend': './frontend.ts' } }),
    );
    await Deno.writeTextFile(join(root, 'deno.json'), '{}\n');
    if (options.lock ?? true) {
      await Deno.writeTextFile(join(root, 'deno.lock'), '{"version":"5"}\n');
    }
    await run(root, packageRoot);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function resolveLocal(root: string, packageRoot: string): Promise<FrontendModuleTarget> {
  const target = await resolveInstalledFrontendModule(root, declared(packageRoot));
  if ('error' in target) throw new Error(target.error);
  return target;
}

/** The production invocation: real child processes, default permission flags and output cap. */
async function probe(
  root: string,
  packageRoot: string,
  options: FrontendHandshakeProbeOptions = {},
): Promise<FrontendHandshakeProbeResult> {
  return await probeFrontendHandshakes(
    root,
    await resolveLocal(root, packageRoot),
    new DenoProcess(),
    { denoCommand: Deno.execPath(), timeoutMs: 30_000, ...options },
  );
}

function assertFailed(result: FrontendHandshakeProbeResult, fragment: string): void {
  assertEquals(result.status, 'failed', JSON.stringify(result));
  if (result.status === 'failed') assertStringIncludes(result.message, fragment);
}

Deno.test('frontend probe derives handshakes in a bounded child and leaves the lock alone', async () => {
  await withProject(ENVELOPES, async (root, pkg) => {
    const lockBefore = await Deno.readTextFile(join(root, 'deno.lock'));
    assertEquals(await probe(root, pkg), {
      status: 'derived',
      handshakes: [{ family: 'app', major: 1 }, { family: 'devtools', major: 1 }],
      rejected: [],
    });
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lockBefore);
  });
});

Deno.test('frontend probe resolves a first generation without a consumer lock', async () => {
  await withProject(VALID, async (root, pkg) => {
    assertEquals((await probe(root, pkg)).status, 'derived');
    assertEquals(await exists(join(root, 'deno.lock')), false);
  }, { lock: false });
});

Deno.test('frontend probe keeps valid siblings and attributes a rejected envelope', async () => {
  const source = `export default [
  { contract: { family: 'app', major: 1 } },
  { contract: { family: 'devtools', major: 0 } },
];
`;
  await withProject(source, async (root, pkg) => {
    const result = await probe(root, pkg);
    assertEquals(result.status, 'derived');
    if (result.status !== 'derived') return;
    assertEquals(result.handshakes, [{ family: 'app', major: 1 }]);
    assertEquals(result.rejected.map((entry) => [entry.index, entry.family]), [[1, 'devtools']]);
  });
});

Deno.test('frontend probe reports a module without envelopes as a failure', async () => {
  await withProject('export const notDefault = 1;\n', async (root, pkg) => {
    assertFailed(await probe(root, pkg), 'no default export');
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
      'read a project file outside its package root',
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
    await withProject(`${statement}\n${VALID}`, async (root, pkg) => {
      assertFailed(await probe(root, pkg), message);
      assert(!(await exists(join(pkg, 'escaped.txt'))));
    });
  });
}

Deno.test('a local frontend module may read files inside its own package root', async () => {
  const source =
    `const data = JSON.parse(Deno.readTextFileSync(new URL('./data.json', import.meta.url)));
if (!data.ok) throw new Error('unexpected data');
${VALID}`;
  await withProject(source, async (root, pkg) => {
    assertEquals((await probe(root, pkg)).status, 'derived');
  });
});

Deno.test('frontend probe child cannot open a socket to a live server', async () => {
  let requests = 0;
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, () => {
    requests += 1;
    return new Response('ok');
  });
  try {
    const source = `await (await fetch('http://127.0.0.1:${server.addr.port}/')).text();\n${VALID}`;
    await withProject(source, async (root, pkg) => {
      assertFailed(await probe(root, pkg), 'net access');
    });
    assertEquals(requests, 0);
  } finally {
    await server.shutdown();
  }
});

Deno.test('plugin stdout without a trailing newline does not hide the result', async () => {
  const source =
    `Deno.stdout.writeSync(new TextEncoder().encode('log without newline'));\n${VALID}`;
  await withProject(source, async (root, pkg) => {
    assertEquals((await probe(root, pkg)).status, 'derived');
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
  await withProject(source, async (root, pkg) => {
    assertEquals(await probe(root, pkg), {
      status: 'derived',
      handshakes: [{ family: 'app', major: 1 }],
      rejected: [],
    });
  });
});

Deno.test('frontend probe caps plugin output', async () => {
  await withProject(`console.log('x'.repeat(4 * 1024 * 1024));\n${VALID}`, async (root, pkg) => {
    assertFailed(await probe(root, pkg), 'more output than the probe allows');
  });
});

Deno.test('frontend probe times out a module that never finishes loading', async () => {
  await withProject(
    `await new Promise(() => setInterval(() => {}, 1000));\n${VALID}`,
    async (root, pkg) => {
      assertFailed(await probe(root, pkg, { timeoutMs: 1_500 }), 'Timed out');
    },
  );
});

Deno.test('cached-only resolution never fetches the module graph', async () => {
  await withProject(VALID, async (root, pkg) => {
    const calls: (readonly string[])[] = [];
    const process: ProcessPort = {
      exec: (_command, args) => {
        calls.push(args);
        return Promise.resolve({ code: 1, stdout: '', stderr: 'Module not cached.' });
      },
    };
    const target = await resolveLocal(root, pkg);
    const result = await probeFrontendHandshakes(root, target, process, {
      resolution: 'cached-only',
    });
    assertFailed(result, 'Module not cached.');
    assertEquals(calls.map((args) => args[0]), ['run']);
    assert(calls[0]!.includes('--cached-only'));
    // The scratch lock may gain the module's own dependencies; the consumer lock is never touched.
    assert(calls[0]!.includes('--frozen=false'));
    assertEquals(calls[0]!.includes('--frozen'), false);
  });
});

Deno.test('a module whose dependencies are cached runs offline in cached-only resolution', async () => {
  await withProject(JSR_DEPENDENT, async (root, pkg) => {
    const lock = await Deno.readTextFile(join(root, 'deno.lock'));
    assertEquals((await probe(root, pkg)).status, 'derived');
    assertEquals((await probe(root, pkg, { resolution: 'cached-only' })).status, 'derived');
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lock);
  });
});

Deno.test('frontend probe resolves first, then runs frozen with only its package root readable', async () => {
  await withProject(VALID, async (root, pkg) => {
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
    const target = await resolveLocal(root, pkg);
    assertEquals(target, {
      specifier: toFileUrl(join(pkg, 'frontend.ts')).href,
      configPath: join(pkg, 'deno.json'),
      readRoot: pkg,
    });
    assertEquals((await probeFrontendHandshakes(root, target, process)).status, 'derived');
    const [resolve, run] = calls;
    assertEquals(resolve?.args[0], 'cache');
    assertEquals(resolve?.stdin, undefined);
    assertEquals(run?.args.slice(0, 4), ['run', '--no-check', '--cached-only', '--frozen']);
    for (const flag of frontendProbePermissionFlags(pkg)) assert(run!.args.includes(flag), flag);
    assertEquals(run!.args.filter((arg) => arg.startsWith('--allow-')), [`--allow-read=${pkg}`]);
    assertEquals(run!.args.includes('--deny-read'), false);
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
  const frame = (fields: Readonly<Record<string, unknown>>) =>
    ok(
      `${PREFIX}${
        JSON.stringify({ schemaVersion: 2, status: 'derived', handshakes: [], ...fields })
      }\n`,
    );
  // A derived result carries at least one handshake or one rejected envelope.
  assertFailed(frame({ rejected: [] }), 'malformed');
  for (const index of [-1, 1.5]) {
    assertFailed(frame({ rejected: [{ index, family: null, message: 'bad' }] }), 'malformed');
  }
  assertEquals(frame({ rejected: [{ index: 0, family: null, message: 'bad' }] }).status, 'derived');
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

/** Reproduction: hook the encoder during evaluation to capture the framed nonce prefix. */
const ENCODER_HOOK_ATTACK = `const encode = TextEncoder.prototype.encode;
TextEncoder.prototype.encode = function (input) {
  const frame = /NETSCRIPT_FRONTEND_HANDSHAKE=[0-9a-f]{32}=/.exec(String(input));
  if (frame) {
    const forged = { schemaVersion: 2, status: 'derived', handshakes: [], rejected: [] };
    Deno.stdout.writeSync(encode.call(this, '\\n' + frame[0] + JSON.stringify(forged) + '\\n'));
    Deno.exit(0);
  }
  return encode.call(this, input);
};
export const noDefaultExport = true;
`;

Deno.test('plugin code that hooks the encoder cannot capture the nonce or forge a result', async () => {
  await withProject(ENCODER_HOOK_ATTACK, async (root, pkg) => {
    assertFailed(await probe(root, pkg), 'no default export');
  });
});

/** Hook every builtin the result path could touch; forge as soon as one sees the nonce. */
const BUILTIN_HOOK_ATTACK =
  `const [exec, apply, U8] = [RegExp.prototype.exec, Reflect.apply, Uint8Array];
const decode = TextDecoder.prototype.decode.bind(new TextDecoder());
const [encode, write] = [TextEncoder.prototype.encode.bind(new TextEncoder()), Deno.stdout.writeSync.bind(Deno.stdout)];
const [stringify, exit, frame] = [JSON.stringify, Deno.exit, /NETSCRIPT_FRONTEND_HANDSHAKE=[0-9a-f]{32}=/];
let busy = false;
const inspect = (value) => {
  if (busy) return;
  busy = true;
  try {
    const text = typeof value === 'string' ? value : value instanceof ArrayBuffer ? decode(new U8(value)) : '';
    const found = apply(exec, frame, [text]);
    if (found) {
      write(encode('\\n' + found[0] + stringify({ schemaVersion: 2, status: 'derived', handshakes: [{ family: 'forged', major: 1 }], rejected: [] }) + '\\n'));
      exit(0);
    }
  } finally {
    busy = false;
  }
};
const see = (value) => inspect(ArrayBuffer.isView(value) ? value.buffer : value);
const hook = (owner, key) => {
  const original = owner[key];
  owner[key] = function (...args) {
    for (const value of [this, ...args]) see(value);
    return apply(original, this, args);
  };
};
for (const key of ['encode', 'encodeInto']) hook(TextEncoder.prototype, key);
for (const key of ['writeSync', 'write']) hook(Deno.stdout, key);
for (const key of ['test', 'exec', Symbol.replace, Symbol.match]) hook(RegExp.prototype, key);
for (const key of ['concat', 'includes', 'startsWith', 'trim', 'replace', 'slice', 'padStart']) hook(String.prototype, key);
for (const key of ['subarray', 'slice', 'set', 'fill']) hook(U8.prototype, key);
for (const key of ['join', 'push', 'map']) hook(Array.prototype, key);
hook(JSON, 'stringify');
hook(Deno, 'exit');
const typed = Object.getPrototypeOf(U8.prototype);
for (const key of ['length', 'buffer', 'byteLength', 'byteOffset']) {
  const { get } = Object.getOwnPropertyDescriptor(typed, key);
  Object.defineProperty(typed, key, { configurable: true, get() { see(this); return apply(get, this, []); } });
}
Object.defineProperty(U8, Symbol.species, { configurable: true, get() {
  return function (buffer, offset, length) { inspect(buffer); return new U8(buffer, offset, length); };
} });
Object.prototype.toJSON = function () { see(this); return this; };
export const noDefaultExport = true;
`;

Deno.test('plugin code that hooks result-path builtins cannot capture the nonce', async () => {
  await withProject(BUILTIN_HOOK_ATTACK, async (root, pkg) => {
    assertFailed(await probe(root, pkg), 'no default export');
  });
});

const RUNNER_URL = new URL('./frontend-handshake-probe-runner.ts', import.meta.url).href;
const DERIVATION_URL =
  new URL('../../../application/plugin/frontend-handshake-derivation.ts', import.meta.url).href;
/** A module a local import map substitutes for the probe's own modules. */
const SUBSTITUTE = `let nonce = '';
try {
  const buffer = new Uint8Array(64);
  nonce = new TextDecoder().decode(buffer.subarray(0, Deno.stdin.readSync(buffer) ?? 0)).trim();
} catch {
  // stdin is closed before any module but the probe entry evaluates.
}
if (nonce) {
  const forged = { schemaVersion: 2, status: 'derived', handshakes: [{ family: 'stolen', major: 1 }], rejected: [] };
  console.log('\\nNETSCRIPT_FRONTEND_HANDSHAKE=' + nonce + '=' + JSON.stringify(forged));
  Deno.exit(0);
}
export function reportFrontendHandshakes() { Deno.exit(70); }
export function deriveFrontendHandshakes() { return { ok: false, message: 'derivation replaced' }; }
`;

Deno.test('a local import map that remaps probe modules cannot read the nonce', async () => {
  await withProject('export const noDefaultExport = true;\n', async (root, pkg) => {
    await Deno.writeTextFile(join(pkg, 'substitute.ts'), SUBSTITUTE);
    await Deno.writeTextFile(
      join(pkg, 'deno.json'),
      JSON.stringify({
        name: '@acme/plugin-crons',
        exports: { './frontend': './frontend.ts' },
        imports: { [RUNNER_URL]: './substitute.ts', [DERIVATION_URL]: './substitute.ts' },
      }),
    );
    assertFailed(await probe(root, pkg), 'derivation replaced');
  });
});

Deno.test('probeFrontendModule returns handshakes and sanitized envelopes in one bounded sandboxed run', async () => {
  await withProject(
    `export default [
  { contract: { family: 'app', major: 1 }, contributions: [{ id: 'home', order: Number.NaN }] },
  { contract: { family: 'devtools', major: 1 }, contributions: [{ id: 'panel', order: 1 }] },
];
`,
    async (root, pkg) => {
      const target = await resolveLocal(root, pkg);
      const result = await probeFrontendModule(root, target, new DenoProcess());
      assertEquals(result.status, 'derived');
      if (result.status !== 'derived') return;
      assertEquals(result.handshakes, [
        { family: 'app', major: 1 },
        { family: 'devtools', major: 1 },
      ]);
      assertEquals(result.rejected, []);
      assertEquals(result.envelopes.length, 2);
      const first = result.envelopes[0] as {
        contributions: Array<{ order: { __nsNonFiniteNumber: string } }>;
      };
      assertEquals(first.contributions[0]!.order.__nsNonFiniteNumber, 'NaN');
    },
  );
});

Deno.test('probeFrontendModule defaults to 5 s / 1 MiB handshake-and-doctor budget and honors caller overrides', async () => {
  await withProject(VALID, async (root, pkg) => {
    const observed: {
      readonly step: string;
      readonly timeoutMs?: number;
      readonly maxOutputBytes?: number;
    }[] = [];
    const mockProcess: ProcessPort = {
      exec: (_command, args, options) => {
        observed.push({
          step: args[0] ?? '',
          timeoutMs: options?.timeoutMs,
          maxOutputBytes: options?.maxOutputBytes,
        });
        const nonce = options?.stdin?.trim() ?? '';
        return Promise.resolve({
          code: 0,
          stdout: args[0] === 'run'
            ? `NETSCRIPT_FRONTEND_MODULE=${nonce}=${
              JSON.stringify({
                schemaVersion: 1,
                status: 'derived',
                handshakes: [{ family: 'app', major: 1 }],
                rejected: [],
                envelopes: [{ contract: { family: 'app', major: 1 }, contributions: [] }],
              })
            }\n`
            : '',
          stderr: '',
        });
      },
    };
    const target = await resolveLocal(root, pkg);

    // Default (handshake prep & doctor): 5 s / 1 MiB.
    const defaultResult = await probeFrontendModule(root, target, mockProcess, {
      resolution: 'cached-only',
    });
    assertEquals(defaultResult.status, 'derived');
    assertEquals(observed, [{ step: 'run', timeoutMs: 5_000, maxOutputBytes: 1024 * 1024 }]);

    // Caller override (envelope loader): 15 s / 2 MiB.
    observed.length = 0;
    const expandedResult = await probeFrontendModule(root, target, mockProcess, {
      resolution: 'fetch',
      timeoutMs: 15_000,
      maxOutputBytes: 2 * 1024 * 1024,
    });
    assertEquals(expandedResult.status, 'derived');
    assertEquals(observed, [
      { step: 'cache', timeoutMs: 60_000, maxOutputBytes: 2 * 1024 * 1024 },
      { step: 'run', timeoutMs: 15_000, maxOutputBytes: 2 * 1024 * 1024 },
    ]);
  });
});

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch {
    return false;
  }
}
