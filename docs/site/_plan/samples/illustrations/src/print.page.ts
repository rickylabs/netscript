/** Example for the guide: the words around `print.view.ts`. Runs when the page is built. */
import { mark, type Page, slip } from './page.ts';

const doc = mark('wait', slip);
export const page: Page = {
  id: 'print',
  title: 'Print queue',
  lead: 'One printer takes the oldest document {doc} in the queue.',
  h: [110, 110],
  hc: 56,
  steps: [{
    name: 'Queue',
    text: '<p>Printing takes 1.2 seconds. Other documents wait.</p>',
    goals: ['Print three documents {doc}'],
  }],
  hint: 'Press the document {doc} to print it.',
  controls: [],
  hot: [['add', 'Print document 1', [2, 26, 76, 78], [2, 26, 76, 78]]],
  counts: ['Documents {doc}', 'Printed'],
  symbols: { doc },
};
