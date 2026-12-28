import { createService } from '../../mod.ts';

const mode = Deno.args[0] ?? 'clean';

const builder = createService({}, { name: 'watch-signal-probe' }).onShutdown(async () => {
  console.error('fixture-draining');
  if (mode === 'fail-hook') {
    throw new Error('shutdown hook failed');
  }
  if (mode === 'timeout-hook') {
    await new Promise(() => {});
  }
});

await builder.serve({
  hostname: '127.0.0.1',
  port: 0,
  drainTimeoutMs: mode === 'timeout-hook' ? 120 : 5_000,
  onCleanup: [() => {
    console.error('fixture-cleaned');
  }],
});

console.error('fixture-ready');
