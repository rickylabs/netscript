import { assert, assertEquals } from '@std/assert';
import { FRONT_MATTER, problems, read } from './read-site.ts';

const REFERENCE = FRONT_MATTER.replace('type: guide', 'type: reference')
  .replace(/touches:\n.*\n/, '');

/** The errors of a page without the folder of the content. */
async function errorsOf(files: Record<string, string>): Promise<string[]> {
  const [, ...lines] = (await problems(files)).split('\n');
  return lines.map((line) => line.replace('docs/content/', ''));
}

Deno.test('a block without the form of its role stops the build with its file and line', async () => {
  const blocks = [
    '<!-- role: margin-note -->\nA note about nothing.',
    '<!-- role: code -->\nText.',
    '<!-- role: section -->\n## Two\n\nText.',
    '<!-- role: callout -->\nNo title.',
    '<!-- role: recovery -->\n**Message:** `Error`\n**Cause:** A reason.',
    '<!-- role: tree -->\n- `main.ts`: Mine',
    '<!-- role: next -->\n- Read more',
    '<!-- role: facts -->\n- Without a name',
  ];
  assertEquals(await errorsOf({ 'a.md': `${REFERENCE}\n${blocks.join('\n\n')}\n` }), [
    'a.md:9 The role "margin-note" needs a block above it.',
    'a.md:12 The role "code" needs a code block and nothing else.',
    'a.md:15 The role "section" needs a heading with "##" and nothing else.',
    'a.md:20 The role "callout" needs a first sentence in bold, which is its title.',
    'a.md:23 The role "recovery" needs one paragraph with "**Message:**" or "**Symptom:**", ' +
    '"**Cause:**" and "**Fix:**", each with a text.',
    'a.md:28 The role "tree" needs entries such as "`main.ts`: Yours". The owner is Yours, ' +
    'Entry added, Generated or left out.',
    'a.md:30 The role "next" needs a list in which each entry begins with a link to a page.',
    'a.md:33 The role "facts" needs a list of entries such as "**Lease:** 60 s, renewed every 20 s".',
  ]);
});

Deno.test('facts have a name, a value and a detail, and a symptom is not a message', async () => {
  const { pages: [page] } = await read({
    'a.md': `${REFERENCE}
<!-- role: facts -->
- **Delivery:** At least once
- **Lease:** 60 s, renewed every 20 s

<!-- role: recovery -->
**Symptom:** The order waits.
**Cause:** A reason.
**Fix:** A way out.
`,
  });
  const [facts, recovery] = page.blocks.map(({ part }) => part);
  assertEquals(facts, {
    facts: [
      { name: 'Delivery', value: 'At least once' },
      { name: 'Lease', value: '60 s', detail: 'Renewed every 20 s' },
    ],
  });
  assert(recovery && 'recovery' in recovery);
  assertEquals(recovery.recovery.kind, 'symptom');
});
