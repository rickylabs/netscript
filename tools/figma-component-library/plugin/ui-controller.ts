import { z } from 'zod';
import type { ImportReceipt, LibraryBundle, LibraryInput } from '../src/contract.ts';
import { generateLibrary } from '../src/generate.ts';
import { serializeLibrary, validateLibrary } from '../src/validate-library.ts';
import { codeConnectFiles, validateReceipt } from '../src/code-connect.ts';

/**
 * Where the next import/export bundle comes from.
 *
 * - `generated`: from the registry items field (or the full inventory when it is empty).
 * - `file-loading`: a chosen library file is still being read and validated.
 * - `file-valid`: a chosen library file validated; it is the only bundle source.
 * - `file-invalid`: a chosen library file failed; nothing is imported until a valid file loads or
 *   the operator clears the file or resets to generated mode.
 */
export type LibrarySourceState = 'generated' | 'file-loading' | 'file-valid' | 'file-invalid';

/** A control the controller enables or disables. */
export interface UiControl {
  disabled: boolean;
}

/** The view surface the controller drives; the browser binds real DOM elements to it. */
export interface LibraryUiView {
  readonly status: { textContent: string | null };
  readonly fileKey: { value: string };
  readonly items: UiControl & { value: string };
  readonly library: UiControl & { value: string };
  readonly generate: UiControl;
  readonly import: UiControl;
  readonly export: UiControl;
  readonly connect: UiControl;
  readonly reset: UiControl;
  /** Offer generated files to the operator as downloads. */
  download(files: Readonly<Record<string, string>>): void;
}

/** A chosen library file; only its text is read. */
export interface LibraryFile {
  text(): Promise<string>;
}

/** Operations the browser wires to DOM events and host messages. */
export interface LibraryUiController {
  /** Current bundle source state. */
  readonly state: () => LibrarySourceState;
  /** Generate and download `library.json` from the items field. */
  generate(): void;
  /** Ask the native host to import or inspect the current bundle. */
  send(type: 'import' | 'export'): void;
  /** The items field changed. */
  itemsChanged(): void;
  /** A library file was chosen, or the choice was cleared (`undefined`). */
  selectFile(file: LibraryFile | undefined): Promise<void>;
  /** Discard any chosen file and return to generated mode. */
  reset(): void;
  /** Download Code Connect files for the inspected bundle. */
  connect(): Promise<void>;
  /** Handle one `pluginMessage` envelope from the native host. */
  receive(data: unknown): Promise<void>;
}

const sourceSchema: z.ZodType<LibraryInput> = z.object({
  catalog: z.unknown(),
  registry: z.unknown(),
  collections: z.unknown(),
  style: z.string().min(1),
  aliases: z.record(z.string(), z.string()),
}).strict();
const messageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('sources'), sources: sourceSchema, fileKey: z.string() }).strict(),
  z.object({
    type: z.literal('digest-request'),
    request: z.number().int().positive(),
    text: z.string(),
  }).strict(),
  z.object({ type: z.literal('result'), bundle: z.unknown(), receipt: z.unknown() }).strict(),
  z.object({ type: z.literal('error'), message: z.string() }).strict(),
]);

