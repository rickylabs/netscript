import { createLibraryUi } from './ui-controller.ts';

function element(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element: ${id}`);
  return element;
}
function input(id: string): HTMLInputElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLInputElement)) throw new Error(`Missing input: ${id}`);
  return element;
}
function button(id: string): HTMLButtonElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLButtonElement)) throw new Error(`Missing button: ${id}`);
  return element;
}
const downloads = element('downloads');
const items = input('items');
const library = input('library');
const urls: string[] = [];

function download(files: Readonly<Record<string, string>>): void {
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  downloads.replaceChildren();
  for (const [name, content] of Object.entries(files)) {
    const url = URL.createObjectURL(
      new Blob([content], { type: name.endsWith('.json') ? 'application/json' : 'text/plain' }),
    );
    urls.push(url);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.textContent = name;
    downloads.appendChild(anchor);
  }
}

const ui = createLibraryUi(
  {
    status: element('status'),
    fileKey: input('file-key'),
    items,
    library,
    generate: button('generate'),
    import: button('import'),
    export: button('export'),
    connect: button('connect'),
    reset: button('reset'),
    download,
  },
  (pluginMessage) => parent.postMessage({ pluginMessage }, '*'),
);
items.oninput = () => ui.itemsChanged();
library.onchange = () => ui.selectFile(library.files?.[0]);
button('generate').onclick = () => ui.generate();
button('import').onclick = () => ui.send('import');
button('export').onclick = () => ui.send('export');
button('connect').onclick = () => ui.connect();
button('reset').onclick = () => ui.reset();
globalThis.onmessage = (event: MessageEvent<unknown>) => {
  if (event.source !== parent) return;
  return ui.receive(event.data);
};
parent.postMessage({ pluginMessage: { type: 'init' } }, '*');
