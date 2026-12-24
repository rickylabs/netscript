import { assert, assertEquals } from '@std/assert';
import { codeFrame } from './code-frame.ts';

Deno.test('one shell command is a field, and everything else is a block', () => {
  assertEquals(codeFrame('netscript --help\n', 'sh').className, 'ns-code-block is-command');
  assertEquals(codeFrame('cd app\nnetscript --help', 'sh').className, 'ns-code-block');
  assertEquals(codeFrame('const a = 1;', 'ts').className, 'ns-code-block');
  assertEquals(codeFrame('deno task dev', 'sh', 'tools/dev').className, 'ns-code-block');
});

Deno.test('the header names the file and what the button copies', () => {
  const file = codeFrame('// a/b.ts\nexport {};', 'ts').header;
  assert(file.includes('<span class="ns-code-path">a/b.ts</span>'));
  assert(file.includes('aria-label="Copy a/b.ts"'));
  assert(codeFrame('netscript --help', 'sh').header.includes('aria-label="Copy command"'));
  assert(codeFrame('{}', 'jsonc').header.includes('aria-label="Copy JSON with comments code"'));
  const tab = codeFrame('1', 'ts', undefined, 'A "tab" & more').header;
  assert(tab.includes('<span class="ns-code-label">A &quot;tab&quot; &amp; more</span>'));
  for (const header of [file, tab]) {
    assert(header.startsWith('<div class="ns-code-header" data-twin-ignore data-pagefind-ignore>'));
  }
});