/** Create the plugin UI state machine over an injected view and host message port. */
export function createLibraryUi(
  view: LibraryUiView,
  post: (pluginMessage: unknown) => void,
): LibraryUiController {
  let sources: LibraryInput | undefined;
  let state: LibrarySourceState = 'generated';
  let bundle: LibraryBundle | undefined;
  let receipt: ImportReceipt | undefined;
  let fileLoad = 0;

  const blocked = (): boolean => state === 'file-loading' || state === 'file-invalid';
  function render(): void {
    view.import.disabled = blocked();
    view.export.disabled = blocked();
    view.generate.disabled = state !== 'generated';
    view.items.disabled = state !== 'generated';
    view.reset.disabled = state === 'generated';
  }
  function report(error: unknown): void {
    view.status.textContent = error instanceof Error
      ? error.message
      : 'Component-library operation failed';
  }
  function invalidate(): void {
    receipt = undefined;
    view.connect.disabled = true;
  }
  function enter(next: LibrarySourceState): void {
    state = next;
    render();
  }
  function currentBundle(): LibraryBundle {
    if (!sources) throw new Error('Code-owned sources are still loading');
    if (state === 'file-loading') {
      throw new Error('Library file is still loading; import stays disabled until it validates');
    }
    if (state === 'file-invalid') {
      throw new Error(
        'Library file failed validation; choose a valid file, clear it or reset to registry items',
      );
    }
    if (state === 'file-valid') {
      if (!bundle) throw new Error('Validated library file is missing; choose it again');
      return bundle;
    }
    bundle ??= generateLibrary(
      sources,
      view.items.value.trim() ? { items: view.items.value.split(',').map((s) => s.trim()) } : {},
    );
    return bundle;
  }

  const controller: LibraryUiController = {
    state: () => state,
    generate(): void {
      try {
        if (state !== 'generated') {
          throw new Error('Reset the chosen library file before generating from registry items');
        }
        bundle = undefined;
        invalidate();
        const document = currentBundle();
        view.download({ 'library.json': serializeLibrary(document) });
        view.status.textContent = `${document.components.length} components; ${
          document.coverage.complete ? 'current registry inventory' : 'selected subset (partial)'
        }. Editor import has not run.`;
      } catch (error) {
        report(error);
      }
    },
    send(type): void {
      try {
        const document = currentBundle();
        invalidate();
        post({ type, bundle: document, fileKey: view.fileKey.value.trim() });
        view.status.textContent = `${
          type === 'import' ? 'Importing' : 'Inspecting'
        } ${document.components.length} registry components…`;
      } catch (error) {
        report(error);
      }
    },
    itemsChanged(): void {
      if (state !== 'generated') return;
      bundle = undefined;
      invalidate();
    },
    async selectFile(file): Promise<void> {
      const load = ++fileLoad;
      bundle = undefined;
      invalidate();
      if (!file) {
        enter('generated');
        view.status.textContent = 'Library file cleared. Import uses the registry items field.';
        return;
      }
      enter('file-loading');
      view.status.textContent = 'Validating library file…';
      try {
        if (!sources) throw new Error('Choose a library file after sources load');
        const parsed: unknown = JSON.parse(await file.text());
        const validated = validateLibrary(parsed, sources);
        if (load !== fileLoad) return;
        bundle = validated;
        invalidate();
        enter('file-valid');
        view.status.textContent =
          `Validated ${validated.components.length} components. Ready for native import.`;
      } catch (error) {
        if (load !== fileLoad) return;
        bundle = undefined;
        invalidate();
        enter('file-invalid');
        report(error);
      }
    },
    reset(): void {
      fileLoad += 1;
      view.library.value = '';
      bundle = undefined;
      invalidate();
      enter('generated');
      view.status.textContent = 'Reset. Import uses the registry items field.';
    },
    async connect(): Promise<void> {
      try {
        if (!sources || !bundle || !receipt) throw new Error('Inspect the editor library first');
        view.download(await codeConnectFiles(bundle, receipt, sources));
        view.status.textContent =
          'Code Connect files generated. Review and publish with the documented owner command.';
      } catch (error) {
        report(error);
      }
    },
    async receive(data): Promise<void> {
      try {
        const envelope = z.object({ pluginMessage: z.unknown() }).passthrough().parse(data);
        const message = messageSchema.parse(envelope.pluginMessage);
        if (message.type === 'digest-request') {
          const bytes = new Uint8Array(
            await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message.text)),
          );
          const hash = [...bytes].map((v) => v.toString(16).padStart(2, '0')).join('');
          post({ type: 'digest-result', request: message.request, hash });
        } else if (message.type === 'sources') {
          sources = message.sources;
          view.fileKey.value = message.fileKey;
          view.status.textContent =
            'Sources loaded. Choose explicit items or generate the full inventory; missing bindings stop before import.';
        } else if (message.type === 'result') {
          if (!sources) throw new Error('Missing code-owned source context');
          if (blocked()) {
            throw new Error('Ignored native result: the chosen library file changed meanwhile');
          }
          const inspected = validateLibrary(message.bundle, sources);
          const validated = await validateReceipt(message.receipt, inspected, { dryRun: true });
          bundle = inspected;
          receipt = validated;
          const publishable = validated.provenance === 'figma-editor' &&
            validated.fileKeyProvenance === 'host-verified';
          view.connect.disabled = !publishable;
          view.download({
            'library.json': serializeLibrary(inspected),
            'receipt.json': serializeLibrary(validated),
          });
          view.status.textContent =
            `Native inspection completed for ${inspected.components.length} components. ${
              inspected.coverage.complete
                ? 'Current registry inventory.'
                : 'Selected subset: partial coverage.'
            }${publishable ? '' : ' File key unverified by host: CLI preview (--dry-run) only.'}`;
        } else report(new Error(message.message));
      } catch (error) {
        report(error);
      }
    },
  };
  render();
  return controller;
}
