import { assertEquals, assertRejects } from 'jsr:@std/assert@^1';
import { createCompileServiceCommand } from './compile-service-command.ts';
import type { ServiceCompileInput } from '../../../../kernel/ports/service-compiler-port.ts';

Deno.test('compile passes only the requested grants and settings to the compiler', async () => {
  const calls: ServiceCompileInput[] = [];
  const command = createCompileServiceCommand(() => '/project', (input) => {
    calls.push(input);
    return Promise.resolve({
      path: input.out,
      target: 'host',
      profile: 'linux-container',
      sizeBytes: 1,
      maxOldSpaceSize: 333,
      workers: input.workers,
    });
  });
  await command.parse([
    '--allow-net',
    'src/main.ts',
    '--out',
    'dist/app',
    '--allow-env=PORT',
    '--allow-env=USER',
    '--allow-read=/proc/self/limits',
    '--profile',
    'linux-container',
    '--max-old-space-size',
    '333',
    '--no-bundle',
    '--unstable-net',
    '--otel',
    '--include',
    'a.txt',
    '--include',
    'b.txt',
    '--worker',
    'src/w.ts',
  ]);
  assertEquals(calls, [{
    root: '/project',
    entry: 'src/main.ts',
    out: 'dist/app',
    target: undefined,
    permissions: [
      '--allow-read=/proc/self/limits',
      '--allow-env=PORT',
      '--allow-env=USER',
      '--allow-net',
    ],
    profile: 'linux-container',
    maxOldSpaceSize: 333,
    bundle: false,
    unstableNet: true,
    otel: true,
    assets: ['a.txt', 'b.txt'],
    workers: ['src/w.ts'],
  }]);
});

Deno.test('compile rejects malformed limits and extra positional arguments before compilation', async () => {
  for (
    const extra of [['--max-old-space-size', '1.5'], ['--max-old-space-size', '0'], ['other.ts'], [
      '--allow-all',
    ]]
  ) {
    const command = createCompileServiceCommand(() => '.', () => {
      throw new Error('unexpected compiler invocation');
    }).throwErrors();
    const error = await assertRejects(
      () => command.parse(['main.ts', '--out', 'app', ...extra]),
      Error,
    );
    assertEquals(error.message.includes('unexpected compiler invocation'), false);
  }
});
