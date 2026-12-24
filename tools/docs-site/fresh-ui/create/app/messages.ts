/** What the page and the editor inside the app tell each other. Both have the same origin. */
import type { ThemeSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import type { PartName } from '../../builder-state.ts';

export const EDITOR = 'ns-editor';

/** The links of the app and its drawer keep working. A link that looks like a button is a part. */
export const PLAIN =
  "a[href^='?component=']:not(.ns-btn), .ns-dashboard__mobile-trigger, .ns-dashboard__sidebar-backdrop";

/** What the editor knows about the page. */
export interface Tool {
  /** Colors of the front: its face, the text on it, its side and quiet text. */
  readonly colors: Readonly<Record<'ink' | 'on' | 'side' | 'dim', string>>;
  readonly settings: ThemeSettings;
  readonly locks: readonly PartName[];
  /** The app stands alone and works like an app. */
  readonly use: boolean;
  /** The visitor knows how to change a part, so nothing has to say it. */
  readonly known: boolean;
}

export type ToEditor =
  /** The editor answers when it is there. */
  | { readonly do: 'hello' }
  | { readonly do: 'tool'; readonly tool: Tool }
  /** Open the choices of a setting. `keys` moves the focus with a visible ring. */
  | { readonly do: 'edit'; readonly setting: string; readonly keys: boolean }
  /** Mark the parts that a setting changes. */
  | { readonly do: 'point'; readonly setting?: string }
  /** The list covers the app below this height. */
  | { readonly do: 'room'; readonly height: number };

export type PressedKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

export type FromEditor =
  | { readonly event: 'ready' }
  | { readonly event: 'set'; readonly name: string; readonly value: string }
  | { readonly event: 'lock'; readonly name: string }
  | { readonly event: 'opened'; readonly setting: string }
  | { readonly event: 'closed' }
  /** All fonts for a setting are in the list. */
  | { readonly event: 'all'; readonly name: string }
  | { readonly event: 'key'; readonly key: PressedKey };
