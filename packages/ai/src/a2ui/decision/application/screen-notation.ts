/**
 * The notation of a block that names a screen: from JSON to A2UI messages, and back.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import { A2UI_PROTOCOL_VERSION as version } from '../../domain/types.ts';
import { toWritableMessages } from '../../inference/application/decompile-checks.ts';
import { A2uiInferenceError } from '../../inference/domain/errors.ts';
import { withoutAbsentKeys } from '../../inference/domain/json-block.ts';
import type { A2uiScreen } from '../domain/screen.ts';
import { readSlotValue, type SlotData } from '../domain/slots.ts';

/** Screens by ID. */
export type ScreenIndex = ReadonlyMap<string, A2uiScreen>;

type GivenSlots = Readonly<Record<string, unknown>>;

/** How many entries a block may have. Each one can stand for a whole screen. */
const MAX_ENTRIES = 100;

const ENTRY_KEYS = new Set(['screen', 'surfaceId', 'slots', 'update', 'delete']);

function rejected(code: string, message: string): A2uiInferenceError {
  return new A2uiInferenceError('validation', message, { code: `A2UI_DECISION_${code}` });
}

/** Builds an index and rejects two screens with one ID. */
export function indexScreens(screens: readonly A2uiScreen[]): ScreenIndex {
  const index = new Map<string, A2uiScreen>();
  for (const screen of screens) {
    if (index.has(screen.id)) {
      throw rejected('DUPLICATE_SCREEN', `Two screens have the ID "${screen.id}".`);
    }
    index.set(screen.id, screen);
  }
  return index;
}

/** Reads the values of a screen. `null` for an optional slot means that it is empty. */
function readSlots(screen: A2uiScreen, given: GivenSlots): {
  readonly values: Readonly<Record<string, SlotData>>;
  /** Optional slots that the block empties. */
  readonly emptied: readonly string[];
} {
  const values: Record<string, SlotData> = {};
  const emptied: string[] = [];
  for (const [name, value] of Object.entries(given)) {
    if (!Object.hasOwn(screen.slots, name)) {
      throw rejected('UNKNOWN_SLOT', `The screen "${screen.id}" has no such slot.`);
    }
    const slot = screen.slots[name]!;
    if (value === null && !slot.required) {
      emptied.push(name);
      continue;
    }
    const reading = readSlotValue(value, slot);
    if (!reading.ok) {
      throw rejected('INVALID_SLOT', `The slot "${name}" of "${screen.id}" ${reading.problem}.`);
    }
    values[name] = reading.value;
  }
  return { values, emptied };
}

function assertComplete(screen: A2uiScreen, values: Readonly<Record<string, SlotData>>): void {
  for (const [name, slot] of Object.entries(screen.slots)) {
    if (slot.required && !Object.hasOwn(values, name)) {
      throw rejected('MISSING_SLOT', `The slot "${name}" of "${screen.id}" is required.`);
    }
  }
}

/** Writes the messages that show a screen for the first time. */
export function createScreen(
  screen: A2uiScreen,
  surfaceId: string,
  given: GivenSlots,
): readonly AgentToRendererMessage[] {
  const { values } = readSlots(screen, given);
  assertComplete(screen, values);
  return [{
    version,
    createSurface: {
      surfaceId,
      catalogId: screen.catalogs[0]!.catalogId,
      components: screen.layout(values),
      ...(Object.keys(values).length > 0 ? { dataModel: values } : {}),
    },
  }];
}

function updateScreen(
  screen: A2uiScreen,
  surfaceId: string,
  given: GivenSlots,
): readonly AgentToRendererMessage[] {
  const { values, emptied } = readSlots(screen, given);
  const writes: (readonly [string, unknown])[] = [
    ...Object.entries(values),
    ...emptied.map((name) => [name, null] as const),
  ];
  const data = writes.map(([name, value]): AgentToRendererMessage => ({
    version,
    updateDataModel: { surfaceId, path: `/${name}`, value },
  }));
  if (screen.isFixed) {
    if (data.length === 0) throw rejected('INVALID_BLOCK', 'An update needs at least one slot.');
    return data;
  }
  assertComplete(screen, values);
  const defaultCatalogId = screen.catalogs[0]!.catalogId;
  // An update message cannot name the catalog of its surface, so every component does.
  const components = screen.layout(values)
    .map((node) => ({ '@catalogId': defaultCatalogId, ...node }));
  return [{ version, updateComponents: { surfaceId, components } }, ...data];
}

