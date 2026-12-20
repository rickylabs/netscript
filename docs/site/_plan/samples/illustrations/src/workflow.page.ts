/** The words of "Order workflow", and the small objects that stand in its sentences. */
import { mark, type Page, slip } from './page.ts';
import { type Pt, shape } from './shape.ts';

const coin = shape(14, 14, 4.5, 4.5, 4.5, 4.5), card = shape(17, 13, 0, 3);
const flag: Pt[] = [[0, 0], [16, 0], [11, 5], [16, 10], [0, 10]];
const dots = '<path class="i" style="stroke-width:1.3" d="M3.5 9h7"/>';

export const page: Page = {
  id: 'workflow',
  title: 'Order workflow',
  lead:
    'Checkout gives the customer 15 minutes to pay. If the timer fires first, the saga runs the ReleaseStock handler and cancels the order.',
  h: [420, 542],
  hc: 190,
  hint: 'Place an order {order}, then pay for it {coin}.',
  steps: [
    {
      name: 'Payment',
      text:
        '<p>Placing an order {order} reserves an item from stock {box}. The saga saves its state {saved} between messages and schedules a timer {flag} for 15 minutes later. When the payment arrives {coin}, the order ships.</p><p>If the payment arrives first, the timer does nothing. The handler checks the saved status before it cancels.</p>',
      goals: [
        'Place an order {order} and pay for it {coin}',
        'Move the clock past its timer {flag}',
      ],
    },
    {
      name: 'Timeout',
      text:
        '<p>If the timer {flag} fires while the order is unpaid {saved}, the saga runs its compensation. The ReleaseStock handler returns the item {box} to stock and cancels the order {ended}.</p><p>You write the compensation handler. A message handler starts it by returning sagaCompensate.</p>',
      goals: [
        'Place an order {order} and advance the clock 15 minutes',
        'See the item return to stock {box}',
      ],
    },
    {
      name: 'Restart',
      text:
        '<p>Orders {saved} and timers {flag} are in durable storage. After a crash, a replacement process {worker} reads them and continues. A timer that came due while the process was down {over} is handled after the restart.</p><p>Payment messages {coin} sent during the outage wait in the queue.</p>',
      goals: [
        'Crash the process while an order is unpaid {saved}',
        'Move the clock past the timer {over} and start the process',
      ],
    },
    {
      name: 'Refund',
      text:
        '<p>A payment {coin} can arrive after the order was cancelled {ended}. The PaymentReceived handler still runs, and the order stays cancelled. Without a refund step your app keeps the payment {late}.</p><p>Add the refund in that handler, next to the status check.</p>',
      goals: ['Pay for a cancelled order {late}', 'Add the refund step and pay late again {coin}'],
    },
  ],
  controls: [['later', '+15 min', 0], ['process', 'Crash process', 2], ['refund', 'Add refund', 3]],
  hot: [
    ['order', 'Place order', [0, 38, 80, 88], [0, 24, 79, 88]],
    ['pay', 'Pay', [80, 38, 82, 88], [79, 24, 78, 88]],
  ],
  extra:
    '<input type="range" class="need" data-a="clock" min="0" max="120" value="0" aria-label="Time of day, forward only">',
  counts: ['Orders {order}', 'Shipped {box}', 'Cancelled {ended}', 'Not refunded {late}'],
  symbols: {
    order: mark('wait', slip),
    box: mark('box', shape(13, 13), {
      t: 3.4,
      x: 5.5,
      y: 1,
      more: '<path class="i" d="M4.5 .5v3.5h4v-3.5"/>',
    }),
    saved: mark('card open', card, { t: 0, x: 2.5, y: 3, more: dots }),
    ended: mark('card', card, { t: 0, x: 2.5, y: 3, more: dots }),
    flag: mark('flag', flag, { t: 2, x: 4, y: 4 }),
    over: mark('flag again', flag, { t: 2, x: 4, y: 4 }),
    coin: mark('coin', coin, { t: 2.4 }),
    late: mark('bad', coin, { t: 2.4 }),
    worker: mark('worker', shape(17, 13, 0, 3), {
      x: 4,
      y: 2,
      more: '<path class="wf" d="M2.5 2.5h7v8h-7z"/>',
    }),
  },
  css:
    `#workflow [data-a=clock]{position:absolute;z-index:2;left:12px;right:16px;top:348px;width:calc(100% - 28px);height:46px;appearance:none;background:none;cursor:grab;touch-action:pan-y}#workflow [data-a=clock]:active{cursor:grabbing}#workflow [data-a=clock]::-webkit-slider-thumb{appearance:none;width:56px;height:46px;background:none;border:0}#workflow [data-a=clock]::-moz-range-thumb{width:56px;height:46px;background:none;border:0;opacity:0}@container(max-width:599px){#workflow [data-a=clock]{top:470px}}
.sim .small .n{font-size:13px}.sim .card .f{stroke:var(--control);stroke-dasharray:4 3;fill:var(--well)}.sim .card :is(.l,.b){fill:none}.sim .card .n{font-size:15px;fill:var(--subtle)}.sim .card .s{fill:var(--subtle)}.sim .card .i{stroke:var(--control)}
.sim .card.open .f{stroke:var(--ink)}.sim .card.open :is(.n,.s){fill:var(--ink)}.sim .card.open .i{stroke:var(--ink)}.sim .card.over .f{stroke:var(--am);stroke-width:1.5}.sim .card.over .n{fill:var(--ink)}.sim .card.over .s{fill:var(--am)}
.sim .card.paid .f{fill:var(--ink);stroke:var(--ink);stroke-dasharray:none}.sim .card.paid :is(.n,.s){fill:var(--on)}.sim .card.owed .f{stroke:var(--er)}.sim .card.owed .n{fill:var(--ink)}.sim .card.owed .s{fill:var(--er)}
.sim .box .f{stroke:var(--ink)}.sim .box .l{fill:var(--side-l)}.sim .box .b{fill:var(--side-b)}.sim .box .i{stroke-width:1.25;stroke:var(--control)}
.sim .coin .f{stroke:var(--ink)}.sim .bad .f{fill:var(--er-bg);stroke:var(--er)}.sim .flag .f{stroke:var(--control)}.sim .flag.again .f{stroke:var(--am)}
.sim .hand .f{stroke:var(--ink)}.sim .hand .l{fill:var(--sig-l)}.sim .hand .b{fill:var(--sig-b)}.sim .hand .n{font-size:15px}
.sim .idle .f{fill:none;stroke:var(--line-2);stroke-dasharray:4 3}.sim .idle :is(.l,.b){fill:none}.sim .idle .s{fill:var(--subtle)}.sim .past{fill:var(--line)}
.sim .cv{fill:var(--well);stroke:var(--control)}.sim .cv.now{stroke:var(--ink)}.sim .cp{fill:none;stroke:var(--ink);stroke-width:1.5}.sim .cp.off{stroke:var(--line-2)}.sim .cp.on{stroke:var(--am);fill:var(--am-f)}.sim .cu{fill:none;stroke:var(--ink);stroke-width:1.75}.sim .cl{stroke:var(--sig);stroke-width:1.5}`,
};
