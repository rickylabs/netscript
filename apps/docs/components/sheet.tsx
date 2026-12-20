import type { ComponentChildren, VNode } from 'preact';
import { Icon } from '@netscript/fresh-ui/primitives';

export interface BottomSheetProps {
  readonly name: string;
  /** Where the link leads until the script has loaded. */
  readonly href: string;
  readonly title: string;
  /** Shown in place of the title, which then stays for screen readers. */
  readonly heading?: ComponentChildren;
  readonly link: ComponentChildren;
  readonly children: ComponentChildren;
}

/**
 * A link whose content opens in a sheet from the bottom of the screen.
 *
 * The sheet has the parts and styles of the registry's `Sheet`. That component needs an island, and
 * the props of an island cannot hold the rendered lists. `client/sheets.ts` opens the dialog.
 */
export function BottomSheet(
  { name, href, title, heading, link, children }: BottomSheetProps,
): VNode {
  return (
    <>
      <a href={href} class={`docs-sheet-link docs-sheet-link--${name}`} data-sheet={name}>{link}</a>
      <dialog
        id={name}
        class={`docs-sheet docs-sheet--${name}`}
        aria-labelledby={`${name}-title`}
        data-scope='sheet'
        data-part='content'
        data-side='bottom'
      >
        <div class='docs-sheet__head'>
          {heading}
          <h2 id={`${name}-title`} class={heading ? 'docs-sr' : undefined}>{title}</h2>
          <button type='button' class='docs-icon-button' aria-label='Close' data-part='close'>
            <Icon name='x' size={20} />
          </button>
        </div>
        {children}
      </dialog>
    </>
  );
}
