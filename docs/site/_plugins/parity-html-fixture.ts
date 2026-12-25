import { match, strictEqual } from 'node:assert';
import { articleDiff } from '../../../tools/docs-site/parity/articles.ts';
import { parsePage } from './parity-html.ts';

const html =
  '<article class="ns-prose"><h2 id="a">Title</h2><p>Read this</p><ol><li>A</li><li>B</li></ol>' +
  '<pre><code><span>  example</span>\n</code></pre><table><tr><td>A</td><td>B</td></tr></table>' +
  '<aside class="ns-callout" data-variant="note">Note</aside><figure class="ns-diagram"><svg role="img" aria-label="A path"><desc>From A to B</desc><text>Start</text></svg></figure></article>';
const compare = (value: string) =>
  articleDiff('/guide/', parsePage(html).article!, parsePage(value).article!);

Deno.test('ordered article comparison preserves structure, code, callout kind and diagram descriptions', () => {
  for (
    const [before, after] of [
      ['id="a"', 'id="b"'],
      ['Read this', 'Read'],
      ['<ol>', '<ul>'],
      ['  example', ' example'],
      ['A</td><td>B', 'AB</td><td>'],
      ['note', 'danger'],
      ['A path', 'Path'],
      ['From A to B', ''],
      ['Start', 'End'],
    ]
  ) {
    match(compare(html.replace(before, after)) ?? '', /\/guide\/ at position/);
  }
  strictEqual(
    compare(
      html.replace('Read this', 'Read   this').replace('<span>  example</span>', '  example')
        .replace(
          '</pre>',
          '</pre><button data-code-wrap>Wrap</button><button data-code-copy>Copy</button>',
        ),
    ),
    undefined,
  );
});
