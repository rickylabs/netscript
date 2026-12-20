/**
 * @component DesktopDialog
 * @layer 2
 * @depends theme-seed
 * @description Message, confirmation or question as a native dialog of the desktop app, or as a
 * dialog in the page.
 */

import type { TargetedSubmitEvent, VNode } from 'preact';
import { useId, useState } from 'preact/hooks';

/** Native dialog operations exposed by `createDesktopChrome`. */
export type DesktopDialogKind = 'alert' | 'confirm' | 'prompt';

/** A declarative request for the host-owned desktop controller. */
export interface DesktopDialogRequest {
  readonly kind: DesktopDialogKind;
  readonly message: string;
  readonly defaultValue?: string;
}

/**
 * Outcome of the browser dialog surface, shaped like the native return values: an alert is
 * acknowledged, a confirmation is accepted or declined, and a prompt yields text or `null`.
 */
export type DesktopDialogResult =
  | { readonly kind: 'alert' }
  | { readonly kind: 'confirm'; readonly confirmed: boolean }
  | { readonly kind: 'prompt'; readonly value: string | null };

/** Props for desktop dialog request controls and the browser dialog surface. */
export interface DesktopDialogProps {
  /** Dialog message passed to the native controller and shown by the browser surface. */
  readonly message: string;
  /** Initial prompt value for a native prompt request and the browser prompt surface. */
  readonly defaultValue?: string;
  /** Receives a native request; rendering never invokes a native dialog itself. */
  readonly onRequest?: (request: DesktopDialogRequest) => void;
  /** Disable requests and surface actions when no controller is active. */
  readonly disabled?: boolean;
  /** Additional root class name. */
  readonly class?: string;
  /**
   * Render the browser dialog surface for one kind instead of the three native request controls.
   * Surface actions report through `onResult` and never call `onRequest`.
   */
  readonly kind?: DesktopDialogKind;
  /** Surface heading; defaults to a generic title for the kind. */
  readonly title?: string;
  /** Surface primary action label; defaults to OK, Confirm or Submit. */
  readonly confirmLabel?: string;
  /** Surface cancel label for confirm and prompt; defaults to Cancel. */
  readonly cancelLabel?: string;
  /** Receives the browser surface outcome, including Escape as a cancel. */
  readonly onResult?: (result: DesktopDialogResult) => void;
}

const DIALOG_KINDS: readonly DesktopDialogKind[] = ['alert', 'confirm', 'prompt'];

const DEFAULT_TITLES: Readonly<Record<DesktopDialogKind, string>> = {
  alert: 'Alert',
  confirm: 'Confirm',
  prompt: 'Enter a value',
};

const DEFAULT_CONFIRM_LABELS: Readonly<Record<DesktopDialogKind, string>> = {
  alert: 'OK',
  confirm: 'Confirm',
  prompt: 'Submit',
};

function classes(...values: Array<string | undefined>): string {
  return values.filter((value): value is string => value !== undefined && value.length > 0).join(
    ' ',
  );
}

function cancelResult(kind: DesktopDialogKind): DesktopDialogResult {
  if (kind === 'alert') return { kind };
  return kind === 'confirm' ? { kind, confirmed: false } : { kind, value: null };
}

/** Render native-dialog intents for a desktop host, or one browser dialog surface. */
export function DesktopDialog(props: DesktopDialogProps): VNode {
  return props.kind === undefined
    ? <DesktopDialogRequests {...props} />
    : <DesktopDialogSurface {...props} kind={props.kind} />;
}

/** The shipped request controls: one native intent per kind, exactly as before. */
function DesktopDialogRequests({
  message,
  defaultValue,
  onRequest,
  disabled = false,
  class: className,
}: DesktopDialogProps): VNode {
  return (
    <section
      class={classes('ns-desktop-dialog', className)}
      data-scope='desktop-dialog'
      data-part='root'
      data-state={disabled ? 'disabled' : 'ready'}
    >
      <div class='ns-desktop-dialog__copy' data-scope='desktop-dialog' data-part='copy'>
        <strong data-scope='desktop-dialog' data-part='title'>Native dialogs</strong>
        <span data-scope='desktop-dialog' data-part='message'>{message}</span>
      </div>
      <div
        class='ns-desktop-dialog__actions'
        data-scope='desktop-dialog'
        data-part='actions'
        role='group'
      >
        {DIALOG_KINDS.map((kind) => (
          <button
            key={kind}
            type='button'
            class='ns-desktop-dialog__action'
            data-scope='desktop-dialog'
            data-dialog-kind={kind}
            data-part='action'
            disabled={disabled}
            onClick={() => onRequest?.({ kind, message, defaultValue })}
          >
            {kind}
          </button>
        ))}
      </div>
    </section>
  );
}

/** A non-modal native dialog element; the host owns showing, removing and focus return. */
function DesktopDialogSurface({
  kind,
  message,
  defaultValue = '',
  disabled = false,
  class: className,
  title,
  confirmLabel,
  cancelLabel = 'Cancel',
  onResult,
}: DesktopDialogProps & { readonly kind: DesktopDialogKind }): VNode {
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const titleId = `${id}-title`;
  const messageId = `${id}-message`;
  const report = (result: DesktopDialogResult) => {
    if (!disabled) onResult?.(result);
  };
  const submit = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (kind === 'alert') report({ kind });
    else if (kind === 'confirm') report({ kind, confirmed: true });
    else report({ kind, value });
  };
  return (
    <section
      class={classes('ns-desktop-dialog', className)}
      data-scope='desktop-dialog'
      data-part='root'
      data-kind={kind}
      data-state={disabled ? 'disabled' : 'rest'}
    >
      <dialog
        open
        class='ns-desktop-dialog__surface'
        data-scope='desktop-dialog'
        data-part='desktop-dialog'
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          report(cancelResult(kind));
        }}
      >
        <form class='ns-desktop-dialog__form' onSubmit={submit}>
          <div class='ns-desktop-dialog__copy' data-scope='desktop-dialog' data-part='copy'>
            <h2
              class='ns-desktop-dialog__title'
              data-scope='desktop-dialog'
              data-part='title'
              id={titleId}
            >
              {title ?? DEFAULT_TITLES[kind]}
            </h2>
            <p
              class='ns-desktop-dialog__message'
              data-scope='desktop-dialog'
              data-part='message'
              id={messageId}
            >
              {message}
            </p>
          </div>
          {kind === 'prompt' && (
            <input
              class='ns-desktop-dialog__input'
              data-scope='desktop-dialog'
              data-part='input'
              name='value'
              type='text'
              value={value}
              onInput={(event) => setValue(event.currentTarget.value)}
              aria-labelledby={messageId}
              disabled={disabled}
            />
          )}
          <div
            class='ns-desktop-dialog__actions'
            data-scope='desktop-dialog'
            data-part='actions'
            role='group'
            aria-labelledby={titleId}
          >
            {kind !== 'alert' && (
              <button
                type='button'
                class='ns-desktop-dialog__action'
                data-scope='desktop-dialog'
                data-part='action'
                disabled={disabled}
                onClick={() => report(cancelResult(kind))}
              >
                {cancelLabel}
              </button>
            )}
            <button
              type='submit'
              class='ns-desktop-dialog__action'
              data-scope='desktop-dialog'
              data-part='action'
              disabled={disabled}
            >
              {confirmLabel ?? DEFAULT_CONFIRM_LABELS[kind]}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
