import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import type { ProcessPort } from '../../../ports/process-port.ts';
import { DenoProcess } from '../../runtime/process/deno-process.ts';
import { probeFrontendHandshakes, readProbePayload } from './frontend-handshake-probe.ts';

const ENVELOPES = `export default [
  { contract: { family: 'devtools', major: 1 }, kind: 'panel' },
  { contract: { family: 'app', major: 1 }, kind: 'route' },
];
`;

async function withProject(
  frontendSource: string,
  run: (root: string) => Promise<void>,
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
    await Deno.writeTextFile(join(root, 'deno.lock'), '{"version":"5"}\n');
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

function boundedProcess(): ProcessPort {
  const native = new DenoProcess();
  return {
    exec: (_command, args, options) =>
      native.exec(Deno.execPath(), args, { ...options, maxOutputBytes: 65_536 }),
  };
}

Deno.test('frontend probe derives handshakes from the module in a bounded child process', async () => {
  await withProject(ENVELOPES, async (root) => {
    const lockBefore = await Deno.readTextFile(join(root, 'deno.lock'));
    const result = await probeFrontendHandshakes(
      root,
      '@acme/plugin-crons/frontend',
      boundedProcess(),
      { timeoutMs: 30_000 },
    );
    assertEquals(result, {
      status: 'derived',
      handshakes: [{ family: 'app', major: 1 }, { family: 'devtools', major: 1 }],
    });
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lockBefore);
  });
});

Deno.test('frontend probe reports a module without envelopes as a failure', async () => {
  await withProject('export const notDefault = 1;\n', async (root) => {
    const result = await probeFrontendHandshakes(
      root,
      '@acme/plugin-crons/frontend',
      boundedProcess(),
      { timeoutMs: 30_000 },
    );
    assertEquals(result.status, 'failed');
    if (result.status === 'failed') assertStringIncludes(result.message, 'no default export');
  });
});

Deno.test('frontend probe child cannot write to the project', async () => {
  const source = `await Deno.writeTextFile(new URL('./escaped.txt', import.meta.url), 'x');
export default { contract: { family: 'app', major: 1 } };
`;
  await withProject(source, async (root) => {
    const result = await probeFrontendHandshakes(
      root,
      '@acme/plugin-crons/frontend',
      boundedProcess(),
      { timeoutMs: 30_000 },
    );
    assertEquals(result.status, 'failed');
    if (result.status === 'failed') assertStringIncludes(result.message, 'Requires write access');
    assert(!(await exists(join(root, 'plugins', 'crons', 'escaped.txt'))));
  });
});

Deno.test('frontend probe passes bounded permission flags and the frozen scratch lock', async () => {
  await withProject(ENVELOPES, async (root) => {
    let seen: readonly string[] = [];
    const process: ProcessPort = {
      exec: (_command, args) => {
        seen = args;
        return Promise.resolve({
          code: 0,
          stdout:
            'NETSCRIPT_FRONTEND_HANDSHAKE_PROBE={"schemaVersion":1,"status":"derived","handshakes":[{"family":"app","major":1}]}\n',
          stderr: '',
        });
      },
    };
    const result = await probeFrontendHandshakes(root, '@acme/plugin-crons/frontend', process);
    assertEquals(result, { status: 'derived', handshakes: [{ family: 'app', major: 1 }] });
    for (
      const flag of [
        '--frozen',
        '--deny-write',
        '--deny-run',
        '--no-prompt',
        '--node-modules-dir=none',
      ]
    ) {
      assert(seen.includes(flag), flag);
    }
    assertEquals(seen.includes('--allow-write'), false);
    assertEquals(seen.includes('--allow-run'), false);
    const lock = seen.find((arg) => arg.startsWith('--lock='))?.slice(7) ?? '';
    assertEquals(lock.startsWith(root), false);
    assertEquals(seen.at(-1), '@acme/plugin-crons/frontend');
  });
});

Deno.test('frontend probe reports a missing consumer lock without spawning', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-frontend-probe-nolock-' });
  try {
    await Deno.writeTextFile(join(root, 'deno.json'), '{}\n');
    let spawned = false;
    const result = await probeFrontendHandshakes(root, '@acme/x/frontend', {
      exec: () => {
        spawned = true;
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
    });
    assertEquals(result.status, 'failed');
    assertEquals(spawned, false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('readProbePayload validates the child payload', () => {
  const prefix = 'NETSCRIPT_FRONTEND_HANDSHAKE_PROBE=';
  assertEquals(readProbePayload('noise\n'), undefined);
  assertEquals(readProbePayload(`${prefix}{bad`)?.status, 'failed');
  assertEquals(
    readProbePayload(`${prefix}{"schemaVersion":2,"status":"derived","handshakes":[]}`)?.status,
    'failed',
  );
  assertEquals(
    readProbePayload(
      `${prefix}{"schemaVersion":1,"status":"derived","handshakes":[{"family":"app","major":-1}]}`,
    )?.status,
    'failed',
  );
  assertEquals(
    readProbePayload(`${prefix}{"schemaVersion":1,"status":"failed","message":"boom"}`),
    { status: 'failed', message: 'boom' },
  );
});

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}
