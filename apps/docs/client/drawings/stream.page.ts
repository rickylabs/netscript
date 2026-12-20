/** The words of "Durable streams", and the small objects in its sentences. */
import { mark, type Page, slip } from './page.ts';
import { type Pt, shape } from './shape.ts';

const bars = '<path class="i" style="stroke-width:1.5" d="M3.5 5h5M3.5 9.5h7"/>';

export const page: Page = {
  id: 'stream',
  title: 'Durable streams',
  lead:
    'A stock page loses its connection while orders come in. The page resumes the stream from the last update it processed.',
  h: [358, 462],
  hc: 190,
  hint: 'Sell a product {shop} to publish an update.',
  steps: [
    {
      name: 'Read',
      text:
        '<p>Each sale {shop} appends an update {event} to the stream. The page {page} receives the update {copy}, applies it and commits its offset {head}. The next request starts after that offset.</p><p>NetScript offsets are opaque strings. The numbers in the drawing are labels.</p>',
      goals: ['Sell three products {shop}', 'See the page {page} apply three updates'],
    },
    {
      name: 'Disconnect',
      text:
        '<p>Cut the connection {cut} and keep selling. New updates {event} stay in the stream. The page {page} shows the old counts and keeps its last committed offset {head}.</p><p>The client retries after 1 second and doubles the delay up to 30 seconds.</p>',
      goals: [
        'Cut the connection {cut}',
        'Publish three updates while the page is offline {event}',
      ],
    },
    {
      name: 'Resume',
      text:
        '<p>Restore the connection. On the next retry the client sends its last committed offset {head} and receives the missed updates {event} in order.</p><p>If the connection drops before the client commits an update {lost}, it receives that update again.</p>',
      goals: [
        'Restore the connection with three updates missing {event}',
        'See the page {page} match the shop {shop}',
      ],
    },
    {
      name: 'Reload',
      text:
        '<p>The page keeps its offset {head} in memory. After a reload {page} it reads the stream from the beginning.</p><p>Each update {event} contains the current stock count, so applying the same update twice gives the same result.</p>',
      goals: ['Reload the page {page}', 'See the page match the shop {shop} again'],
    },
  ],
  controls: [['line', 'Cut connection', 1], ['reload', 'Reload page', 3]],
  hot: [0, 1, 2].map((i) => ['s' + i, 'Sell', [i * 100, 236, 100, 88], [0, 22, 100, 88]]),
  counts: ['Updates {event}', 'Offset {head}', 'Max lag', 'Reloads'],
  symbols: {
    shop: mark('press', shape(17, 13, 4), { t: 2.6, x: 4.5, y: 1.5 }),
    event: mark('wait', slip),
    copy: mark('run', slip),
    page: mark('page', shape(17, 14, 0, 3), { t: 2.6, x: 4.5, y: 1, more: bars }),
    head: mark('head', shape(16, 10), { t: 2.6, x: 4.5, y: 4 }),
    cut:
      '<g class="o"><path class="rf off" style="stroke-width:4" d="M1 10h6M15 10h6"/><path class="re off" d="M7 8h4l-4 4zM15 12h-4l4-4z"/></g>',
    lost: mark('lost', [[0, 0], [13, 13], [0, 13]], { t: 2, x: 3.5, y: 4 }) +
      mark('lost', [[0, 0], [9, 0], [13, 4], [13, 13]] as Pt[], { t: 2, x: 7.5, y: 0 }),
  },
  css:
    `@container(max-width:599px){#stream [data-a=s1].hot{left:calc(50% - 50px)}#stream [data-a=s2].hot{left:auto;right:0}}
.sim .ev .n{font-size:20px}.sim .ev .s{font-size:13px;fill:var(--muted)}.sim .read .f{fill:var(--well);stroke:var(--line-2)}.sim .read :is(.n,.s){fill:var(--subtle)}.sim .read :is(.l,.b){fill:none}
.sim .head .f{stroke:var(--ink)}.sim .head .l{fill:var(--sig-l)}.sim .head .b{fill:var(--sig-b)}.sim .head .n{font-size:15px}.sim .head.off .l{fill:var(--q-l)}.sim .head.off .b{fill:var(--q-b)}
.sim .page>.f{stroke:var(--ink)}.sim .page>.l{fill:var(--side-l)}.sim .page>.b{fill:var(--side-b)}.sim .pn{font-size:15px!important}.sim .ps{text-anchor:end;fill:var(--muted)!important}.sim .ps.go{fill:var(--acc)!important}.sim .ps.no{fill:var(--er)!important}
.sim .pg{font-size:13px!important;fill:var(--muted)!important}.sim .pv{font-size:24px!important}.sim .pv.old{fill:var(--subtle)!important}.sim .hit{fill:none;stroke:var(--sig);stroke-width:2}
.sim .rf{fill:none;stroke:var(--sig);stroke-width:8}.sim .rs{fill:none;stroke:var(--sig-b);stroke-width:8}.sim .re{fill:var(--sig)}.sim .re.sd{fill:var(--sig-b)}.sim .rf.off{stroke:var(--control)}.sim .rs.off{stroke:var(--q-b)}.sim .re.off{fill:var(--control)}.sim .re.sd.off{fill:var(--q-b)}
.sim .c1,.sim .c2{fill:none;stroke:var(--ink);stroke-width:2}.sim .c2{stroke:var(--sig)}.sim .cf2{fill:var(--sig);fill-opacity:.14}.sim svg .pag{fill:var(--acc)}`,
};
