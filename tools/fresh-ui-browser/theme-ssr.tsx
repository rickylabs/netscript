import { render } from 'preact-render-to-string';
import { ThemePage } from './theme-fixture.tsx';

/** Layers stand in their case instead of at their trigger, so one picture shows them all. */
const layout = `
body { padding: 24px 12px; background: var(--ns-bg); color: var(--ns-fg); font-family: var(--ns-font-sans) }
h1, h2 { font-size: 14px }
section { padding: 16px 12px }
.cases { display: flex; flex-wrap: wrap; align-items: start; gap: 28px; padding: 12px 0 12px 12px }
.case { max-inline-size: 100% }
.case dialog { position: static !important; max-inline-size: 100% !important; margin: 0 }
.case dialog[data-side] { inline-size: 100%; block-size: auto }
[data-family='dialog'] .ns-btn[data-part='trigger'] { display: none }
.sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%) }
`;

/** Opens the layers and sets the mixed state, which HTML cannot say. */
const script = `
for (const dialog of document.querySelectorAll('dialog')) { dialog.close(); dialog.show() }
for (const box of document.querySelectorAll('[data-mixed="true"]')) box.indeterminate = true;
document.activeElement?.blur();
const layers = [...document.querySelectorAll('[popover]')];
for (const layer of layers) {
  layer.popover = 'manual'; // an automatic popover closes the one before it
  Object.assign(layer.style, { position: 'absolute', positionArea: 'none', inset: 'auto', margin: '0' });
  layer.style.inlineSize = layer.closest('.case').style.inlineSize;
  layer.showPopover();
}
document.fonts.ready.then(() => {
  for (const layer of layers) {
    const { style } = layer.closest('.case');
    style.inlineSize = layer.offsetWidth + 'px';
    style.blockSize = layer.offsetHeight + 'px';
  }
  for (const layer of layers) {
    const place = layer.closest('.case').getBoundingClientRect();
    layer.style.left = place.left + scrollX + 'px';
    layer.style.top = place.top + scrollY + 'px';
  }
  document.documentElement.dataset.ready = 'true';
});
`;

await Deno.stdout.write(new TextEncoder().encode(
  `<!doctype html><html lang="en" data-theme="netscript" data-scheme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>NetScript theme</title><link rel="stylesheet" href="/theme.css"><style>${layout}</style></head><body>${
    render(<ThemePage />)
  }<script>${script}</script></body></html>`,
));
