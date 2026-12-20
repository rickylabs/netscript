import { assert, assertEquals } from '@std/assert';

const PROCESSOR_ENTRY = new URL('../processor/src/main.ts', import.meta.url).pathname;

function spawnProcessor(
  kvPath: string,
  watch: boolean | string = false,
) {
  return new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--no-check',
      '--no-prompt',
      '--unstable-kv',
      '--allow-net',
      '--allow-env',
      '--allow-read',
      '--allow-write',
      ...(watch ? [typeof watch === 'string' ? `--watch=${watch}` : '--watch'] : []),
      PROCESSOR_ENTRY,
    ],
    env: {
      PORT: '0',
      NO_COLOR: '1',
      NETSCRIPT_NOTIFICATIONS_KV_PATH: kvPath,
      ...(watch ? { NETSCRIPT_WATCH_MODE: 'true' } : {}),
    },
    stdout: 'piped',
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
          () => reject(new Error(`Processor operation exceeded ${timeoutMs} ms.`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function createCombinedReader(child: Deno.ChildProcess): {
  readonly readUntil: (pattern: RegExp, timeoutMs?: number) => Promise<string>;
  readonly close: () => Promise<void>;
} {
  let buffer = '';
  let consumed = 0;
  let openStreams = 2;
  const waiters = new Set<() => void>();
  const notify = (): void => {
    for (const wake of waiters) wake();
  };
  const drain = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of stream) {
        buffer += decoder.decode(chunk, { stream: true });
        notify();
      }
      buffer += decoder.decode();
    } finally {
      openStreams--;
      notify();
    }
  };
  const pumping = Promise.all([drain(child.stdout), drain(child.stderr)]);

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
          } else if (openStreams === 0) {
            waiters.delete(wake);
            reject(new Error(`Streams ended before matching ${pattern}. Output:\n${buffer}`));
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
      await pumping.catch(() => undefined);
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
  name: 'notifications processor under --watch drains and ends its Deno watcher on SIGTERM',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const dir = await Deno.makeTempDir({ prefix: 'notif-proc-watch-' });
    const child = spawnProcessor(`${dir}/notif.kv`, true);
    const reader = createCombinedReader(child);
    try {
      const output = await reader.readUntil(/Listening on http:\/\/[^/\s]+:(\d+)\//);
      const portMatch = /Listening on http:\/\/[^/\s]+:(\d+)\//.exec(output);
      assert(portMatch, `Expected listening port in output:\n${output}`);
      const health = await fetch(`http://127.0.0.1:${portMatch[1]}/health`);
      await health.body?.cancel();
      assert(health.status === 200 || health.status === 503);

      child.kill('SIGTERM');
      const status = await bounded(child.status);
      assertEquals(status.signal, 'SIGKILL');
    } finally {
      await cleanup(child, reader);
      await Deno.remove(dir, { recursive: true }).catch(() => undefined);
    }
  },
});

Deno.test({
  name: 'notifications processor under --watch reloads on file change and still stops on SIGTERM',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const dir = await Deno.makeTempDir({ prefix: 'notif-proc-reload-' });
    const watched = `${dir}/watched.ts`;
    await Deno.writeTextFile(watched, 'export const v = 1;\n');
    const child = spawnProcessor(`${dir}/notif.kv`, watched);
    const reader = createCombinedReader(child);
    try {
      await reader.readUntil(/Listening on http:\/\//);
      await Deno.writeTextFile(watched, 'export const v = 2;\n');
      await reader.readUntil(/Listening on http:\/\//);

      child.kill('SIGTERM');
      const status = await bounded(child.status);
      assertEquals(status.signal, 'SIGKILL');
    } finally {
      await cleanup(child, reader);
      await Deno.remove(dir, { recursive: true }).catch(() => undefined);
    }
  },
});

Deno.test({
  name: 'notifications processor without --watch exits cleanly with code 0 without watcher delay',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const dir = await Deno.makeTempDir({ prefix: 'notif-proc-unwatched-' });
    const child = spawnProcessor(`${dir}/notif.kv`, false);
    const reader = createCombinedReader(child);
    try {
      await reader.readUntil(/Listening on http:\/\//);
      const started = performance.now();
      child.kill('SIGTERM');
      const status = await bounded(child.status);
      const elapsedMs = performance.now() - started;
      assertEquals(status.signal, null);
      assertEquals(status.code, 0);
      assert(
        elapsedMs < 900,
        `Expected unwatched clean shutdown without watcher wait, took ${Math.round(elapsedMs)} ms`,
      );
    } finally {
      await cleanup(child, reader);
      await Deno.remove(dir, { recursive: true }).catch(() => undefined);
    }
  },
});