function compileEntry(entry: unknown, screens: ScreenIndex): readonly AgentToRendererMessage[] {
  if (!isRecord(entry) || Object.keys(entry).some((key) => !ENTRY_KEYS.has(key))) {
    throw rejected(
      'INVALID_BLOCK',
      'A block is a map with "screen", "surfaceId", "slots", "update" or "delete".',
    );
  }
  const { screen: id, slots = {}, update = false, delete: isDelete = false } = entry;
  const { surfaceId = id } = entry;
  if (typeof surfaceId !== 'string' || surfaceId === '') {
    throw rejected('INVALID_BLOCK', 'A block needs a "screen" or a "surfaceId".');
  }
  if (typeof update !== 'boolean' || typeof isDelete !== 'boolean') {
    throw rejected('INVALID_BLOCK', '"update" and "delete" are true or false.');
  }
  if (isDelete) {
    if (update || Object.hasOwn(entry, 'slots')) {
      throw rejected('INVALID_BLOCK', '"delete" excludes "update" and "slots".');
    }
    return [{ version, deleteSurface: { surfaceId } }];
  }
  const screen = typeof id === 'string' ? screens.get(id) : undefined;
  if (!screen) throw rejected('UNKNOWN_SCREEN', 'The block names no screen that is available.');
  if (!isRecord(slots)) throw rejected('INVALID_BLOCK', '"slots" is not a map.');
  return update ? updateScreen(screen, surfaceId, slots) : createScreen(screen, surfaceId, slots);
}

/** Compiles the parsed JSON of a block: one entry, or a list of entries. */
export function compileScreenBlock(
  block: unknown,
  screens: ScreenIndex,
): readonly AgentToRendererMessage[] {
  const entries = Array.isArray(block) ? block : [block];
  if (entries.length === 0) throw rejected('INVALID_BLOCK', 'The block is empty.');
  if (entries.length > MAX_ENTRIES) {
    throw rejected('TOO_MANY_ENTRIES', `A block has at most ${MAX_ENTRIES} entries.`);
  }
  return entries.flatMap((entry) => compileEntry(entry, screens));
}

function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((item, index) => isSame(item, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && isSame(left[key], right[key]));
}

/** Tells whether the notation writes exactly this message for the given values. */
function produces(
  message: AgentToRendererMessage,
  write: () => readonly AgentToRendererMessage[],
): boolean {
  try {
    // A layout may leave a property without a value, and the message has no such key.
    return isSame(withoutAbsentKeys(write()), [message]);
  } catch {
    // The values belong to another screen, or to none.
    return false;
  }
}

/** Finds the screen and the values that produce a message. */
function readCreate(
  message: AgentToRendererMessage,
  screens: ScreenIndex,
): { readonly screen: A2uiScreen; readonly values: GivenSlots } | undefined {
  if (!('createSurface' in message)) return undefined;
  const { surfaceId, dataModel: values = {} } = message.createSurface;
  for (const screen of screens.values()) {
    if (produces(message, () => createScreen(screen, surfaceId, values))) return { screen, values };
  }
  return undefined;
}

/**
 * Writes messages as entries of a block.
 *
 * @throws {A2uiInferenceError} When no screen produces a message, or when one block cannot hold all.
 */
export function decompileScreens(
  messages: readonly AgentToRendererMessage[],
  screens: ScreenIndex,
): readonly unknown[] {
  if (messages.length > MAX_ENTRIES) {
    throw rejected('UNREPRESENTABLE', `A block has at most ${MAX_ENTRIES} entries.`);
  }
  const writable = toWritableMessages(
    messages,
    (subject) => rejected('UNREPRESENTABLE', `${subject} has no form in a block.`),
  );
  const shown = new Map<string, A2uiScreen>();
  return writable.map((message) => {
    if ('deleteSurface' in message) {
      const { surfaceId } = message.deleteSurface;
      shown.delete(surfaceId);
      return { surfaceId, delete: true };
    }
    const created = readCreate(message, screens);
    if (created && 'createSurface' in message) {
      const { surfaceId } = message.createSurface;
      shown.set(surfaceId, created.screen);
      return { screen: created.screen.id, surfaceId, slots: created.values };
    }
    if ('updateDataModel' in message) {
      const { surfaceId, path = '/', value } = message.updateDataModel;
      const screen = shown.get(surfaceId);
      const slots = { [path.slice(1)]: value };
      if (screen?.isFixed && produces(message, () => updateScreen(screen, surfaceId, slots))) {
        return { screen: screen.id, surfaceId, slots, update: true };
      }
    }
    throw rejected('UNREPRESENTABLE', 'No screen produces one of the messages.');
  });
}
