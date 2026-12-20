import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Writes the page and the styles that the tests open. */
export default function build(): void {
  execFileSync(
    'deno',
    [
      'run',
      '--no-lock',
      '--allow-read',
      '--allow-write=test-results',
      '--allow-run',
      'theme-build.ts',
    ],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit' },
  );
}
