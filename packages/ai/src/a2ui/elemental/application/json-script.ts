/**
 * Reads the JSON of a `<script>`.
 *
 * @module
 */

import { parseJsonBlock } from '../../inference/domain/json-block.ts';
import { invalid, unreadable } from '../domain/errors.ts';
import { type MarkupElement, MAX_DEPTH } from '../domain/markup.ts';
import { JSON_SCRIPT_TYPE } from '../domain/names.ts';

function isDeeperThan(value: unknown, levels: number): boolean {
  if (value === null || typeof value !== 'object') return false;
  return levels === 0 || Object.values(value).some((entry) => isDeeperThan(entry, levels - 1));
}

/**
 * Reads the value of a script and, when it has one, the attribute that says where the value goes.
 *
 * Only `type` and that attribute are allowed. A script that a browser would run, or one with a
 * `src`, is therefore an error.
 */
export function readScript(
  { attributes, text, position }: MarkupElement,
  target: 'path' | 'slot',
): { readonly target?: string; readonly value: unknown } {
  if (attributes.get('type')?.value !== JSON_SCRIPT_TYPE) {
    throw invalid('SCRIPT', `A <script> has to have the type "${JSON_SCRIPT_TYPE}".`, position);
  }
  for (const name of attributes.keys()) {
    if (name === 'type' || name === target) continue;
    throw invalid('SCRIPT', `A <script> may not have the attribute "${name}" here.`, position);
  }
  const place = attributes.get(target);
  if (place && !place.value) {
    throw invalid('SCRIPT', `The attribute "${target}" of a <script> needs a value.`, position);
  }
  const json = parseJsonBlock(text);
  if (!json.ok) throw unreadable('JSON', 'The content of a <script> is not valid JSON.', position);
  if (isDeeperThan(json.value, MAX_DEPTH)) {
    throw unreadable(
      'TOO_DEEP',
      `The JSON of a <script> has more than ${MAX_DEPTH} levels.`,
      position,
    );
  }
  return { ...(place?.value === undefined ? {} : { target: place.value }), value: json.value };
}
