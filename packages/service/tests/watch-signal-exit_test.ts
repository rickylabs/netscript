import { assert, assertEquals } from '@std/assert';

function spawnService(
  mode: 'clean' | 'fail-hook' | 'timeout-hook',
  watch: boolean | string = false,
  permissions: readonly string[] = ['--allow-net', '--allow-env', '--allow-read'],
  envOverrides: Readonly<Record<string, string>> = {},
) {
  return new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--no-check',
      '--no-prompt',
      '--unstable-kv',
      ...permissions,
      ...(watch ? [typeof watch === 'string' ? `--watch-hmr=${watch}` : '--watch-hmr'] : []),
      new URL('./_fixtures/watch-service.ts', import.meta.url).pathname,
      mode,
    ],
    env: {
      PORT: '0',
      NO_COLOR: '1',
      ...(watch ? { NETSCRIPT_WATCH_MODE: 'true' } : {}),
      ...envOverrides,
    },
    stdout: 'null',
    stderr: 'piped',
  }).spawn();
}

async function bounded<T>(operation: Promise<T>, timeoutMs = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Service operation exceeded ${timeoutMs} ms.`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function createLineReader(stream: ReadableStream<Uint8Array>): {
  readonly readUntil: (pattern: RegExp, timeoutMs?: number) => Promise<string>;
  readonly close: () => Promise<void>;
} {
  let buffer = '';
  let consumed = 0;
  let done = false;
  const waiters = new Set<() => void>();
  const notify = (): void => {
    for (const wake of waiters) wake();
  };
  const pump = (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of stream) {
        buffer += decoder.decode(chunk, { stream: true });
        notify();
      }
      buffer += decoder.decode();
    } finally {
      done = true;
      notify();
    }
  })();

  const readUntil = async (pattern: RegExp, timeoutMs = 10_000): Promise<string> => {
    const check = (): string | undefined => {
      const slice = buffer.slice(consumed);
      const match = pattern.exec(slice);
      if (!match) return undefined;
      consumed += match.index + match[0].length;
      return buffer;
    };
    const immediate = check();
    if (immediate !== undefined) return immediate;

    return await bounded(
      new Promise<string>((resolve, reject) => {
        const wake = (): void => {
          const hit = check();
          if (hit !== undefined) {
            waiters.delete(wake);
            resolve(hit);
          } else if (done) {
            waiters.delete(wake);
            reject(new Error(`Stream ended before matching ${pattern}. Output:\n${buffer}`));
          }
        };
        waiters.add(wake);
        wake();
      }),
      timeoutMs,
    );
  };

  return {
    readUntil,
    close: async () => {
      await pump.catch(() => undefined);
    },
  };
}

async function cleanup(
  child: Deno.ChildProcess,
  reader: { readonly close: () => Promise<void> },
): Promise<void> {
  try {
    child.kill('SIGKILL');
  } catch {
    // Already exited.
  }
  await child.status.catch(() => undefined);
  await reader.close();
}

Deno.test({
  name: 'a service under --watch-hmr drains, cleans up, and ends its watcher on SIGTERM',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const child = spawnService('clean', true);
    const reader = createLineReader(child.stderr);
    try {
      await reader.readUntil(/fixture-ready/);
      child.kill('SIGTERM');
      await reader.readUntil(/fixture-draining/);
      await reader.readUntil(/fixture-cleaned/);
      const status = await bounded(child.status);
      assertEquals(status.signal, 'SIGKILL');
    } finally {
      await cleanup(child, reader);
    }
  },
});

Deno.test({
  name: 'a service under --watch-hmr reloads on a watched file change and still stops on SIGTERM',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const watched = await Deno.makeTempFile({ suffix: '.ts' });
    await Deno.writeTextFile(watched, 'export const v = 1;\n');
    const child = spawnService('clean', watched);
    const reader = createLineReader(child.stderr);
    try {
      await reader.readUntil(/fixture-ready/);
      await Deno.writeTextFile(watched, 'export const v = 2;\n');
      await reader.readUntil(/fixture-ready/);
      child.kill('SIGTERM');
      await reader.readUntil(/fixture-draining/);
      await reader.readUntil(/fixture-cleaned/);
      const status = await bounded(child.status);
      assertEquals(status.signal, 'SIGKILL');
    } finally {
      await cleanup(child, reader);
      await Deno.remove(watched).catch(() => undefined);
    }
  },
});

Deno.test({
  name:
    'an unwatched service keeps exit codes 0, 1, and 2 and does not wait for the watcher reload window',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    for (
      const [mode, expectedCode] of [
        ['clean', 0],
        ['fail-hook', 1],
        ['timeout-hook', 2],
      ] as const
    ) {
      const child = spawnService(mode, false);
      const reader = createLineReader(child.stderr);
      try {
        await reader.readUntil(/fixture-ready/);
        const started = performance.now();
        child.kill('SIGTERM');
        await reader.readUntil(/fixture-cleaned/);
        const status = await bounded(child.status);
        const elapsedMs = performance.now() - started;
        assertEquals(status.signal, null, mode);
        assertEquals(status.code, expectedCode, mode);
        if (mode === 'clean') {
          assert(
            elapsedMs < 900,
            `Expected unwatched clean shutdown without watcher wait, took ${
              Math.round(elapsedMs)
            } ms`,
          );
        }
      } finally {
        await cleanup(child, reader);
      }
    }
  },
});

Deno.test({
  name: 'a service without permission to read NETSCRIPT_WATCH_MODE still exits cleanly on SIGTERM',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const child = spawnService(
      'clean',
      false,
      ['--allow-net=127.0.0.1', '--allow-env', '--deny-env=NETSCRIPT_WATCH_MODE'],
      { NETSCRIPT_WATCH_MODE: 'true' },
    );
    const reader = createLineReader(child.stderr);
    try {
      await reader.readUntil(/fixture-ready/);
      child.kill('SIGTERM');
      await reader.readUntil(/fixture-cleaned/);
      const status = await bounded(child.status);
      assertEquals(status.signal, null);
      assertEquals(status.code, 0);
    } finally {
      await cleanup(child, reader);
    }
  },
});
