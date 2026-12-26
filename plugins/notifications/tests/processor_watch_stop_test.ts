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

const SIGNAL_SHUTDOWN_MODULE = new URL('../processor/src/signal-shutdown.ts', import.meta.url).href;

Deno.test({
  name:
    'notifications processor keeps signal guards through server and store cleanup on repeated SIGTERM',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    for (const watched of [false, true]) {
      const dir = await Deno.makeTempDir({ prefix: `notif-proc-repeat-${watched ? 'w' : 'u'}-` });
      const entry = `${dir}/probe.ts`;
      await Deno.writeTextFile(
        entry,
        [
          `import { installNotificationsProcessorSignalShutdown } from ${
            JSON.stringify(SIGNAL_SHUTDOWN_MODULE)
          };`,
          'const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));',
          'const server = Deno.serve({ port: 0, onListen: () => {} }, () => new Response("ok"));',
          'installNotificationsProcessorSignalShutdown({',
          '  stopRuntime: async () => { console.log("STAGE:RUNTIME_START"); await wait(60); console.log("STAGE:RUNTIME_DONE"); },',
          '  shutdownServer: async () => { console.log("STAGE:SERVER_START"); await wait(120); await server.shutdown(); console.log("STAGE:SERVER_DONE"); },',
          '  closeStore: async () => { console.log("STAGE:STORE_START"); await wait(120); console.log("STAGE:STORE_DONE"); },',
          '});',
          'console.log("READY");',
          '',
        ].join('\n'),
      );
      const child = new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--no-check',
          '--no-prompt',
          '--allow-net',
          '--allow-env',
          '--allow-read',
          ...(watched ? ['--watch'] : []),
          entry,
        ],
        env: {
          NO_COLOR: '1',
          ...(watched ? { NETSCRIPT_WATCH_MODE: 'true' } : {}),
        },
        stdout: 'piped',
        stderr: 'piped',
      }).spawn();
      const reader = createCombinedReader(child);
      try {
        await reader.readUntil(/READY/);
        child.kill('SIGTERM');
        await reader.readUntil(/STAGE:SERVER_START/);
        child.kill('SIGTERM');
        await reader.readUntil(/STAGE:STORE_START/);
        child.kill('SIGTERM');
        const output = await reader.readUntil(/STAGE:STORE_DONE/);
        const status = await bounded(child.status);
        if (watched) {
          assertEquals(status.signal, 'SIGKILL');
        } else {
          assertEquals(status.signal, null);
          assertEquals(status.code, 0);
        }
        const stages = [...output.matchAll(/STAGE:[A-Z_]+/g)].map((m) => m[0]);
        assertEquals(stages, [
          'STAGE:RUNTIME_START',
          'STAGE:RUNTIME_DONE',
          'STAGE:SERVER_START',
          'STAGE:SERVER_DONE',
          'STAGE:STORE_START',
          'STAGE:STORE_DONE',
        ]);
      } finally {
        await cleanup(child, reader);
        await Deno.remove(dir, { recursive: true }).catch(() => undefined);
      }
    }
  },
});

Deno.test({
  name:
    'unwatched notifications processor exits 1 on teardown failure even with an active handle open',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const dir = await Deno.makeTempDir({ prefix: 'notif-proc-teardown-fail-' });
    const entry = `${dir}/probe-fail.ts`;
    await Deno.writeTextFile(
      entry,
      [
        `import { installNotificationsProcessorSignalShutdown } from ${
          JSON.stringify(SIGNAL_SHUTDOWN_MODULE)
        };`,
        'setInterval(() => {}, 60_000);',
        'const server = Deno.serve({ port: 0, onListen: () => {} }, () => new Response("ok"));',
        'installNotificationsProcessorSignalShutdown({',
        '  stopRuntime: async () => { console.log("STAGE:RUNTIME_DONE"); },',
        '  shutdownServer: async () => { await server.shutdown(); console.log("STAGE:SERVER_DONE"); },',
        '  closeStore: async () => { console.log("STAGE:STORE_ATTEMPT"); throw new Error("store close boom"); },',
        '});',
        'console.log("READY");',
        '',
      ].join('\n'),
    );
    const child = new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-check',
        '--no-prompt',
        '--allow-net',
        '--allow-env',
        '--allow-read',
        entry,
      ],
      env: { NO_COLOR: '1' },
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();
    const reader = createCombinedReader(child);
    try {
      await reader.readUntil(/READY/);
      const started = performance.now();
      child.kill('SIGTERM');
      const output = await reader.readUntil(/STAGE:STORE_ATTEMPT/);
      const status = await bounded(child.status, 3_000);
      const elapsedMs = performance.now() - started;
      assertEquals(status.signal, null);
      assertEquals(status.code, 1);
      assert(
        elapsedMs < 2_000,
        `Expected prompt exit on unwatched teardown failure, took ${Math.round(elapsedMs)} ms`,
      );
      const stages = [...output.matchAll(/STAGE:[A-Z_]+/g)].map((m) => m[0]);
      assertEquals(stages, ['STAGE:RUNTIME_DONE', 'STAGE:SERVER_DONE', 'STAGE:STORE_ATTEMPT']);
    } finally {
      await cleanup(child, reader);
      await Deno.remove(dir, { recursive: true }).catch(() => undefined);
    }
  },
});
