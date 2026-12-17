import { SCAFFOLD_APP_CATALOG } from '../../../../../kernel/constants/scaffold/scaffold-app-catalog.ts';
import type { JsonConfig } from './json-config.ts';

/** Preact packages that must move together, at the versions new apps receive. */
export const PREACT_PINS: Readonly<Record<string, string>> = {
  preact: SCAFFOLD_APP_CATALOG.PREACT,
  '@preact/signals': SCAFFOLD_APP_CATALOG.PREACT_SIGNALS,
  'preact-render-to-string': SCAFFOLD_APP_CATALOG.PREACT_RENDER_TO_STRING,
};

/** Configuration objects that can pin an npm package. */
const SECTIONS = [
  'imports',
  'catalog',
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'overrides',
];

const VERSION = /^(?:[~^=]|>=)?v?(\d+)(?:\.(\d+|x))?(?:\.(\d+|x))?(?:-[\w.]+)?(?:\+[\w.]+)?$/;

/** Whether a version or range starts below the target. Unknown syntax returns undefined. */
export function isOlder(range: string, target: string): boolean | undefined {
  const left = VERSION.exec(range);
  const right = VERSION.exec(target);
  if (!left || !right) return undefined;
  for (const index of [1, 2, 3]) {
    const difference = (Number(left[index]) || 0) - (Number(right[index]) || 0);
    if (difference) return difference < 0;
  }
  return false;
}

/** Raise older pins of the given npm packages in one configuration file. */
export function raiseNpmPins(
  config: JsonConfig,
  path: string,
  pins: Readonly<Record<string, string>>,
): string[] {
  const diagnostics: string[] = [];
  for (const section of SECTIONS) {
    for (const [key, value] of Object.entries(config.section(section))) {
      const name = Object.keys(pins).find((item) => key === item || key.startsWith(item + '/'));
      if (!name || typeof value !== 'string') continue;
      // A catalog reference follows the workspace pin. A bare npm name has no version to raise.
      if (value.startsWith('catalog:') || value.startsWith('workspace:')) continue;
      const prefix = value.startsWith(`npm:/${name}`) ? `npm:/${name}` : `npm:${name}`;
      const npm = value.startsWith(prefix);
      if (npm && !value.startsWith('@', prefix.length)) continue;
      const pinned = npm ? value.slice(prefix.length + 1) : value;
      const [version] = npm ? pinned.split('/') : [pinned];
      const older = isOlder(version, pins[name]);
      if (older === undefined) {
        diagnostics.push(
          `${path}: ${section}["${key}"] is "${value}"; pin ${name} to npm:${name}@${pins[name]}.`,
        );
      } else if (older) {
        const raised = pins[name] + pinned.slice(version.length);
        config.set([section, key], npm ? `${prefix}@${raised}` : raised);
      }
    }
  }
  return diagnostics;
}
