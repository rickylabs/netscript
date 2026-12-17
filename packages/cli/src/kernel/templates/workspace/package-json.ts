/**
 * @module templates/workspace/package-json
 *
 * Root package manifest generator for Deno runtime compatibility metadata.
 */

import { SCAFFOLD_APP_CATALOG } from '../../constants/scaffold/scaffold-app-catalog.ts';
import { SCAFFOLD_DEFAULTS } from '../../constants/scaffold/scaffold-defaults.ts';
import type { PackageSourceMode } from '../../domain/scaffold/scaffold-options.ts';

/** Generate the private root package manifest with the supported Deno pin. */
export function generatePackageJson(importMode: PackageSourceMode = 'jsr'): string {
  // Local plugin paths link the whole checkout. During the Fresh 3 migration
  // Deno can otherwise bind Tailwind and Prefresh to the experimental runtime.
  const overrides = importMode === 'local'
    ? { vite: SCAFFOLD_APP_CATALOG.VITE, preact: SCAFFOLD_APP_CATALOG.PREACT }
    : undefined;
  return JSON.stringify(
    {
      private: true,
      engines: {
        deno: SCAFFOLD_DEFAULTS.DENO_VERSION,
      },
      overrides,
    },
    null,
    2,
  ) + '\n';
}
