import type { ThemeDocument } from '../tokens/theme/theme-document.ts';

/** A single preset and the registry surfaces used across every page and interactive state. */
export interface RegistryCssOptions {
  /** Preset ID or the JSON downloaded from the theme builder. */
  theme: string | ThemeDocument;
  /** Registry item names. Also accepts tabs, sheet, dialog, popover, tooltip and combobox. */
  components: readonly string[];
  /** Optional parts to keep. An omitted component keeps all its parts. Roots always remain. */
  parts?: {
    card?: readonly ('header' | 'title' | 'description' | 'action' | 'body' | 'footer')[];
    panel?: readonly ('header' | 'title' | 'description' | 'body' | 'footer')[];
    alert?: readonly ('icon' | 'body' | 'title' | 'description' | 'actions' | 'close')[];
  };
  /** Custom properties consumed by app CSS, inline markup or scripts. Include the --ns- prefix. */
  readers?: readonly string[];
}
