import { assert, assertEquals } from 'jsr:@std/assert@^1';
import { createLibraryUi, type LibraryFile, type LibraryUiView } from '../plugin/ui-controller.ts';
import { generateLibrary } from '../src/generate.ts';
import { serializeLibrary } from '../src/validate-library.ts';
import { fixtureInput } from './fixture.ts';

interface Harness {
  readonly view: LibraryUiView;
  readonly posted: { type: string; bundle?: unknown }[];
  readonly ui: ReturnType<typeof createLibraryUi>;
}

async function harness(): Promise<Harness> {
  const posted: { type: string; bundle?: unknown }[] = [];
  const view: LibraryUiView = {
    status: { textContent: '' },
    fileKey: { value: '' },
    items: { value: '', disabled: false },
    library: { value: '', disabled: false },
    generate: { disabled: false },
    import: { disabled: false },
    export: { disabled: false },
    connect: { disabled: true },
    reset: { disabled: false },
    download: () => {},
  };
  const ui = createLibraryUi(view, (message) => {
    posted.push(message as { type: string; bundle?: unknown });
  });
  await ui.receive({
    pluginMessage: { type: 'sources', sources: fixtureInput(), fileKey: 'FixtureFileKey1' },
  });
  return { view, posted, ui };
}

const file = (text: string): LibraryFile => ({ text: () => Promise.resolve(text) });
const imports = (posted: Harness['posted']): number =>
  posted.filter((message) => message.type === 'import' || message.type === 'export').length;

for (const items of ['', 'example-button']) {
  Deno.test(`a malformed library file disables import and sends zero import messages (items: "${items}")`, async () => {
    const { view, posted, ui } = await harness();
    view.items.value = items;
    ui.itemsChanged();
    assertEquals(ui.state(), 'generated');
    assertEquals(view.import.disabled, false);
    await ui.selectFile(file('{ "schemaVersion": 1, malformed'));
    assertEquals(ui.state(), 'file-invalid');
    assertEquals(view.import.disabled, true);
    assertEquals(view.export.disabled, true);
    assertEquals(view.generate.disabled, true);
    assertEquals(view.items.disabled, true);
    assertEquals(view.reset.disabled, false);
    // Even a forced click never falls back to generating from the items field.
    ui.send('import');
    ui.send('export');
    ui.itemsChanged();
    ui.generate();
    ui.send('import');
    assertEquals(imports(posted), 0);
    assert(view.status.textContent?.includes('failed validation'), view.status.textContent ?? '');
    // A structurally valid JSON document that is not the current library is also refused.
    await ui.selectFile(file('{"coverage":{"selected":["example-button"]}}'));
    assertEquals(ui.state(), 'file-invalid');
    ui.send('import');
    assertEquals(imports(posted), 0);
  });
}

Deno.test('import stays disabled while a library file loads and resumes only after a valid file or reset', async () => {
  const { view, posted, ui } = await harness();
  view.items.value = 'example-button';
  const pending = Promise.withResolvers<string>();
  const loading = ui.selectFile({ text: () => pending.promise });
  assertEquals(ui.state(), 'file-loading');
  assertEquals(view.import.disabled, true);
  ui.send('import');
  assertEquals(imports(posted), 0);
  pending.resolve('not json');
  await loading;
  assertEquals(ui.state(), 'file-invalid');
  ui.send('import');
  assertEquals(imports(posted), 0);

  const library = generateLibrary(fixtureInput());
  await ui.selectFile(file(serializeLibrary(library)));
  assertEquals(ui.state(), 'file-valid');
  assertEquals(view.import.disabled, false);
  ui.send('import');
  assertEquals(imports(posted), 1);
  assertEquals(serializeLibrary(posted.at(-1)?.bundle), serializeLibrary(library));

  // A slower, superseded load never overrides the newer choice.
  const stale = Promise.withResolvers<string>();
  const superseded = ui.selectFile({ text: () => stale.promise });
  await ui.selectFile(file('[malformed'));
  stale.resolve(serializeLibrary(library));
  await superseded;
  assertEquals(ui.state(), 'file-invalid');
  ui.send('import');
  assertEquals(imports(posted), 1);

  // Explicit reset returns to generated mode and clears the chosen file.
  view.library.value = 'C:\\fakepath\\library.json';
  ui.reset();
  assertEquals(ui.state(), 'generated');
  assertEquals(view.library.value, '');
  assertEquals(view.import.disabled, false);
  assertEquals(view.reset.disabled, true);
  ui.send('import');
  assertEquals(imports(posted), 2);

  // Clearing the file input is the other explicit way back to generated mode.
  await ui.selectFile(file('{'));
  assertEquals(ui.state(), 'file-invalid');
  await ui.selectFile(undefined);
  assertEquals(ui.state(), 'generated');
  ui.send('import');
  assertEquals(imports(posted), 3);
});
